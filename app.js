'use strict';

// ===================================================================
// Daily color generation — pure client-side, deterministic by date.
// There's no server at all (this is itch.io static hosting), so this
// IS the "backend": the same date string always produces the same
// color for every player, which is all a Wordle-style daily game
// needs. Picks in HSB space with saturation/brightness clamped to a
// muted, "found in the real world and photographed on a phone camera"
// band rather than uniform RGB, which skews heavily toward neon colors.
// ===================================================================

const DailyColor = (() => {
  const MASK = 0xffffffffffffffffn;

  function fnv1aHash(str) {
    let hash = 0xcbf29ce484222325n;
    const prime = 0x100000001b3n;
    const bytes = new TextEncoder().encode(str);
    for (const byte of bytes) {
      hash ^= BigInt(byte);
      hash = (hash * prime) & MASK;
    }
    return hash;
  }

  function fraction(bigValue) {
    return Number(bigValue % 1000000n) / 1000000;
  }

  function todayDateString() {
    const now = new Date();
    const y = now.getUTCFullYear();
    const m = String(now.getUTCMonth() + 1).padStart(2, '0');
    const d = String(now.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function displayDateString(dateString) {
    const [y, m, d] = dateString.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  }

  function challengeForDate(dateString) {
    const hash = fnv1aHash(dateString);
    const hueFraction = fraction((hash * 0x9e3779b97f4a7c15n) & MASK);
    const satFraction = fraction((hash * 0xbf58476d1ce4e5b9n) & MASK);
    const briFraction = fraction((hash * 0x94d049bb133111ebn) & MASK);

    const hue = hueFraction * 360;
    const saturation = 0.18 + satFraction * 0.42; // ~18%...60%, muted not neon
    const brightness = 0.35 + briFraction * 0.45; // ~35%...80%, avoids extremes

    const rgb = ColorMath.rgbFromHsb(hue, saturation, brightness);
    const hex = ColorMath.hexFromRgb(rgb);
    return { date: dateString, hex };
  }

  return { todayDateString, displayDateString, challengeForDate };
})();

// ===================================================================
// Persistence — localStorage stands in for UserDefaults. No accounts,
// no streak (removed by explicit design choice), just "did this
// device already play today."
// ===================================================================

const Persistence = (() => {
  const RESULTS_KEY = 'hexactResults';
  const PRACTICED_KEY = 'hexactHasPracticed';

  function allResults() {
    try {
      const raw = localStorage.getItem(RESULTS_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch (e) {
      return [];
    }
  }

  function hasPlayedToday(dateString) {
    return allResults().some((r) => r.date === dateString);
  }

  function saveResult(result) {
    const results = allResults();
    results.push(result);
    try {
      localStorage.setItem(RESULTS_KEY, JSON.stringify(results));
    } catch (e) {
      // best-effort; a failed save just means hasPlayedToday won't gate
      // next launch, not worth surfacing to the player.
    }
  }

  function hasPracticed() {
    try {
      return localStorage.getItem(PRACTICED_KEY) === '1';
    } catch (e) {
      return true; // if we can't read it, don't force practice on every launch
    }
  }

  function markPracticed() {
    try {
      localStorage.setItem(PRACTICED_KEY, '1');
    } catch (e) {
      // best-effort; worst case the practice round reappears next launch
    }
  }

  return { allResults, hasPlayedToday, saveResult, hasPracticed, markPracticed };
})();

// ===================================================================
// Score descriptor — one word per decile, worst to best.
// ===================================================================

function descriptorWord(score) {
  if (score <= 9) return 'Abysmal';
  if (score <= 19) return 'Rough';
  if (score <= 29) return 'Poor';
  if (score <= 39) return 'Meh';
  if (score <= 49) return 'Fair';
  if (score <= 59) return 'Decent';
  if (score <= 69) return 'Solid';
  if (score <= 79) return 'Great';
  if (score <= 89) return 'Superb';
  return 'Legendary';
}

function descriptorColor(score) {
  if (score >= 75) return '#34c759'; // green  (was grade S/A)
  if (score >= 55) return '#ffcc00'; // yellow (was grade B)
  if (score >= 35) return '#ff9500'; // orange (was grade C)
  return '#ff3b30'; // red (was grade D)
}

// ===================================================================
// Aspect-fill coordinate mapping — a view showing an image with
// object-fit:cover (CSS's equivalent of SwiftUI's .scaledToFill()) is
// scaled up uniformly until it covers the container, then
// center-cropped. Both directions live here together, same reasoning
// as the original AspectFillMapping.swift: so the live sampler and the
// share-card callout drawing can't drift apart from each other.
// ===================================================================

const AspectFill = (() => {
  function clamp01(v) {
    return Math.min(Math.max(v, 0), 1);
  }

  function normalizedImagePoint(viewPoint, viewSize, imageSize) {
    if (imageSize.width <= 0 || imageSize.height <= 0 || viewSize.width <= 0 || viewSize.height <= 0) {
      return { x: 0.5, y: 0.5 };
    }
    const scale = Math.max(viewSize.width / imageSize.width, viewSize.height / imageSize.height);
    const scaledW = imageSize.width * scale;
    const scaledH = imageSize.height * scale;
    const offsetX = (scaledW - viewSize.width) / 2;
    const offsetY = (scaledH - viewSize.height) / 2;
    const imageX = (viewPoint.x + offsetX) / scale;
    const imageY = (viewPoint.y + offsetY) / scale;
    return { x: clamp01(imageX / imageSize.width), y: clamp01(imageY / imageSize.height) };
  }

  function viewPoint(normalizedPoint, imageSize, viewSize) {
    if (imageSize.width <= 0 || imageSize.height <= 0 || viewSize.width <= 0 || viewSize.height <= 0) {
      return { x: viewSize.width / 2, y: viewSize.height / 2 };
    }
    const scale = Math.max(viewSize.width / imageSize.width, viewSize.height / imageSize.height);
    const scaledW = imageSize.width * scale;
    const scaledH = imageSize.height * scale;
    const offsetX = (scaledW - viewSize.width) / 2;
    const offsetY = (scaledH - viewSize.height) / 2;
    return {
      x: normalizedPoint.x * imageSize.width * scale - offsetX,
      y: normalizedPoint.y * imageSize.height * scale - offsetY,
    };
  }

  return { normalizedImagePoint, viewPoint };
})();

// ===================================================================
// Color sampler — averages a fixed NxN pixel block (plain sum/divide,
// not a circular mask), same spec as the iOS version. getImageData
// only reads the requested rect, so this stays cheap per call
// regardless of the canvas's total size — no need to recreate any
// expensive context per call (that was the CIContext bug on iOS;
// there's no equivalent trap here, canvas 2D contexts are cheap).
// ===================================================================

function averageColorFromCanvas(ctx, imgWidth, imgHeight, normalizedPoint, sampleSizePx = 10) {
  const centerX = Math.floor(normalizedPoint.x * imgWidth);
  const centerY = Math.floor(normalizedPoint.y * imgHeight);
  const half = Math.floor(Math.max(1, sampleSizePx) / 2);

  const minX = Math.max(0, centerX - half);
  const maxX = Math.min(imgWidth - 1, centerX + half - 1);
  const minY = Math.max(0, centerY - half);
  const maxY = Math.min(imgHeight - 1, centerY + half - 1);
  if (minX > maxX || minY > maxY) return null;

  const w = maxX - minX + 1;
  const h = maxY - minY + 1;
  const data = ctx.getImageData(minX, minY, w, h).data;

  let rSum = 0, gSum = 0, bSum = 0;
  const count = w * h;
  for (let i = 0; i < data.length; i += 4) {
    rSum += data[i];
    gSum += data[i + 1];
    bSum += data[i + 2];
  }
  return { r: rSum / count / 255, g: gSum / count / 255, b: bSum / count / 255 };
}

// ===================================================================
// App — the state machine wiring every screen together, mirroring
// RootView/GameViewModel from the iOS version.
// ===================================================================

const App = (() => {
  const MAX_PHOTO_DIMENSION = 1600; // caps memory/draw cost; plenty for 10x10 sampling

  let challenge = null;
  let imageSize = { width: 0, height: 0 };
  let normalizedPoint = null;
  let sampledHex = null;
  let score = 0;
  let isPracticeRound = false;
  let promptCycleToken = 0; // lets a stale caption cycle (from a prior round) bail out

  const el = {};
  function $(id) {
    if (!el[id]) el[id] = document.getElementById(id);
    return el[id];
  }

  function showScreen(id) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
    $(id).classList.add('active');
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // ---- Boot ----
  // A first-time player gets one practice round (a random color, never
  // saved, never gating "already played today") before the real daily
  // challenge — same idea as MapTap's practice round. A flag in
  // localStorage, separate from the results list, makes sure it only
  // ever runs once per device, not once per day.

  async function start() {
    if (!Persistence.hasPracticed()) {
      Persistence.markPracticed();
      await runPracticeRound();
      return;
    }
    await startDailyChallenge();
  }

  async function runPracticeRound() {
    isPracticeRound = true;
    challenge = randomPracticeChallenge();
    showScreen('screen-reveal');
    await runRevealSequence();
  }

  async function startDailyChallenge() {
    isPracticeRound = false;
    const dateString = DailyColor.todayDateString();
    challenge = DailyColor.challengeForDate(dateString);

    if (Persistence.hasPlayedToday(dateString)) {
      showScreen('screen-alreadyPlayed');
      return;
    }

    showScreen('screen-reveal');
    runRevealSequence();
  }

  function randomPracticeChallenge() {
    // Same muted HSB band as the real daily colors, just not derived
    // from a date — this one's throwaway and different every time.
    const hue = Math.random() * 360;
    const saturation = 0.18 + Math.random() * 0.42;
    const brightness = 0.35 + Math.random() * 0.45;
    const rgb = ColorMath.rgbFromHsb(hue, saturation, brightness);
    return { date: 'practice', hex: ColorMath.hexFromRgb(rgb) };
  }

  // ---- Reveal (title -> swatch) ----

  async function runRevealSequence() {
    const titlePhase = $('reveal-title');
    const swatchPhase = $('reveal-swatch');

    // Reset in case this is the second time through (practice -> daily):
    // the previous round left these mid- or post-animation.
    titlePhase.classList.remove('hidden', 'show-title', 'show-date');
    swatchPhase.classList.add('hidden');
    swatchPhase.classList.remove('show-card');
    $('reveal-prompt').classList.add('hidden');
    $('reveal-prompt-lines').innerHTML = '';
    $('reveal-prompt-next').classList.remove('visible');
    $('reveal-prompt-next').classList.add('hidden');
    promptCycleToken++; // invalidate any still-running cycle from a prior round
    $('swatch-box-fill').style.transition = 'none';
    $('swatch-box-fill').style.backgroundColor = '#000';

    const dateEl = $('reveal-date');
    dateEl.textContent = isPracticeRound ? 'Practice Round' : DailyColor.displayDateString(challenge.date);
    dateEl.classList.toggle('practice-label', isPracticeRound);

    titlePhase.classList.add('show-title');
    await sleep(1200);
    titlePhase.classList.add('show-date');

    // "Practice Round" lingers noticeably longer than the ordinary date
    // line — it's the one time this label matters, so it shouldn't be
    // easy to miss.
    await sleep(isPracticeRound ? 2300 : 1100);
    titlePhase.classList.remove('show-title', 'show-date');
    await sleep(350);
    await sleep(250); // brief blank beat, nothing on screen

    titlePhase.classList.add('hidden');
    swatchPhase.classList.remove('hidden');
    await sleep(20);
    swatchPhase.classList.add('show-card');

    await sleep(200);
    await animateDigitsAndSwatch();
  }

  async function animateDigitsAndSwatch() {
    const cleanedHex = challenge.hex.replace('#', '').toUpperCase();
    const chars = cleanedHex.split('');
    const digitEls = [...document.querySelectorAll('#swatch-hex .digit')];
    digitEls.forEach((d) => (d.textContent = '0')); // reset in case of a second round (practice -> daily)
    const swatchBox = $('swatch-box-fill');

    // Swatch fades smoothly to the real color, fully decoupled from the
    // independent per-digit "slot machine" spin below.
    swatchBox.style.transition = 'background-color 3.2s ease-in-out';
    // Force layout so the transition engages before we set the target.
    void swatchBox.offsetWidth;
    swatchBox.style.backgroundColor = hexToCss(challenge.hex);

    // The instruction card now starts in alongside the digit spin instead
    // of waiting for it to finish — runPromptCycle is deliberately not
    // awaited here, so it proceeds in parallel with the spin below.
    $('reveal-prompt').classList.remove('hidden');
    runPromptCycle();

    await Promise.all(chars.map((c, i) => spinDigit(digitEls[i], i, c)));
  }

  // How long the camera-screen coach-mark overlay (a separate, single-line
  // element — see showCameraOverlay) stays up before fading on its own.
  // Not used by the reveal-screen slides below anymore: those are now
  // hand-advanced rather than timed, since a forced duration either ran
  // short for the denser lines or dragged for the simple ones.
  function promptDurationMs(text) {
    return Math.max(3200, text.length * 80);
  }

  let nextTapHandler = null;
  function waitForNextTap(nextButton) {
    return new Promise((resolve) => {
      if (nextTapHandler) nextButton.removeEventListener('pointerup', nextTapHandler);
      nextTapHandler = (e) => {
        e.stopPropagation(); // don't let this bubble up to the "tap anywhere" camera listener
        nextButton.removeEventListener('pointerup', nextTapHandler);
        nextTapHandler = null;
        resolve();
      };
      nextButton.addEventListener('pointerup', nextTapHandler);
    });
  }

  // Renders one slide's lines into the container, fading each in after the
  // one before it — the first sentence lands, then the second follows a
  // beat later, rather than both appearing together as one block.
  async function showSlideLines(container, lines, token) {
    container.innerHTML = '';
    const lineEls = lines.map((text) => {
      const p = document.createElement('p');
      p.className = 'prompt-line';
      p.textContent = text;
      container.appendChild(p);
      return p;
    });
    for (let i = 0; i < lineEls.length; i++) {
      if (token !== promptCycleToken) return false;
      void lineEls[i].offsetWidth; // engage the transition before adding 'visible'
      lineEls[i].classList.add('visible');
      if (i < lineEls.length - 1) await sleep(550); // stagger before the next line lands
    }
    return true;
  }

  async function runPromptCycle() {
    // Walks through the how-to-play as a small hand-advanced slide deck
    // right under the swatch, instead of timing each line — the player
    // taps "Next" to move on, at their own pace, rather than racing (or
    // being bored by) a guessed duration. A slide can hold more than one
    // related line, revealed one after another rather than all at once.
    //
    // The daily round (not practice) skips all of this — no slides, no
    // "Next" button, just the one closing line, immediately: once
    // someone's done the practice round, they know how it works.
    const practiceSlides = [
      [
        'A hex code is a six-character label that represents an exact color displayed on a screen.',
        'The six characters split into three pairs for Red, Green, and Blue light — each pair runs from 00 (off) to FF (full brightness) using 0–9 and A–F.',
      ],
      [
        'A new hex code is randomly generated each round.',
        'The goal: find and capture an exact match from your surroundings.',
      ],
    ];
    const slides = isPracticeRound ? practiceSlides : [];
    const finalLine = "When you're ready, tap anywhere to open the camera.";

    const token = ++promptCycleToken;
    const linesEl = $('reveal-prompt-lines');
    const nextButton = $('reveal-prompt-next');
    nextButton.classList.remove('visible');
    nextButton.classList.add('hidden');

    for (let i = 0; i < slides.length; i++) {
      if (token !== promptCycleToken) return;
      const finished = await showSlideLines(linesEl, slides[i], token);
      if (!finished || token !== promptCycleToken) return;

      // The button only shows up once both lines have landed — it's the
      // "I've read this, move on" control, not part of the reveal itself.
      await sleep(400);
      if (token !== promptCycleToken) return;
      nextButton.classList.remove('hidden');
      void nextButton.offsetWidth;
      nextButton.classList.add('visible');
      await waitForNextTap(nextButton);
      if (token !== promptCycleToken) return;
      nextButton.classList.remove('visible');
      nextButton.classList.add('hidden');
    }

    if (token !== promptCycleToken) return;
    const finished = await showSlideLines(linesEl, [finalLine], token);
    if (!finished || token !== promptCycleToken) return;

    // The closing line stays up until they tap anywhere on the screen —
    // that's the actual cue to open the camera, for both practice and
    // daily rounds.
    const tapTarget = $('screen-reveal');
    const onTap = () => {
      tapTarget.removeEventListener('pointerup', onTap);
      enterCameraScreen();
    };
    tapTarget.addEventListener('pointerup', onTap);
  }

  function spinDigit(el, index, targetChar) {
    return new Promise((resolve) => {
      const targetValue = parseInt(targetChar, 16);
      const loops = 2 + Math.floor(Math.random() * 2); // 2 or 3
      const totalSteps = loops * 16 + targetValue + 1;
      let step = 0;

      setTimeout(function tick() {
        if (step >= totalSteps) {
          el.textContent = targetChar;
          resolve();
          return;
        }
        el.textContent = (step % 16).toString(16).toUpperCase();
        const progress = step / Math.max(totalSteps - 1, 1);
        const eased = progress * progress;
        const delayMs = 22 + eased * 140;
        step++;
        setTimeout(tick, delayMs);
      }, index * 90);
    });
  }

  function hexToCss(hex) {
    return hex; // already a valid #RRGGBB string
  }

  // ---- Camera ----
  // A live getUserMedia preview, same spirit as the iOS AVCaptureSession
  // viewfinder — not a handoff to the OS camera app. The hidden file
  // input is kept only as a fallback for when the camera can't be
  // reached at all (permission denied, no camera, insecure context such
  // as a plain file:// double-click instead of https://).

  let cameraStream = null;

  function wireCameraScreen() {
    $('shutter-button').addEventListener('click', () => {
      const video = $('camera-video');
      if (!video.videoWidth) return; // stream not ready yet, ignore the tap
      captureFrameFromVideo(video);
    });
    $('camera-retry-button').addEventListener('click', () => startCameraStream());
    $('camera-fallback-input').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      stopCameraStream();
      await handleCapturedFile(file);
    });
  }

  async function enterCameraScreen() {
    // The camera screen already carries its own instructional text — the
    // coach-mark overlay (practice only) or nothing at all (daily) — so
    // there's no separate hint line here anymore (it used to double up
    // with the overlay, showing two lines of text at once).
    showScreen('screen-camera');
    const started = await startCameraStream();
    if (isPracticeRound && started) showCameraOverlay();
  }

  async function showCameraOverlay() {
    const overlay = $('camera-overlay');
    const text = $('camera-overlay-text');
    const message = 'After you snap the photo, tap and drag to select your closest match.';
    text.textContent = message;
    overlay.classList.remove('hidden');
    void overlay.offsetWidth;
    overlay.classList.add('visible');
    await sleep(promptDurationMs(message));
    overlay.classList.remove('visible');
    await sleep(300); // let the fade-out finish before fully hiding
    overlay.classList.add('hidden');
  }

  async function startCameraStream() {
    hideCameraError();
    stopCameraStream();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showCameraError({ name: 'Unsupported' });
      return false;
    }

    try {
      cameraStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      const video = $('camera-video');
      video.srcObject = cameraStream;
      await video.play().catch(() => {}); // autoplay+muted+playsinline covers this; ignore stray rejections
      return true;
    } catch (err) {
      showCameraError(err);
      return false;
    }
  }

  function stopCameraStream() {
    if (cameraStream) {
      cameraStream.getTracks().forEach((t) => t.stop());
      cameraStream = null;
    }
    const video = $('camera-video');
    if (video) video.srcObject = null;
  }

  function showCameraError(err) {
    let msg = "Couldn't access the camera.";
    if (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) {
      msg = 'Camera access was denied. Allow camera access for this site in your browser settings, then try again.';
    } else if (err && err.name === 'NotFoundError') {
      msg = 'No camera was found on this device.';
    } else if (err && err.name === 'Unsupported') {
      msg = "This browser can't reach the camera here (it may need to be loaded over https:// rather than opened as a local file).";
    }
    $('camera-error-text').textContent = msg;
    $('camera-error').classList.remove('hidden');
    $('shutter-button').classList.add('hidden');
  }

  function hideCameraError() {
    $('camera-error').classList.add('hidden');
    $('shutter-button').classList.remove('hidden');
  }

  function captureFrameFromVideo(video) {
    const scale = Math.min(1, MAX_PHOTO_DIMENSION / Math.max(video.videoWidth, video.videoHeight));
    const targetW = Math.round(video.videoWidth * scale);
    const targetH = Math.round(video.videoHeight * scale);

    const canvas = $('placement-canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(video, 0, 0, targetW, targetH);

    stopCameraStream();

    imageSize = { width: targetW, height: targetH };
    showScreen('screen-placement');
    setupPlacement(canvas, ctx);
  }

  async function handleCapturedFile(file) {
    let bitmap;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch (err) {
      // Fallback for browsers without imageOrientation support — EXIF
      // rotation may not be corrected in this path, a known limitation.
      bitmap = await loadImageFallback(file);
    }

    const scale = Math.min(1, MAX_PHOTO_DIMENSION / Math.max(bitmap.width, bitmap.height));
    const targetW = Math.round(bitmap.width * scale);
    const targetH = Math.round(bitmap.height * scale);

    const canvas = $('placement-canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0, targetW, targetH);

    imageSize = { width: targetW, height: targetH };
    showScreen('screen-placement');
    setupPlacement(canvas, ctx);
  }

  function loadImageFallback(file) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = reject;
      img.src = url;
    });
  }

  // ---- Placement (drag to sample, release to confirm) ----

  function setupPlacement(canvas, ctx) {
    const stage = $('placement-stage');
    const circle = $('placement-circle');
    const instruction = $('placement-instruction');
    const preview = $('placement-preview');

    // Reset per-attempt state — this screen is now entered twice in a
    // normal session (practice round, then the real daily round), not
    // just once, so anything the release sequence adds needs clearing.
    circle.classList.remove('charging', 'hidden', 'shrinking');
    circle.style.transform = '';
    preview.classList.remove('visible');
    canvas.classList.remove('fading');
    // Daily round: no secondary instructional text anywhere in the flow.
    instruction.classList.toggle('hidden', !isPracticeRound);
    circle.classList.add('hidden');

    let dragging = true;
    let lastNormalized = null;
    let lockedHex = '#000000';

    function localPoint(evt) {
      const rect = canvas.getBoundingClientRect();
      return { x: evt.clientX - rect.left, y: evt.clientY - rect.top };
    }

    function update(evt) {
      if (!dragging) return;
      instruction.classList.add('hidden');

      const viewSize = { width: canvas.clientWidth, height: canvas.clientHeight };
      const p = localPoint(evt);
      const n = AspectFill.normalizedImagePoint(p, viewSize, imageSize);
      lastNormalized = n;

      circle.classList.remove('hidden');
      circle.style.transform = `translate(${p.x - 42}px, ${p.y - 42}px)`;

      const rgb = averageColorFromCanvas(ctx, imageSize.width, imageSize.height, n);
      if (rgb) {
        lockedHex = ColorMath.hexFromRgb(rgb);
        $('circle-fill-el').style.backgroundColor = lockedHex;
      }
    }

    function release() {
      if (!dragging || !lastNormalized) return;
      dragging = false;
      normalizedPoint = lastNormalized;
      runReleaseSequence(canvas, lockedHex);
    }

    canvas.onpointerdown = (e) => {
      canvas.setPointerCapture(e.pointerId);
      update(e);
    };
    canvas.onpointermove = (e) => {
      if (e.buttons === 0 && e.pointerType === 'mouse') return;
      update(e);
    };
    canvas.onpointerup = (e) => {
      update(e);
      release();
    };
  }

  async function runReleaseSequence(canvas, lockedHex) {
    const circle = $('placement-circle');
    const preview = $('placement-preview');

    // Fill in the "Yours"/"Target" preview content now, while it's still
    // hidden/scaled-to-zero, so it's ready the instant it scales in.
    $('preview-yours-box').style.backgroundColor = lockedHex;
    $('preview-yours-hex').textContent = lockedHex;
    $('preview-target-box').style.backgroundColor = challenge.hex;
    $('preview-target-hex').textContent = challenge.hex;

    // 1. Charge: border crossfades from white to a spinning rainbow ring.
    circle.classList.add('charging');
    await sleep(3000); // total charge phase, including the crossfade itself

    // 2. Transition: photo fades out while the circle shrinks to zero and
    // the comparison preview grows in, timed to land together.
    canvas.classList.add('fading');
    circle.classList.add('shrinking');
    preview.classList.add('visible');

    await sleep(300);
    confirmPlacement();
  }

  function confirmPlacement() {
    const rgb = averageColorFromCanvas(
      $('placement-canvas').getContext('2d'),
      imageSize.width,
      imageSize.height,
      normalizedPoint
    );
    if (!rgb) return;

    sampledHex = ColorMath.hexFromRgb(rgb);
    const deltaE = ColorMath.deltaE(challenge.hex, sampledHex);
    score = ColorMath.scoreForDeltaE(deltaE);

    // A practice round is throwaway — it must never count as "today's"
    // result (that key is the actual date, which this round isn't using
    // for anything real) and never gets persisted at all.
    if (!isPracticeRound) {
      Persistence.saveResult({ date: challenge.date, targetHex: challenge.hex, sampledHex, score });
    }

    showScreen('screen-results');
    runResultsSequence();
  }

  // ---- Results ----

  async function runResultsSequence() {
    $('results-practice-badge').classList.toggle('hidden', !isPracticeRound);
    $('results-yours-box').style.backgroundColor = sampledHex;
    $('results-yours-hex').textContent = sampledHex;
    $('results-target-box').style.backgroundColor = challenge.hex;
    $('results-target-hex').textContent = challenge.hex;

    const scoreBlock = $('results-score-block');
    const descriptor = $('results-descriptor');
    scoreBlock.classList.remove('visible');
    descriptor.classList.remove('visible');
    $('results-score-number').textContent = '0';

    await sleep(3000); // swatches already visible, hold alone first

    scoreBlock.classList.add('visible');
    await countUpScore();

    await sleep(500);
    descriptor.textContent = descriptorWord(score);
    descriptor.style.backgroundColor = `${descriptorColor(score)}40`;
    descriptor.style.color = descriptorColor(score);
    descriptor.classList.add('visible');

    await sleep(1600);
    $('screen-results').classList.add('exiting');
    await sleep(300);
    $('screen-results').classList.remove('exiting');

    if (isPracticeRound) {
      // A short beat announcing the handoff, then straight into the
      // real daily challenge — no share card for a practice round,
      // there's nothing worth sharing yet.
      showScreen('screen-practiceTransition');
      await sleep(1800);
      await startDailyChallenge();
      return;
    }

    showScreen('screen-share');
    setupShareCard();
  }

  async function countUpScore() {
    if (score <= 0) return;
    const steps = Math.min(score, 20);
    const numberEl = $('results-score-number');
    for (let step = 1; step <= steps; step++) {
      const value = Math.round((step / steps) * score);
      numberEl.textContent = String(value);
      await sleep(500 / steps);
    }
    numberEl.textContent = String(score);
  }

  // ---- Share card ----

  function setupShareCard() {
    const canvas = $('share-canvas');
    drawShareCard(canvas);

    $('share-button').onclick = async () => {
      canvas.toBlob(async (blob) => {
        const file = new File([blob], 'hexact.png', { type: 'image/png' });
        const text = shareText();
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          try {
            await navigator.share({ files: [file], text });
            return;
          } catch (e) {
            // user cancelled or share failed — fall through to download
          }
        }
        downloadBlob(blob, 'hexact.png');
      }, 'image/png');
    };

    $('download-button').onclick = () => {
      canvas.toBlob((blob) => downloadBlob(blob, 'hexact.png'), 'image/png');
    };

    $('done-button').onclick = () => {
      showScreen('screen-alreadyPlayed');
    };
  }

  function shareText() {
    return `HEXact — ${score}/100 (${descriptorWord(score)})`;
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  function drawShareCard(canvas) {
    // Logical layout coordinates stay the same regardless of device —
    // the canvas's actual pixel buffer is rendered at RENDER_SCALE times
    // that, via ctx.scale(), so the exported/shared PNG stays crisp on
    // high-density phone screens instead of looking soft when the CSS
    // display width (via max-width) ends up larger than the raw bitmap.
    const W = 320;
    const H = 420;
    const RENDER_SCALE = 3;
    canvas.width = W * RENDER_SCALE;
    canvas.height = H * RENDER_SCALE;

    const ctx = canvas.getContext('2d');
    ctx.setTransform(RENDER_SCALE, 0, 0, RENDER_SCALE, 0, 0);

    const radius = 20;

    ctx.clearRect(0, 0, W, H);

    // Rounded-rect clip for the whole card.
    roundRectPath(ctx, 0, 0, W, H, radius);
    ctx.save();
    ctx.clip();

    ctx.fillStyle = cssBodyBackground();
    ctx.fillRect(0, 0, W, H);

    // Title — a slim header, most of the card goes to the photo. (A thin
    // horizontal accent bar used to sit here too, but its straight edge
    // and left-to-right gradient never quite lined up with the curved,
    // diagonally-gradiented border below where the two met near the top
    // corners — visible as a mismatched seam. The border alone is enough
    // of a rainbow accent on its own.)
    ctx.fillStyle = '#FF5F6D';
    ctx.font = 'bold 13px -apple-system, system-ui, sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillText(`HEXact - ${DailyColor.displayDateString(challenge.date)}`, 16, 12);

    // Photo area with offset-circle callout — the dominant element.
    const photoY = 30;
    const photoH = 290;
    drawPhotoCallout(ctx, 0, photoY, W, photoH);

    // Swatch rows — compact, pinned close under the photo.
    const rowY = photoY + photoH + 12;
    drawSwatchRow(ctx, 16, rowY, 'Target', challenge.hex);
    drawSwatchRow(ctx, W / 2 + 4, rowY, 'Yours', sampledHex);

    // Score + descriptor pill.
    const scoreY = rowY + 36;
    ctx.fillStyle = '#111';
    ctx.font = 'bold 24px -apple-system, system-ui, sans-serif';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(String(score), 16, scoreY + 22);
    const scoreWidth = ctx.measureText(String(score)).width;
    ctx.fillStyle = '#888';
    ctx.font = '13px -apple-system, system-ui, sans-serif';
    ctx.fillText('/100', 16 + scoreWidth + 4, scoreY + 22);

    const word = descriptorWord(score);
    const color = descriptorColor(score);
    ctx.font = 'bold 12px -apple-system, system-ui, sans-serif';
    const wordWidth = ctx.measureText(word).width;
    const pillW = wordWidth + 22;
    const pillX = W - 16 - pillW;
    const pillY = scoreY;
    roundRectPath(ctx, pillX, pillY, pillW, 24, 12);
    ctx.fillStyle = `${color}40`;
    ctx.fill();
    ctx.fillStyle = color;
    ctx.textBaseline = 'middle';
    ctx.fillText(word, pillX + 11, pillY + 12);

    ctx.restore(); // end card clip

    // Card border — inset by 1px from the outer clip, so its corner
    // radius is reduced by that same 1px to stay concentric with the
    // content's rounded corner rather than drawing a corner arc that's
    // merely shifted (same radius, smaller rect), which doesn't hug the
    // content edge evenly.
    roundRectPath(ctx, 1, 1, W - 2, H - 2, radius - 1);
    const borderGrad = ctx.createLinearGradient(0, 0, W, H);
    ['#FF5F6D', '#FFC371', '#6DE1A0', '#4FACFE', '#B06AB3'].forEach((c, i, arr) =>
      borderGrad.addColorStop(i / (arr.length - 1), c)
    );
    ctx.strokeStyle = borderGrad;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  function drawPhotoCallout(ctx, x, y, w, h) {
    const srcCanvas = $('placement-canvas');
    const imgSize = { width: srcCanvas.width, height: srcCanvas.height };
    const viewSize = { width: w, height: h };

    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();

    // Aspect-fill (cover) draw of the source canvas into this rect.
    const scale = Math.max(w / imgSize.width, h / imgSize.height);
    const drawW = imgSize.width * scale;
    const drawH = imgSize.height * scale;
    const drawX = x + (w - drawW) / 2;
    const drawY = y + (h - drawH) / 2;
    ctx.drawImage(srcCanvas, drawX, drawY, drawW, drawH);

    // Tap point + offset circle callout, same math/offsets as the live app.
    const tapPoint = AspectFill.viewPoint(normalizedPoint, imgSize, viewSize);
    const tapX = x + tapPoint.x;
    const tapY = y + tapPoint.y;

    const circleDiameter = 48;
    const offsetX = 54, offsetY = -58;
    const margin = circleDiameter / 2 + 10;
    let circleX = tapX + offsetX;
    let circleY = tapY + offsetY;
    circleX = Math.min(Math.max(circleX, x + margin), x + w - margin);
    circleY = Math.min(Math.max(circleY, y + margin), y + h - margin);

    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(circleX, circleY);
    ctx.lineTo(tapX, tapY);
    ctx.stroke();

    // Arrowhead at the tap point.
    const angle = Math.atan2(tapY - circleY, tapX - circleX);
    const len = 12, spread = 0.45;
    const p1 = { x: tapX - len * Math.cos(angle - spread), y: tapY - len * Math.sin(angle - spread) };
    const p2 = { x: tapX - len * Math.cos(angle + spread), y: tapY - len * Math.sin(angle + spread) };
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(tapX, tapY);
    ctx.lineTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.closePath();
    ctx.fill();

    // Small ring at the exact tap point.
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(tapX, tapY, 7, 0, Math.PI * 2);
    ctx.stroke();

    // The offset, lifted-off sampled-color circle.
    ctx.fillStyle = sampledHex;
    ctx.beginPath();
    ctx.arc(circleX, circleY, circleDiameter / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.restore();
  }

  function drawSwatchRow(ctx, x, y, label, hex) {
    ctx.fillStyle = hex;
    roundRectPath(ctx, x, y, 22, 22, 4);
    ctx.fill();

    ctx.fillStyle = '#888';
    ctx.font = '10px -apple-system, system-ui, sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillText(label, x + 30, y + 1);
    ctx.fillStyle = '#111';
    ctx.font = 'bold 12px -apple-system, system-ui, sans-serif';
    ctx.fillText(hex, x + 30, y + 12);
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function cssBodyBackground() {
    return getComputedStyle(document.body).getPropertyValue('--card-bg').trim() || '#ffffff';
  }

  function init() {
    wireCameraScreen();
    start();
  }

  return { init };
})();

window.addEventListener('DOMContentLoaded', () => App.init());
