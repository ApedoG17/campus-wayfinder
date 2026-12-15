// Camera screen (mockup 1): photo capture, GPS fix, GPS pill and compass.
// Owner: agent B. Self-initialises on import (contract/decisions.md D1).
// Emits a 'wayfinder:photo' event on document with
//   detail = { image, lat, lng, accuracy, heading }
// which flow.js turns into a POST /api/locate.

import { get, set, subscribe } from './state.js';
import { createHeadingFilter, classifyAccuracy } from './heading.js';

const MAX_EDGE = 1024;
const JPEG_QUALITY = 0.7;
const GPS_TIMEOUT_MS = 10000;

// ---------------------------------------------------------------- helpers

// Compress an image File to a JPEG, max 1024 px on the long edge, quality 0.7.
// Resolves to base64 without the data: prefix (contract D4).
export function compressPhoto(file) {
  return new Promise((resolve, reject) => {
    if (!file || (file.type && !file.type.startsWith('image/'))) {
      reject(new Error('not_image'));
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        // Modern browsers apply EXIF orientation when drawing an <img>.
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        const scale = Math.min(1, MAX_EDGE / Math.max(w, h));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
        canvas.width = canvas.height = 0; // free memory on low-end phones
        URL.revokeObjectURL(url);
        resolve(dataUrl.slice(dataUrl.indexOf(',') + 1));
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('decode_failed'));
    };
    img.src = url;
  });
}

// One high-accuracy GPS fix. Resolves {lat, lng, accuracy}; rejects with
// an Error whose .code is 'denied' | 'unavailable' | 'timeout' | 'unsupported'.
export function getFix() {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(Object.assign(new Error('unsupported'), { code: 'unsupported' }));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        }),
      (err) => {
        const code = err.code === 1 ? 'denied' : err.code === 3 ? 'timeout' : 'unavailable';
        reject(Object.assign(new Error(code), { code }));
      },
      { enableHighAccuracy: true, timeout: GPS_TIMEOUT_MS, maximumAge: 5000 },
    );
  });
}

export function gpsErrorMessage(code) {
  switch (code) {
    case 'denied':
      return 'Location is turned off for this site. Allow location in your browser settings, then try again.';
    case 'timeout':
      return 'Your phone took too long to find your location. Step outside or near a window and try again.';
    case 'unsupported':
      return 'This browser cannot share your location. Try Chrome or Safari.';
    default:
      return 'We could not find your location. Check that location (GPS) is on, then try again.';
  }
}

const POINTS_SHORT = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const POINTS_LONG = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
const pointIndex = (deg) => Math.round((((deg % 360) + 360) % 360) / 45) % 8;

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children) if (c) node.append(c);
  return node;
}

const ICON = {
  search:
    '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 16l4.5 4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  compass:
    '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 6.5l2.6 6.3h-5.2z" fill="currentColor"/></svg>',
};

// ---------------------------------------------------------------- capture-card status
// flow.js reports locate progress and errors here while the camera screen shows.

let statusEl;
let hintEl;

export function showCaptureStatus(message, kind = 'info', actions = []) {
  if (!statusEl) return;
  statusEl.replaceChildren();
  statusEl.className = `cap-status cap-status-${kind}`;
  statusEl.hidden = !message;
  if (hintEl) hintEl.hidden = !!message;
  if (!message) return;
  statusEl.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  const line = el('p', { class: 'cap-status-line' });
  if (kind === 'loading') line.append(el('span', { class: 'spinner', 'aria-hidden': 'true' }));
  line.append(el('span', { text: message }));
  statusEl.append(line);
  if (actions.length) {
    const row = el('div', { class: 'cap-actions' });
    for (const a of actions) row.append(el('button', { type: 'button', class: 'glass-pill', onclick: a.onClick, text: a.label }));
    statusEl.append(row);
  }
}

// ---------------------------------------------------------------- compass

const inPage = typeof document !== 'undefined'; // Node tests import this file through setup.js
const compassBtn = inPage ? document.getElementById('compass-btn') : null;
const isIOSPermission =
  typeof DeviceOrientationEvent !== 'undefined' &&
  typeof DeviceOrientationEvent.requestPermission === 'function';
