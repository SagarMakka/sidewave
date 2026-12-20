import { communities, defaultTargets, pools, preferred } from './communities.js';
import { privateCamera } from './face-privacy.js';

const $ = (id) => document.getElementById(id);
const paths = {
  video: '<rect x="3" y="5" width="13" height="14" rx="3"/><path d="m16 10 5-3v10l-5-3"/>',
  play: '<path d="M8 5v14l11-7z"/>', close: '<path d="m6 6 12 12M18 6 6 18"/>',
  user: '<circle cx="12" cy="8" r="3.4"/><path d="M5 20v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2"/>',
  'user-plus': '<circle cx="9" cy="8" r="3.4"/><path d="M2 20v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2m3-12v6m-3-3h6"/>',
  eye: '<path d="M2 12s4-6.5 10-6.5S22 12 22 12s-4 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="2.6"/>',
  shuffle: '<path d="M3 6h3c5 0 7 12 12 12h3m-4-4 4 4-4 4M3 18h3c2 0 4-2 5-5m3-3c1-2 2-4 4-4h3m-4-4 4 4-4 4"/>',
  spark: '<path d="M12 2.5 14.4 9.6 21.5 12 14.4 14.4 12 21.5 9.6 14.4 2.5 12 9.6 9.6 12 2.5Z"/>',
  wave: '<path d="M2 11c3-6 6-6 10 0s7 6 10 0M3 17c3-6 6-6 10 0 2 3 4 4 7 2M5 4c3-2 6 0 8 4 3 5 6 6 8 2"/>',
  mars: '<circle cx="10" cy="14" r="5.5"/><path d="m14 10 6-6m-5 0h5v5"/>',
  venus: '<circle cx="12" cy="8.5" r="5.5"/><path d="M12 14v8m-4-4h8"/>',
  heart: '<path d="M20 5.7a4.8 4.8 0 0 0-6.8 0L12 7l-1.2-1.3A4.8 4.8 0 0 0 4 12.5l8 8 8-8a4.8 4.8 0 0 0 0-6.8Z"/>',
  flower: '<path d="M12 2a3 3 0 0 1 3 4.7A3 3 0 1 1 18 12a3 3 0 1 1-3 5.3A3 3 0 1 1 9 17.3 3 3 0 1 1 6 12a3 3 0 1 1 3-5.3A3 3 0 0 1 12 2Z"/><circle cx="12" cy="12" r="2.1"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  mic: '<rect x="9" y="2.5" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3"/>',
  flag: '<path d="M5 21V4c5-5 9 5 15 0v10c-6 5-10-5-15 0"/>',
  block: '<circle cx="12" cy="12" r="8.5"/><path d="m6 6 12 12"/>',
};
const icon = (kind) => `<i data-icon="${kind}"></i>`;
function drawIcons(root = document) {
  for (const node of root.querySelectorAll('[data-icon]:empty')) {
    node.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[node.dataset.icon] || ''}</svg>`;
  }
}
const options = Object.entries(communities).map(([key, c]) => `<option value="${key}">${c.label}</option>`).join('');
const dialog = $('modal');
const modal = $('modal-content');
let profile = null;
let selected = new Set(['women', 'trans']);
let touched = false;
let signup = null;
let actionAfterAuth = null;
let pilot = null;
let adultAvailable = false;
let verificationAvailable = false;
let verificationState = 'none';
let siteEmail = '';
let call = null;
let stream = null;
let camera = null;
let openingCamera = false;
let roomAdult = false;
let privacyChoice = false;
let privacyChanging = false;
let pc = null;
let pilotMedia = null;
let transportAbort = null;
let polling = false;
let connectionVersion = 0;
let roomVersion = 0;
let connectionTimer;
let prepared = false;
let starting = false;

async function api(path, data, options = {}) {
  const response = await fetch('/api/' + path, data === undefined ? options : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), ...options,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(result.error || 'Sidewave couldn’t reach the server. Try again.'), { status: response.status });
  return result;
}

async function refreshAccount() {
  const data = await api('account');
  pilot = data.pilot === 'uk' ? 'uk' : 'preview';
  adultAvailable = data.adultAvailable === true;
  verificationAvailable = data.verificationAvailable === true;
  siteEmail = data.siteEmail || '';
  setProfile(data.profile);
  return data.profile;
}

function setProfile(next) {
  if (next?.community !== profile?.community) {
    const allowed = pools[next?.community] || ['women', 'trans'];
    const available = touched ? [...selected].filter((value) => allowed.includes(value)) : [];
    selected = new Set(available.length ? available : defaultTargets[next?.community] || allowed);
  }
  profile = next;
  renderLobby();
}

function renderPreferences() {
  const container = $('communities');
  if (!container.childElementCount) {
    for (const [key, c] of Object.entries(communities)) {
      const button = document.createElement('button');
      button.className = 'community';
      button.style.setProperty('--tint', c.tint);
      button.style.setProperty('--ink', c.ink);
      button.type = 'button';
      button.dataset.community = key;
      button.setAttribute('aria-describedby', 'preferences-description');
      button.innerHTML = `<span class="community-icon">${icon(c.icon)}</span><span class="indicator">${icon('check')}</span><strong>${c.label}</strong>${c.detail ? '<small>' + c.detail + '</small>' : ''}`;
      button.onclick = () => {
        if (profile && !pools[profile.community].includes(key)) {
          $('lobby-status').textContent = 'Your community can match with ' + pools[profile.community].map((item) => communities[item].label.toLowerCase()).join(' or ') + '.';
          return;
        }
        touched = true;
        if (selected.has(key)) selected.delete(key); else selected.add(key);
        $('lobby-status').textContent = '';
        renderPreferences();
      };
      container.append(button);
    }
    drawIcons(container);
  }
  for (const button of container.children) {
    button.setAttribute('aria-pressed', selected.has(button.dataset.community));
    button.setAttribute('aria-disabled', Boolean(profile && !pools[profile.community].includes(button.dataset.community)));
  }
}

function renderLobby() {
  $('account').querySelector('span').textContent = profile ? 'Account' : 'Sign in';
  const trial = profile?.plan === 'plus' ? 'Sidewave Plus' : 'Unlimited free matches';
  $('trial').innerHTML = icon('spark') + trial;
  $('market-label').textContent = pilot === 'uk' ? 'UK PILOT · VERIFIED ADULTS' : 'UK PILOT PREVIEW · 18+';
  const needsVerification = pilot === 'uk' && !profile?.adultVerified;
  $('communities').hidden = needsVerification;
  $('match-caption').textContent = needsVerification ? 'Verify that you’re 18 or older to access matching.' : 'Select who you’d like to meet.';
  $('adult-mode').hidden = pilot !== 'uk' || !adultAvailable || !profile?.adultVerified;
  if ($('adult-mode').hidden) $('adult-consent').checked = false;
  $('join').disabled = openingCamera || !pilot;
  $('join').innerHTML = icon(needsVerification ? 'check' : 'shuffle') +
    (needsVerification ? profile ? 'Verify age to match' : 'Sign in to verify' : 'Find a match');
  $('start-detail').textContent = pilot === 'uk'
    ? 'UK adult calls require an 18+ identity check and your opt-in.'
    : 'Find a match opens your camera with face blur on.';
  renderPreferences();
  drawIcons();
}

function show(title, contents) {
  modal.innerHTML = `<h2 id="modal-title">${title}<span>.</span></h2>${contents}`;
  if (!dialog.open) dialog.showModal();
  drawIcons(modal);
  (modal.querySelector('input,select,textarea,button') || $('close-dialog')).focus();
}
function formAction(handler) {
  const form = modal.querySelector('form');
  form.onsubmit = async (event) => {
    event.preventDefault();
    const note = form.querySelector('.status');
    const submit = form.querySelector('[type=submit]');
    note.textContent = '';
    submit.disabled = true;
    try { await handler(new FormData(form)); }
    catch (error) { note.textContent = error.message; }
    finally { submit.disabled = false; }
  };
}

function showAuth(after = null, isSignIn = false) {
  actionAfterAuth = after;
  show(isSignIn ? 'Sign in' : 'Join the wave', `<p>${isSignIn ? 'Enter the email you used to join Sidewave.' : 'Create your profile with your name and email.'}</p>
    <form>${isSignIn ? '' : '<label>Name<input name="name" autocomplete="nickname" maxlength="40" required placeholder="Your first name"></label>'}
    <label>Email<input name="email" type="email" autocomplete="email" maxlength="254" required placeholder="you@example.com"></label>
    ${isSignIn ? '' : `<label>Your community<select name="community" required><option value="" disabled selected>Choose one</option>${options}</select></label>
    <label class="check"><input name="adult" type="checkbox" required>I’m 18 or older and agree to follow the community rules.</label>`}
    <div class="status" role="status"></div><button class="primary" type="submit">Continue</button>
    <button class="quiet" type="button" id="switch-auth">${isSignIn ? 'Create an account' : 'Already have an account? Sign in'}</button></form>`);
  if (siteEmail) modal.querySelector('[name=email]').value = siteEmail;
  $('switch-auth').onclick = () => showAuth(after, !isSignIn);
  formAction(async (data) => {
    signup = { name: data.get('name'), email: data.get('email'), community: data.get('community'), adult: data.has('adult') };
    const result = await api('auth/start', signup);
    if (result.profile) await doneAuth(result.profile);
    else showCode(isSignIn);
  });
}

function showCode(isSignIn) {
  show('Check your email', `<p>Enter the six-digit code we sent to <strong id="code-email"></strong>.</p>
    <form><label>Sign-in code<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required placeholder="000000"></label>
    <div class="status" role="status"></div><button class="primary" type="submit">Verify email</button>
    <div class="dialog-actions"><button class="outline" type="button" id="resend">Resend code</button><button class="quiet" type="button" id="edit-email">Change email</button></div></form>`);
  $('code-email').textContent = signup.email;
  $('edit-email').onclick = () => showAuth(actionAfterAuth, isSignIn);
  $('resend').onclick = async (event) => {
    const button = event.currentTarget;
    const status = modal.querySelector('.status');
    button.disabled = true;
    try { await api('auth/start', signup); status.textContent = 'New code sent.'; }
    catch (error) { status.textContent = error.message; }
    finally { button.disabled = false; }
  };
  formAction(async (data) => {
    const result = await api('auth/verify', { ...signup, code: data.get('code') });
    await doneAuth(result.profile);
  });
}
async function doneAuth(active) {
  const next = actionAfterAuth;
  actionAfterAuth = null;
  signup = null;
  setProfile(active);
  dialog.close();
  await next?.();
}

function openAccount() {
  if (!profile) { showAuth(null, true); return; }
  show('Your account', '<p id="account-name"></p><p id="account-plan"></p><section class="verification-summary" aria-label="UK pilot verification"><p id="account-verification"></p><button type="button" class="outline" id="view-verification">Age verification</button></section><div class="dialog-actions"><button type="button" class="outline" id="plan-account">View plans</button><button type="button" class="outline" id="friends-account">Friends</button><button type="button" class="outline" id="signout">Sign out</button></div><div class="status" role="status"></div>');
  $('account-name').textContent = profile.name + ' · ' + communities[profile.community].label;
  $('account-plan').textContent = $('trial').textContent;
  $('account-verification').textContent = profile.adultVerified ? 'UK pilot · 18+ verification complete' : 'UK pilot · 18+ verification required';
  $('view-verification').onclick = () => openVerification();
  $('plan-account').onclick = openPlans;
  $('friends-account').onclick = openFriends;
  $('signout').onclick = async () => {
    try {
      await leaveRoom(false);
      await api('logout', {});
      touched = false;
      verificationState = 'none';
      setProfile(null);
      dialog.close();
    } catch (error) { modal.querySelector('.status').textContent = error.message; }
  };
}

function openVerification(message) {
  if (!profile) { showAuth(() => openVerification()); return; }
  const verified = profile.adultVerified;
  show('Verify your age', `<p>The UK pilot is for adults aged 18 and over. When verification is available, a provider will check your age and identity before you can enter an adult call.</p>
    <p class="form-note" id="verification-note" role="status"></p>
    <div class="dialog-actions">
      ${verificationAvailable && !verified ? '<button type="button" class="primary" id="start-verification">Start verification</button>' : ''}
      ${verificationAvailable || verified ? '<button type="button" class="outline" id="check-verification">Check status</button>' : ''}
    </div><p class="status" id="verification-error" role="status"></p>`);
  const note = $('verification-note');
  const error = $('verification-error');
  note.textContent = message || (verified ? 'Your 18+ verification is complete.'
    : !verificationAvailable ? 'Age verification is unavailable in this preview.'
    : verificationState === 'pending' ? 'Your verification is still being processed.'
    : verificationState === 'denied' ? 'Your previous verification was unsuccessful. You can try again.'
    : 'You’ll continue to the verification provider in this tab.');
  for (const [id, action] of [
    ['start-verification', startVerification],
    ['check-verification', checkVerification],
  ]) {
    const button = $(id);
    if (!button) continue;
    button.onclick = async () => {
      const controls = modal.querySelectorAll('.dialog-actions button');
      for (const control of controls) control.disabled = true;
      error.textContent = '';
      try { await action(); }
      catch (failure) { error.textContent = failure.message; }
      finally { for (const control of controls) control.disabled = false; }
    };
  }
}

async function startVerification() {
  const response = await api('verification/start', {});
  let target;
  try { target = new URL(response.url); } catch { throw new Error('Couldn’t open verification. Try again.'); }
  if (target.protocol !== 'https:' || target.username || target.password) throw new Error('Couldn’t open verification. Try again.');
  window.location.assign(target.href);
}

async function checkVerification() {
  const account = profile;
  const result = await api('verification/status', {});
  if (account !== profile) return;
  verificationState = result.state;
  if (result.profile) setProfile(result.profile);
  const message = profile?.adultVerified ? 'Your 18+ verification is complete.'
    : result.sandbox && result.state === 'approved' ? 'The test check succeeded. Live verification is required for UK adult calls.'
    : result.state === 'pending' ? 'Your verification is still being processed. Check again in a moment.'
    : result.state === 'denied' ? 'Your verification was unsuccessful. You can try again.'
    : 'There’s no completed age check for your account yet.';
  if (dialog.open && $('verification-note')) openVerification(message);
}

async function openFriends() {
  show('Friends', '<p id="friends-note" role="status">Loading friends…</p><ul id="friends-list" hidden></ul>');
  const note = $('friends-note');
  const list = $('friends-list');
  try {
    const { friends } = await api('friends');
    note.textContent = friends.length ? '' : 'When you and a match both tap Add friend, they’ll appear here.';
    list.hidden = !friends.length;
    for (const friend of friends) {
      const item = document.createElement('li');
      item.textContent = friend.name;
      list.append(item);
    }
  } catch (error) { note.textContent = error.message; }
}

function openPlans() {
  show('Sidewave Plus', `<div class="price">£4.99 <small>/ month</small></div>
    <p>Matching is free for all verified participants during the UK pilot.</p>
    <p class="form-note">Proposed price for a future plan. Checkout is unavailable in this preview.</p>`);
}
const info = {
  how: ['How it works', '<ol><li>Join with your name and email. Verify that you are 18 or older before entering the UK pilot.</li><li>Choose who you’d like to meet. Sidewave matches people with mutual preferences.</li><li>Tap Find a match to start your camera. Each person controls their own face blur. Skip or leave whenever you like.</li></ol>'],
  safety: ['Community rules', '<ul><li>Adults 18+ only. Respect each other’s boundaries.</li><li>Respectful conversations about sexuality are welcome. Nudity and sexual activity are only allowed in verified adult rooms where available and when both people agree.</li><li>Use Report or Block for harassment, suspected underage users, or sexual content shared without consent.</li><li>Keep your contact and payment information private.</li></ul>'],
  privacy: ['Privacy', '<p>Your match sees your display name and video. Face blur runs on your device and stays on until you reveal your own face. Your voice and surroundings can still identify you.</p><p>We store profiles, match data, friends, blocks, and reports. Direct preview calls can expose network addresses.</p>'],
};

function readyForAdultCall() {
  if (pilot !== 'uk' || !adultAvailable) {
    $('lobby-status').textContent = 'The UK adult video pilot is currently unavailable for this session.';
    if (pilot === 'uk' && profile && !profile.adultVerified) openVerification();
    return false;
  }
  if (!profile?.adultVerified) { openVerification(); return false; }
  if (!$('adult-consent').checked) {
    $('lobby-status').textContent = 'Choose whether to opt in before starting your camera.';
    $('adult-consent').focus();
    return false;
  }
  return true;
}

async function begin() {
  $('lobby-status').textContent = '';
  if (!pilot || openingCamera) return;
  if (!profile) { showAuth(begin); return; }
  const usePilot = pilot === 'uk';
  if (usePilot && !readyForAdultCall()) return;
  if (!selected.size) { $('lobby-status').textContent = 'Select someone you’d like to meet first.'; $('communities').querySelector('[aria-disabled=false]')?.focus(); return; }
  openingCamera = true;
  $('join').disabled = true;
  const version = ++roomVersion;
  let acquired;
  let protectedCamera;
  try {
    if (usePilot) {
      $('lobby-status').textContent = 'Checking pilot access…';
      await refreshAccount();
      if (version !== roomVersion || !readyForAdultCall()) return;
    }
    roomAdult = usePilot;
    $('lobby-status').textContent = 'Opening camera…';
    if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) throw new Error('Open Sidewave in a browser that supports video calls over HTTPS.');
    acquired = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 } }, audio: true });
    if (version !== roomVersion) return;
    protectedCamera = await privateCamera(acquired);
    if (version !== roomVersion) return;
    stream = acquired;
    camera = protectedCamera;
    $('local').srcObject = camera.stream;
    syncMedia();
    $('call-title').innerHTML = (roomAdult ? 'Verified adult room' : 'The random room') + '<span>.</span>';
    $('call').hidden = false;
    $('match').hidden = true;
    document.querySelector('.hero').hidden = true;
    $('call').scrollIntoView({ block: 'start' });
    $('lobby-status').textContent = '';
    await joinQueue();
  } catch (error) {
    if (version === roomVersion) {
      $('lobby-status').textContent = ['NotAllowedError', 'NotFoundError', 'NotReadableError'].includes(error.name)
        ? 'Camera or microphone unavailable. Check your browser permissions and device settings.' : error.message;
    }
  } finally {
    if (stream !== acquired) {
      protectedCamera?.close();
      acquired?.getTracks().forEach((track) => track.stop());
    }
    openingCamera = false;
    $('join').disabled = !pilot;
  }
}

function setRoomMessage(title, description) {
  $('call-status').textContent = title;
  $('remote-message').textContent = title;
  $('remote-subtitle').textContent = description;
}
function closePeer() {
  connectionVersion++;
  clearTimeout(connectionTimer);
  transportAbort?.abort();
  transportAbort = null;
  pilotMedia?.close();
  pilotMedia = null;
  if (pc) { pc.ontrack = null; pc.onconnectionstatechange = null; pc.close(); }
  pc = null;
  call = null;
  privacyChoice = false;
  privacyChanging = false;
  camera?.reveal(false);
  prepared = false;
  $('remote').srcObject = null;
  $('peer-label').hidden = true;
  $('remote-placeholder').hidden = false;
  $('report').hidden = true;
  $('block').hidden = true;
  $('reveal').hidden = true;
  $('friend').hidden = true;
  $('call-privacy').textContent = 'Face blur is on.';
}
function stopMedia() {
  camera?.close();
  camera = null;
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  $('local').srcObject = null;
  syncMedia();
}
function syncMedia() {
  const muted = stream?.getAudioTracks().some((track) => !track.enabled) || false;
  const cameraOff = stream?.getVideoTracks().some((track) => !track.enabled) || false;
  $('mic').setAttribute('aria-pressed', muted);
  $('mic').querySelector('span').textContent = muted ? 'Unmute' : 'Mute';
  $('cam').setAttribute('aria-pressed', cameraOff);
  $('cam').querySelector('span').textContent = cameraOff ? 'Camera on' : 'Camera off';
  $('local-placeholder').hidden = !!stream && !cameraOff;
  camera?.updateCamera();
}

async function leaveRoom(render = true) {
  const wasInRoom = !$('call').hidden;
  roomVersion++;
  polling = false;
  closePeer();
  stopMedia();
  $('call').hidden = true;
  $('adult-consent').checked = false;
  $('match').hidden = false;
  document.querySelector('.hero').hidden = false;
  if (wasInRoom) {
    await api('room/leave', {}).catch(() => {});
    await refreshAccount().catch(() => {});
  }
  if (render) $('join').focus({ preventScroll: true });
}

async function joinQueue() {
  if (starting) return;
  starting = true;
  const version = ++roomVersion;
  $('back').disabled = true;
  polling = false;
  closePeer();
  $('next').hidden = true;
  const onlyPriority = pilot !== 'uk' && profile?.plan === 'free' && selected.size === 1 && selected.has(preferred[profile.community]);
  setRoomMessage('Looking for someone…', onlyPriority
    ? 'Free access to this community is available at intervals. You can choose more communities in the lobby.'
    : 'We’ll pair you when your preferences line up.');
  try {
    let state;
    try { state = await api('room/join', { targets: [...selected], adult: roomAdult }); }
    finally { $('back').disabled = false; }
    if (version !== roomVersion) return;
    polling = true;
    await updateRoom(state);
    setTimeout(() => tick(version), 900);
  } catch (error) {
    if (version !== roomVersion) return;
    await endRoom('Couldn’t start matching', error.message, true);
  } finally { starting = false; }
}

async function tick(version) {
  if (!polling || version !== roomVersion) return;
  let delay = 1000;
  try {
    const result = await api('room/poll', { callId: call?.id });
    if (version === roomVersion) await updateRoom(result);
  } catch (error) {
    if (version !== roomVersion) return;
    if (error.status === 401) {
      await leaveRoom();
      setProfile(null);
      showAuth(begin);
      return;
    }
    $('call-status').textContent = 'Reconnecting…';
    delay = 1600;
  }
  if (polling && version === roomVersion) setTimeout(() => tick(version), delay);
}

function waitForIce(peer) {
  if (peer.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    function finish() { clearTimeout(timer); peer.removeEventListener('icegatheringstatechange', check); resolve(); }
    function check() { if (peer.iceGatheringState === 'complete' || peer.signalingState === 'closed') finish(); }
    const timer = setTimeout(finish, 4500);
    peer.addEventListener('icegatheringstatechange', check);
  });
}
async function sendSignal(peer, signal, callId) {
  await peer.setLocalDescription(signal);
  await waitForIce(peer);
  if (peer !== pc) return;
  await api('room/signal', { callId, type: peer.localDescription.type, sdp: peer.localDescription.sdp });
}

async function getPilotTransport(callId, signal) {
  while (!signal.aborted) {
    try { return await api('room/transport', { callId }, { signal }); }
    catch (error) {
      if (signal.aborted || error.status !== 409 || !error.message.startsWith('Your private room is opening')) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw new DOMException('The room connection expired.', 'AbortError');
}

async function connectPilotRoom(next, version) {
  const controller = new AbortController();
  transportAbort = controller;
  const timeout = setTimeout(() => controller.abort(), 8_000);
  let transport;
  let startPilotMedia;
  try {
    const [connection, adapter] = await Promise.all([
      getPilotTransport(next.id, controller.signal), import('/pilot-media.js'),
    ]);
    transport = connection;
    startPilotMedia = adapter.startPilotMedia;
  } finally {
    clearTimeout(timeout);
    controller.abort();
    if (transportAbort === controller) transportAbort = null;
  }
  if (connectionVersion !== version || !camera) return;
  const failed = () => {
    if (connectionVersion === version) void endRoom('Connection ended', 'Try another match.', true);
  };
  connectionTimer = setTimeout(failed, 26_000);
  pilotMedia = startPilotMedia({
    url: transport.url,
    token: transport.token,
    stream: camera.stream,
    remoteVideo: $('remote'),
    connected() {
      if (connectionVersion !== version) return;
      clearTimeout(connectionTimer);
      $('remote-placeholder').hidden = true;
      $('call-status').textContent = 'In a call with ' + next.peer.name;
    },
    disconnected: failed,
  });
  void pilotMedia.ready.catch(failed);
}

async function updateRoom(next) {
  if (next.state === 'ended') { await endRoom('Room closed', 'Find another match when you’re ready.'); return; }
  if (next.state !== 'matched') return;
  if (call?.id !== next.id) {
    closePeer();
    call = next;
    const version = connectionVersion;
    setRoomMessage('Connecting…', 'Getting the video ready.');
    $('peer-label').textContent = next.peer.name;
    $('peer-label').hidden = false;
    $('report').hidden = false;
    $('block').hidden = false;
    $('reveal').hidden = false;
    $('friend').hidden = false;
    $('next').hidden = false;
    renderPrivacy(next);
    refreshAccount().catch(() => {});
    try {
      if (next.adult) { await connectPilotRoom(next, version); return; }
      const config = await api('room/ice', {});
      if (connectionVersion !== version || !camera) return;
      const peer = new RTCPeerConnection(config);
      pc = peer;
      for (const track of camera.stream.getTracks()) peer.addTrack(track, camera.stream);
      peer.ontrack = (event) => {
        if (peer !== pc || !event.streams[0]) return;
        $('remote').srcObject = event.streams[0];
      };
      peer.onconnectionstatechange = () => {
        if (peer !== pc) return;
        if (peer.connectionState === 'connected') {
          clearTimeout(connectionTimer);
          $('remote-placeholder').hidden = true;
          $('call-status').textContent = 'In a call with ' + next.peer.name;
        }
        if (peer.connectionState === 'failed') void endRoom('Couldn’t connect', 'Try another match.', true);
      };
      connectionTimer = setTimeout(() => {
        if (peer === pc && peer.connectionState !== 'connected') void endRoom('Couldn’t connect', 'Try another match.', true);
      }, 26_000);
      if (next.initiator) await sendSignal(peer, await peer.createOffer(), next.id);
    } catch {
      if (connectionVersion === version) await endRoom('Couldn’t connect', 'Try another match.', true);
      return;
    }
  }
  if (call?.id === next.id && next.privacyVersion >= call.privacyVersion) renderPrivacy(next);
  if (next.adult || !next.signal || prepared || !pc) return;
  prepared = true;
  const peer = pc;
  try {
    await peer.setRemoteDescription(next.signal);
    if (!next.initiator) await sendSignal(peer, await peer.createAnswer(), next.id);
  } catch {
    if (peer === pc) await endRoom('Couldn’t connect', 'Try another match.', true);
  }
}

function renderPrivacy(state) {
  call = { ...call, ...state };
  const reveal = call.ownReveal === true && privacyChoice;
  camera?.reveal(reveal);
  $('reveal').setAttribute('aria-pressed', reveal);
  $('reveal').querySelector('span').textContent = reveal ? 'Hide face' : 'Reveal face';
  const friends = call.isFriend;
  $('friend').querySelector('span').textContent = friends ? 'Friends' : call.ownFriend ? 'Cancel request' : call.theirFriend ? 'Accept friend' : 'Add friend';
  $('reveal').disabled = privacyChanging;
  $('friend').disabled = friends || privacyChanging;
  $('call-privacy').textContent = (reveal ? 'You’ve revealed your face. ' : 'Your face is blurred. ') +
    (call.theirReveal ? 'Your match has revealed their own face.' : 'Your match controls their own face blur.');
}

async function changePrivacy(reveal, friend) {
  if (!call || privacyChanging) return;
  const id = call.id;
  const wasRevealed = privacyChoice;
  privacyChanging = true;
  privacyChoice = reveal;
  if (!reveal) camera?.reveal(false);
  renderPrivacy(call);
  try {
    const state = await api('room/privacy', { callId: id, reveal, friend });
    if (call?.id === id && state.privacyVersion >= call.privacyVersion) renderPrivacy(state);
  } catch (error) {
    if (call?.id === id) {
      privacyChoice = reveal && wasRevealed;
      renderPrivacy(call);
      $('call-privacy').textContent = error.message;
    }
  } finally {
    if (call?.id === id) {
      privacyChanging = false;
      $('reveal').disabled = false;
      $('friend').disabled = call.isFriend;
    }
  }
}

function addFriend() {
  if (!call) return;
  if (call.ownFriend) { void changePrivacy(privacyChoice, false); return; }
  const id = call.id;
  show(call.theirFriend ? 'Accept friend' : 'Add friend', '<p>If you both agree, you’ll appear in each other’s Friends list. Each person controls their own face blur.</p><button class="primary" id="confirm-friend">Agree and add friend</button>');
  $('confirm-friend').onclick = () => {
    dialog.close();
    if (call?.id === id) void changePrivacy(privacyChoice, true);
  };
}

async function endRoom(title, description, notifyServer = false) {
  roomVersion++;
  polling = false;
  closePeer();
  setRoomMessage(title, description);
  $('next').hidden = false;
  if (notifyServer) {
    $('next').disabled = true;
    try { await api('room/leave', {}); } catch {} finally { $('next').disabled = false; }
  }
  await refreshAccount().catch(() => {});
}
function report(block = false) {
  if (!call) return;
  const callId = call.id;
  show(block ? 'Block this person' : 'Report this call', block
    ? '<p>This ends the call and prevents future matches with this person.</p><form><div class="status" role="status"></div><button class="primary" type="submit">Block person</button></form>'
    : `<p>Tell us what happened. Your match won’t receive this report.</p><form><label>Reason<select name="reason" required><option value="" selected disabled>Select a reason</option><option>Harassment</option><option>Sexual content without consent</option><option>Suspected underage user</option>${call.adult ? '' : '<option>Nudity in a standard room</option><option>Other</option>'}</select></label><label>Details (optional)<textarea name="note" maxlength="500" rows="3"></textarea></label><div class="status" role="status"></div><button class="primary" type="submit">Send report</button></form>`);
  formAction(async (data) => {
    await api('room/' + (block ? 'block' : 'report'), { callId, reason: data.get('reason'), note: data.get('note') });
    if (block) {
      dialog.close();
      await endRoom('Person blocked', 'You won’t be matched with them again.');
    } else show('Report sent', '<p>Your report has been saved.</p>');
  });
}

$('account').onclick = openAccount;
$('close-dialog').onclick = () => dialog.close();
$('hero-join').onclick = () => {
  $('match').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  $('join').focus({ preventScroll: true });
};
$('join').onclick = begin;
$('back').onclick = () => leaveRoom();
$('mic').onclick = () => { stream?.getAudioTracks().forEach((track) => { track.enabled = !track.enabled; }); syncMedia(); };
$('cam').onclick = () => { stream?.getVideoTracks().forEach((track) => { track.enabled = !track.enabled; }); syncMedia(); };
$('reveal').onclick = () => changePrivacy(!privacyChoice, call?.ownFriend === true);
$('friend').onclick = addFriend;
$('next').onclick = async () => {
  $('next').disabled = true;
  try {
    await api('room/leave', {});
    await joinQueue();
  } catch (error) { $('call-status').textContent = error.message; }
  finally { $('next').disabled = false; }
};
$('report').onclick = () => report();
$('block').onclick = () => report(true);
for (const button of document.querySelectorAll('[data-open]')) {
  button.onclick = () => {
    const page = button.dataset.open;
    if (page === 'plans') openPlans(); else show(...info[page]);
  };
}
window.addEventListener('pagehide', () => {
  if ($('call').hidden) return;
  navigator.sendBeacon('/api/room/leave', new Blob(['{}'], { type: 'application/json' }));
  stopMedia();
});

renderLobby();
refreshAccount().then(async () => {
  const url = new URL(location.href);
  if (url.searchParams.get('verification') !== 'return') return;
  url.searchParams.delete('verification');
  history.replaceState(history.state, '', url);
  const resume = async () => {
    openVerification('Checking your verification…');
    try { await checkVerification(); }
    catch (error) { if ($('verification-error')) $('verification-error').textContent = error.message; }
  };
  if (profile) await resume();
  else showAuth(resume, true);
}).catch((error) => { $('lobby-status').textContent = error.message; });
