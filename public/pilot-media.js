const sdkUrl = 'https://cdn.jsdelivr.net/npm/livekit-client@2.25.0/dist/livekit-client.esm.mjs';

export function startPilotMedia({ url, token, stream, remoteVideo, connected, disconnected }) {
  let room;
  let closed = false;
  const incoming = new MediaStream();
  const ready = (async () => {
    const { Room, RoomEvent, Track } = await import(sdkUrl);
    if (closed) return;
    room = new Room({ stopLocalTrackOnUnpublish: false, reconnectPolicy: { nextRetryDelayInMs: () => null } });
    room.on(RoomEvent.TrackSubscribed, (track, _publication, participant) => {
      if (closed || participant.identity === 'sidewave-moderator') return;
      if (track.kind !== Track.Kind.Video && track.kind !== Track.Kind.Audio) return;
      incoming.addTrack(track.mediaStreamTrack);
      remoteVideo.srcObject = incoming;
      if (track.kind === Track.Kind.Video) connected();
    });
    room.on(RoomEvent.TrackUnsubscribed, (track) => incoming.removeTrack(track.mediaStreamTrack));
    room.on(RoomEvent.ParticipantDisconnected, (participant) => {
      if (!closed && participant.identity !== 'sidewave-moderator') disconnected();
    });
    room.on(RoomEvent.Disconnected, () => { if (!closed) disconnected(); });
    await room.connect(url, token, { maxRetries: 0 });
    if (closed) { await room.disconnect(false); return; }
    const publications = [];
    for (const track of stream.getTracks()) {
      const source = track.kind === 'video' ? Track.Source.Camera : Track.Source.Microphone;
      publications.push(room.localParticipant.publishTrack(track, { source, simulcast: false }));
    }
    await Promise.all(publications);
  })();
  return {
    ready,
    close() {
      closed = true;
      if (room) void room.disconnect(false).catch(() => {});
      if (remoteVideo.srcObject === incoming) remoteVideo.srcObject = null;
    },
  };
}