export const compassNeedsTap = isIOSPermission;
let compassListening = false;
let compassWorking = false;
let compassWaiting = false;
let lastHeadingSet = 0;
let lastHeading = null;
const headingFilter = createHeadingFilter({});

function screenAngle() {
  const a = (screen.orientation && screen.orientation.angle) ?? window.orientation ?? 0;
  return Number(a) || 0;
}

function writeHeading(raw, iosAccuracy) {
  if (raw == null || Number.isNaN(raw)) return;
  const now = Date.now();
  const smoothed = headingFilter.push(raw, now);
  const h = (((smoothed + screenAngle()) % 360) + 360) % 360;
  // Throttle: every state.set notifies every module (map, 3D, arrow).
  const delta = lastHeading == null ? 360 : Math.abs(((h - lastHeading + 540) % 360) - 180);
  if (now - lastHeadingSet < 150 && delta < 10) return;
  if (delta < 1 && now - lastHeadingSet < 1000) return;
  lastHeadingSet = now;
  lastHeading = h;
  if (!compassWorking) {
    compassWorking = true;
    compassWaiting = false;
  }
  const headingAccuracy = classifyAccuracy({ iosAccuracy, spreadDeg: headingFilter.spreadDeg() });
  set({ user: { ...get().user, heading: Math.round(h), headingAccuracy } });
}

function onIOSOrientation(e) {
  if (typeof e.webkitCompassHeading === 'number') writeHeading(e.webkitCompassHeading, e.webkitCompassAccuracy);
}

function onAbsoluteOrientation(e) {
  if (e.alpha != null) writeHeading(360 - e.alpha);
}

function onRelativeOrientation(e) {
  // Firefox fallback: only trust readings that say they are absolute.
  if (e.absolute && e.alpha != null) writeHeading(360 - e.alpha);
}

let lastCompassLabel = '';
function renderCompassButton() {
  if (!compassBtn) return;
  const h = get().user && typeof get().user.heading === 'number' ? get().user.heading : null;
  let label;
  let aria;
  let mode;
  if (h != null) {
    const i = pointIndex(h);
    label = `Facing ${POINTS_SHORT[i]}`;
    aria = `Compass on, facing ${POINTS_LONG[i]}`;
    mode = 'on';
  } else if (compassWaiting) {
    label = 'Starting compass…';
    aria = 'Starting compass';
    mode = 'waiting';
  } else {
    label = 'Enable compass';
    aria = 'Enable compass for left and right directions';
    mode = 'off';
  }
  if (label === lastCompassLabel) return;
  lastCompassLabel = label;
  compassBtn.dataset.state = mode;
  compassBtn.setAttribute('aria-label', aria);
  compassBtn.innerHTML = `${ICON.compass}<span></span>`;
  compassBtn.lastChild.textContent = label;
}

function startCompassListeners() {
  if (compassListening) return;
  compassListening = true;
  if (isIOSPermission) {
    window.addEventListener('deviceorientation', onIOSOrientation);
  } else if ('ondeviceorientationabsolute' in window) {
    window.addEventListener('deviceorientationabsolute', onAbsoluteOrientation);
  } else {
    window.addEventListener('deviceorientation', onRelativeOrientation);
  }
}

function stopCompassListeners() {
  window.removeEventListener('deviceorientation', onIOSOrientation);
  window.removeEventListener('deviceorientationabsolute', onAbsoluteOrientation);
  window.removeEventListener('deviceorientation', onRelativeOrientation);
  compassListening = false;
}

function checkCompassArrives(fromTap) {
  setTimeout(() => {
    if (compassWorking) return;
    stopCompassListeners();
    compassWaiting = false;
    // Heading stays null; consumers fall back to direction of travel.
    if (get().user.heading != null && !fromTap) {
      renderCompassButton();
      return; // someone else (e.g. the simulated walk) owns heading right now
    }
    set({ user: { ...get().user, heading: null, headingAccuracy: null } });
    renderCompassButton();
    if (fromTap) {
      showCaptureStatus(
        'No compass reading from this phone. Directions will use compass points (north, south…) instead of left and right.',
        'warn',
      );
    }
  }, 3000);
}

