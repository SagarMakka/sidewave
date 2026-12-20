const visionRoot = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21';
const model = 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';
let detectorPromise;

function loadDetector() {
  detectorPromise ||= (async () => {
    const { FaceDetector, FilesetResolver } = await import(visionRoot + '/vision_bundle.mjs');
    const vision = await FilesetResolver.forVisionTasks(visionRoot + '/wasm');
    return FaceDetector.createFromOptions(vision, {
      baseOptions: { modelAssetPath: model, delegate: 'CPU' },
      runningMode: 'VIDEO',
      minDetectionConfidence: 0.43,
    });
  })().catch(() => null);
  return detectorPromise;
}

function makeCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export async function privateCamera(source) {
  const inputTrack = source.getVideoTracks()[0];
  if (!inputTrack || !HTMLCanvasElement.prototype.captureStream) throw new Error('This browser does not support private video calls.');
  const video = document.createElement('video');
  video.autoplay = true;
  video.playsInline = true;
  video.muted = true;
  video.srcObject = new MediaStream([inputTrack]);
  try { await video.play(); } catch {
    video.srcObject = null;
    throw new Error('Couldn’t start the private camera preview.');
  }

  const ratio = video.videoWidth / video.videoHeight || 4 / 3;
  const width = ratio >= 1 ? 640 : Math.round(640 * ratio);
  const height = ratio >= 1 ? Math.round(640 / ratio) : 640;
  const raw = makeCanvas(width, height);
  const processed = makeCanvas(width, height);
  const output = makeCanvas(width, height);
  const reduced = makeCanvas(5, 4);
  const rawContext = raw.getContext('2d');
  const processedContext = processed.getContext('2d');
  const outputContext = output.getContext('2d');
  const reducedContext = reduced.getContext('2d');
  const published = output.captureStream(18);
  const publishedTrack = published.getVideoTracks()[0];
  if (!publishedTrack) throw new Error('Couldn’t protect the camera stream.');
  for (const track of source.getAudioTracks()) published.addTrack(track);
  let detector = null;
  let revealed = false;
  let live = true;
  let priorFrame = -1;
  loadDetector().then((loaded) => { if (live) detector = loaded; });

  function obscure(x, y, w, h, columns, rows) {
    reduced.width = columns;
    reduced.height = rows;
    reducedContext.drawImage(raw, x, y, w, h, 0, 0, columns, rows);
    processedContext.drawImage(reduced, 0, 0, columns, rows, x, y, w, h);
  }

  function render(fullPrivacy = false) {
    if (!inputTrack.enabled || video.readyState < 2) {
      outputContext.fillStyle = '#170f20';
      outputContext.fillRect(0, 0, width, height);
      return;
    }
    rawContext.drawImage(video, 0, 0, width, height);
    if (revealed && !fullPrivacy) {
      outputContext.drawImage(raw, 0, 0);
      return;
    }
    let faces = [];
    if (detector && !fullPrivacy) {
      try {
        faces = detector.detectForVideo(raw, performance.now()).detections.map((face) => face.boundingBox)
          .filter((box) => box.width > 0 && box.height > 0);
      } catch { detector = null; }
    }
    const regions = faces.map((box) => {
      const x = Math.max(0, Math.floor(box.originX - box.width * 0.43));
      const y = Math.max(0, Math.floor(box.originY - box.height * 0.57));
      const right = Math.min(width, Math.ceil(box.originX + box.width * 1.43));
      const bottom = Math.min(height, Math.ceil(box.originY + box.height * 1.37));
      return { x, y, w: right - x, h: bottom - y };
    }).filter(({ w, h }) => w > 0 && h > 0);
    if (regions.length === 0) {
      obscure(0, 0, width, height, 5, 4);
    } else {
      processedContext.drawImage(raw, 0, 0);
      for (const { x, y, w, h } of regions) obscure(x, y, w, h, 3, 3);
    }
    outputContext.drawImage(processed, 0, 0);
  }

  render(true);
  // The raw webcam never becomes a WebRTC sender. WebRTC receives only the composed canvas.
  const timer = setInterval(() => {
    if (priorFrame === video.currentTime) return;
    priorFrame = video.currentTime;
    render();
  }, 55);
  return {
    stream: published,
    reveal(allow) {
      if (revealed === allow) return;
      revealed = allow;
      render(!allow);
    },
    updateCamera() { render(true); },
    close() {
      live = false;
      clearInterval(timer);
      video.pause();
      video.srcObject = null;
      publishedTrack.stop();
    },
  };
}