// Turns the compass on for setup.js: 'ok' | 'blocked' | 'none'.
// On iOS it must be called directly from a tap.
export async function askCompass() {
  if (compassWorking) return 'ok';
  if (typeof DeviceOrientationEvent === 'undefined') return 'none';
  if (isIOSPermission) {
    try {
      if ((await DeviceOrientationEvent.requestPermission()) !== 'granted') return 'blocked';
    } catch {
      return 'blocked';
    }
    startCompassListeners();
    checkCompassArrives(false);
    return 'ok';
  }
  startCompassListeners();
  await new Promise((r) => setTimeout(r, 600)); // a phone with a compass reports at once
  return compassWorking ? 'ok' : 'none';
}

async function enableCompass() {
  if (compassWorking) {
    showCaptureStatus('Compass is on. Hold your phone flat in front of you for the best reading.', 'info');
    return;
  }
  if (typeof DeviceOrientationEvent === 'undefined') {
    showCaptureStatus('This browser has no compass support. Directions will use compass points instead of left and right.', 'warn');
    return;
  }
  compassWaiting = true;
  renderCompassButton();
  if (isIOSPermission) {
    let result = 'denied';
    try {
      // Must be called directly from the tap handler on iOS.
      result = await DeviceOrientationEvent.requestPermission();
    } catch {
      result = 'denied';
    }
    if (result !== 'granted') {
      compassWaiting = false;
      set({ user: { ...get().user, heading: null, headingAccuracy: null } });
      renderCompassButton();
      showCaptureStatus(
        'Compass access was not allowed. To turn it on, close and reopen this page, then tap "Enable compass" and choose Allow.',
        'warn',
      );
      return;
    }
  }
  startCompassListeners();
  checkCompassArrives(true);
}

// ---------------------------------------------------------------- GPS pill (#pills)

const pillsRoot = inPage ? document.getElementById('pills') : null;
let gpsPill;
let gpsError = null; // last getFix error code, cleared by a good fix

function renderGpsPill() {
  if (!gpsPill) return;
  const u = get().user || {};
  let text;
  let mode;
  if (typeof u.accuracy === 'number' && typeof u.lat === 'number') {
    text = `GPS ±${Math.max(1, Math.round(u.accuracy))} m`;
    mode = u.accuracy <= 30 ? 'good' : 'fair';
  } else if (gpsError === 'denied') {
    text = 'GPS off';
    mode = 'bad';
  } else if (gpsError) {
    text = 'No GPS fix';
    mode = 'bad';
  } else {
    text = 'Finding GPS…';
    mode = 'wait';
  }
  if (gpsPill.dataset.text === text) return;
  gpsPill.dataset.text = text;
  gpsPill.dataset.mode = mode;
  gpsPill.lastChild.textContent = text;
}

// ---------------------------------------------------------------- live camera (shared with flow.js)

export function cameraSupported() {
  return !!(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');
}

function camError(kind, cause) {
  return Object.assign(new Error(kind), { camKind: kind, cause });
}

// Open the rear camera. Rejects with .camKind = 'unavailable' | 'denied' | 'notfound' | 'error'.
export async function openStream() {
  if (!cameraSupported()) throw camError('unavailable');
  const md = navigator.mediaDevices;
  try {
    return await md.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: false,
    });
  } catch (err) {
    const name = err && err.name;
    if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') throw camError('denied', err);
    if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError' || name === 'ConstraintNotSatisfiedError') {
      // Retry once with no constraints (e.g. a laptop with only a front camera).
      try {
        return await md.getUserMedia({ video: true, audio: false });
      } catch (err2) {
        const n2 = err2 && err2.name;
        if (n2 === 'NotAllowedError' || n2 === 'SecurityError') throw camError('denied', err2);
        if (n2 === 'NotFoundError' || n2 === 'DevicesNotFoundError') throw camError('notfound', err2);
        throw camError('error', err2);
      }
    }
    throw camError('error', err);
  }
}

export function stopStream(stream) {
  if (!stream) return;
  for (const t of stream.getTracks()) {
    try {
      t.stop();
    } catch {
      /* already stopped */
    }
  }
}

// Resolves once the <video> has real frames (or after 6 s, whichever first).
export function videoReady(video) {
  return new Promise((resolve) => {
    const done = () => {
      video.removeEventListener('loadedmetadata', done);
      video.removeEventListener('playing', done);
      clearTimeout(t);
      resolve(video.videoWidth > 0);
    };
    const t = setTimeout(done, 6000);
    if (video.readyState >= 1 && video.videoWidth > 0) done();
    else {
      video.addEventListener('loadedmetadata', done);
      video.addEventListener('playing', done);
    }
    const p = video.play();
    if (p && p.catch) p.catch(() => {});
  });
}

// Current video frame as JPEG, max 1024 px on the long edge, quality 0.7 (same as
// compressPhoto). Returns { image: base64 without prefix, dataUrl }.
export function frameToJpeg(video) {
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (!w || !h) throw new Error('no_frame');
  const scale = Math.min(1, MAX_EDGE / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  canvas.width = canvas.height = 0;
  return { image: dataUrl.slice(dataUrl.indexOf(',') + 1), dataUrl };
}

// ---------------------------------------------------------------- camera screen (#capture)

const root = inPage ? document.getElementById('capture') : null;
let previewEl;
let fileInput;
let uploadInput;
let videoEl;
let liveShutter;
let fileShutter;
let camMsgEl;
let camBtn;
let busy = false;
let lastSource = null; // () => Promise<base64>, for "Try location again"

// Live camera state: idle | starting | live | denied | notfound | unavailable | error
let camState = 'idle';
let stream = null;
let camGen = 0;

const CAM_MESSAGES = {
  starting: 'Starting camera… If your browser asks, choose Allow.',
  denied: 'Camera blocked. Allow camera for this site in your browser settings, or tap the shutter to use your camera app.',
  notfound: 'No camera found on this device. Tap the shutter to pick a photo, or upload one.',
  unavailable: 'Live camera is not available in this browser. Tap the shutter to use your camera app, or upload a photo.',
  error: 'The camera could not start (another app may be using it). Tap "Turn on camera" to try again, or tap the shutter to use your camera app.',
};

function renderCam() {
  if (!videoEl) return;
  const live = camState === 'live';
  videoEl.hidden = !live;
  liveShutter.hidden = !live;
  fileShutter.hidden = live;
  fileInput.tabIndex = live ? -1 : 0;
  const msg = CAM_MESSAGES[camState] || '';
  camMsgEl.textContent = msg;
  camMsgEl.hidden = !msg;
  camMsgEl.dataset.kind = camState;
  camBtn.hidden = !['idle', 'denied', 'error'].includes(camState) || !cameraSupported();
  root.dataset.cam = camState;
}

async function startCamera() {
  if (!videoEl) return;
  if (!cameraSupported()) {
    camState = 'unavailable';
    renderCam();
    return;
  }
  if (stream || camState === 'starting') return;
  const gen = ++camGen;
  camState = 'starting';
  renderCam();
  try {
    const s = await openStream();
    if (gen !== camGen || get().screen !== 'capture' || document.hidden) {
      stopStream(s);
      return;
    }
    stream = s;
    const track = s.getVideoTracks()[0];
    if (track) {
      track.addEventListener('ended', () => {
        if (stream !== s) return;
        stream = null;
        videoEl.srcObject = null;
        camState = 'idle';
        renderCam();
      });
    }
    videoEl.srcObject = s;
    const ok = await videoReady(videoEl);
    if (gen !== camGen) return;
    camState = ok ? 'live' : 'error';
    if (!ok) stopCamera('error');
  } catch (err) {
    if (gen !== camGen) return;
    camState = (err && err.camKind) || 'error';
  }
  renderCam();
}

function stopCamera(nextState = 'idle') {
  camGen++;
  if (stream) stopStream(stream);
  stream = null;
  if (videoEl) videoEl.srcObject = null;
  if (camState === 'live' || camState === 'starting' || nextState !== 'idle') camState = nextState;
  renderCam();
}

function goSearch() {
  set({ screen: 'identify' });
  requestAnimationFrame(() => {
    const input = document.getElementById('search-input');
    if (input) input.focus();
  });
}

function goMap() {
  set({ screen: 'guide' });
}

function showPreview(src, revoke) {
  if (!previewEl) return;
  previewEl.onload = revoke ? () => URL.revokeObjectURL(src) : null;
  previewEl.src = src;
  previewEl.hidden = false;
}

// Shared pipeline: GPS fix + compressed image -> 'wayfinder:photo'.
async function processPhoto(source) {
  if (busy) return;
  busy = true;
  lastSource = source;
  fileInput.disabled = uploadInput.disabled = true;
  liveShutter.disabled = true;
  showCaptureStatus('Getting your location and preparing the photo…', 'loading');

  const [fixResult, imageResult] = await Promise.allSettled([getFix(), source()]);
  busy = false;
  fileInput.disabled = uploadInput.disabled = false;
  liveShutter.disabled = false;
  fileInput.value = ''; // allow the same photo to be chosen again
  uploadInput.value = '';

  if (imageResult.status === 'rejected') {
    previewEl.hidden = true;
    showCaptureStatus('We could not read that photo. Please take it again.', 'error');
    return;
  }
  const image = imageResult.value;
  lastSource = () => Promise.resolve(image);

  let fix;
  if (fixResult.status === 'fulfilled') {
    fix = fixResult.value;
    gpsError = null;
    set({ user: { ...get().user, lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy, picked: null } });
  } else {
    gpsError = (fixResult.reason && fixResult.reason.code) || 'unavailable';
    // Fall back to a recent fix from the map's watchPosition, if any.
    const u = get().user;
    if (u && u.lat != null && u.lng != null) {
      fix = { lat: u.lat, lng: u.lng, accuracy: u.accuracy };
    } else {
      renderGpsPill();
      showCaptureStatus(gpsErrorMessage(gpsError), 'error', [
        { label: 'Try location again', onClick: () => processPhoto(lastSource) },
        { label: 'Search instead', onClick: goSearch },
      ]);
      return;
    }
  }

  showCaptureStatus('Finding which building this is…', 'loading');
  document.dispatchEvent(
    new CustomEvent('wayfinder:photo', {
      detail: {
        image,
        lat: fix.lat,
        lng: fix.lng,
        accuracy: fix.accuracy ?? null,
        heading: get().user.heading ?? null,
      },
    }),
  );
}

// Choose a picture from the phone, from any screen; the camera screen shows the result.
let uploading = false;
export function pickPicture() {
  if (uploadInput) uploadInput.click();
}

function handleFile(file) {
  if (!file || busy) return;
  if (get().screen !== 'capture') {
    uploading = true; // no live camera needed
    set({ screen: 'capture' });
    uploading = false;
  }
  try {
    showPreview(URL.createObjectURL(file), true);
  } catch {
    /* preview is optional */
  }
  processPhoto(() => compressPhoto(file));
}

function shoot() {
  if (busy || camState !== 'live') return;
  let frame;
  try {
    frame = frameToJpeg(videoEl);
  } catch {
    showCaptureStatus('The camera is not ready yet. Wait a moment and tap the shutter again.', 'warn');
    return;
  }
  showPreview(frame.dataUrl, false); // frozen frame in the viewfinder
  processPhoto(() => Promise.resolve(frame.image));
}

function initCapture() {
  if (!root) return;
  const inputId = 'capture-input';
  fileInput = el('input', {
    id: inputId,
    type: 'file',
    accept: 'image/*',
    capture: 'environment',
    class: 'visually-hidden',
    onchange: (e) => handleFile(e.target.files && e.target.files[0]),
  });
  uploadInput = el('input', {
    id: 'capture-upload',
    type: 'file',
    accept: 'image/*',
    class: 'visually-hidden',
    onchange: (e) => handleFile(e.target.files && e.target.files[0]),
  });

  videoEl = el('video', { class: 'cap-video', autoplay: true, muted: true, playsinline: true, 'aria-hidden': 'true', hidden: true });
  videoEl.muted = true; // iOS autoplay needs the property, not just the attribute
  videoEl.playsInline = true;
  videoEl.setAttribute('webkit-playsinline', '');

  const searchIconBtn = el('button', {
    type: 'button',
    class: 'glass-round cap-search-btn',
    'aria-label': 'Search for a place',
    html: ICON.search,
    onclick: goSearch,
  });

  previewEl = el('img', { class: 'viewfinder-photo', alt: 'Your photo', hidden: true });
  const viewfinder = el(
    'div',
    { class: 'viewfinder' },
    previewEl,
    el('span', { class: 'vf-corner vf-tl', 'aria-hidden': 'true' }),
    el('span', { class: 'vf-corner vf-tr', 'aria-hidden': 'true' }),
    el('span', { class: 'vf-corner vf-bl', 'aria-hidden': 'true' }),
    el('span', { class: 'vf-corner vf-br', 'aria-hidden': 'true' }),
  );

  hintEl = el('p', { class: 'cap-hint', text: 'Point at a building or its signboard and tap the shutter.' });
  camMsgEl = el('p', { class: 'cap-cam-msg', role: 'status', hidden: true });
  statusEl = el('div', { class: 'cap-status', hidden: true });
  camBtn = el('button', { type: 'button', class: 'glass-pill cap-tool', text: 'Turn on camera', hidden: true, onclick: () => startCamera() });
  const uploadPill = el('label', { for: 'capture-upload', class: 'glass-pill cap-tool', text: 'Upload photo' });
  const card = el(
    'div',
    { class: 'cap-card' },
    el('h2', { class: 'cap-title', text: 'Where are you?' }),
    hintEl,
    camMsgEl,
    statusEl,
    el('div', { class: 'cap-tools' }, camBtn, uploadInput, uploadPill),
  );

  // Two shutters: a button that grabs a frame from the live feed, and the
  // label for the file input (camera app) when there is no live feed.
  liveShutter = el(
    'button',
    { type: 'button', class: 'shutter', 'aria-label': 'Take a photo of a building', hidden: true, onclick: shoot },
    el('span', { class: 'shutter-disc', 'aria-hidden': 'true' }),
  );
  fileShutter = el(
    'label',
    { for: inputId, class: 'shutter', title: 'Take a photo' },
    el('span', { class: 'visually-hidden', text: 'Take a photo of a building' }),
    el('span', { class: 'shutter-disc', 'aria-hidden': 'true' }),
  );
  const row = el(
    'div',
    { class: 'cap-row' },
    el('button', { type: 'button', class: 'glass-pill cap-side', text: 'Search', onclick: goSearch }),
    liveShutter,
    fileInput,
    fileShutter,
    el('button', { type: 'button', class: 'glass-pill cap-side', text: 'Map', 'aria-label': 'Browse the campus map', onclick: goMap }),
  );

  root.replaceChildren(
    videoEl,
    searchIconBtn,
    viewfinder,
    el('div', { class: 'cap-bottom' }, card, row),
  );
  renderCam();
}

function initPills() {
  if (!pillsRoot) return;
  gpsPill = el(
    'p',
    { class: 'glass-pill gps-pill', role: 'status', 'aria-live': 'off' },
    el('span', { class: 'gps-dot', 'aria-hidden': 'true' }),
    el('span', { text: '' }),
  );
  pillsRoot.replaceChildren(gpsPill);
  renderGpsPill();
}

initCapture();
initPills();

subscribe((_s, patch) => {
  if ('user' in patch) {
    renderGpsPill();
    renderCompassButton();
  }
  if ('screen' in patch) {
    if (get().screen === 'capture') {
      // Returning to the camera: clear the old photo and any stale message.
      if (!busy) {
        showCaptureStatus('');
        if (previewEl) previewEl.hidden = true;
      }
      if (!document.hidden && !uploading) startCamera();
    } else {
      stopCamera(); // battery and the camera light
    }
  }
});

if (inPage) {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopCamera();
    else if (get().screen === 'capture') startCamera();
  });
  window.addEventListener('pagehide', () => stopCamera());
  if (get().screen === 'capture' && !document.hidden) startCamera();
}


if (compassBtn) {
  compassBtn.type = 'button';
  compassBtn.classList.add('glass-pill');
  renderCompassButton();
  compassBtn.addEventListener('click', enableCompass);
  // Android / desktop need no permission: start quietly so the user gets
  // left/right without a tap. iOS waits for the tap.
  if (!isIOSPermission && typeof DeviceOrientationEvent !== 'undefined') {
    startCompassListeners();
    checkCompassArrives(false);
  }
}
