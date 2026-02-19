/**
 * Life Support Sync — Client Game Logic
 *
 * Responsibilities:
 * 1. Lobby UI (create/join room)
 * 2. Socket.io real-time communication
 * 3. Webcam + TensorFlow.js MoveNet pose detection
 * 4. Gesture recognition → server corrections
 * 5. Game UI rendering (param bars, timer, stability)
 * 6. End screen
 */

'use strict';

// ─── Socket Connection ─────────────────────────────────────────────────────────
const socket = io();

// ─── Game State ────────────────────────────────────────────────────────────────
const state = {
  role: null,         // 'player1' or 'player2'
  roomCode: null,
  gameActive: false,
  params: {
    oxygen: 50, temperature: 50, pressure: 50,
    radiation: 30, food: 60
  },
  stabilityScore: 100,
  timeLeft: 180,
  detector: null,     // TF.js pose detector
  videoEl: null,      // our webcam video element
  canvasEl: null,     // overlay canvas for skeleton
  animFrame: null,    // requestAnimationFrame id
  lastGesture: null,
  gestureHoldCount: 0,  // frames a gesture must be held before firing
  lastCorrectionTime: 0 // throttle corrections
};

// ─── Parameter Config ──────────────────────────────────────────────────────────
const PARAMS = [
  { key: 'oxygen',      label: 'OXYGEN',      color: '#00d4ff', safeRange: [20, 90], unit: '%' },
  { key: 'temperature', label: 'TEMPERATURE', color: '#ff6b35', safeRange: [15, 85], unit: '°' },
  { key: 'pressure',    label: 'PRESSURE',    color: '#9b59b6', safeRange: [20, 80], unit: 'kPa'},
  { key: 'radiation',   label: 'RADIATION',   color: '#2ecc71', safeRange: [0,  70], unit: 'Sv' },
  { key: 'food',        label: 'FOOD SUPPLY', color: '#f39c12', safeRange: [15, 95], unit: '%' }
];

// ─── Gesture → Param Mappings ──────────────────────────────────────────────────
// Each gesture sends a correction to a param (delta direction auto-corrects toward safe)
const PLAYER1_GESTURES = {
  'BOTH ARMS RAISED':    { param: 'oxygen',   delta: +3, label: '↑ OXYGEN PRODUCTION' },
  'SQUAT DETECTED':      { param: 'food',     delta: +3, label: '↓ WATER/FOOD CYCLING' },
  'LEAN LEFT':           { param: 'food',     delta: -2, label: '← FOOD BALANCE' },
  'LEAN RIGHT':          { param: 'food',     delta: +2, label: '→ FOOD BALANCE' }
};
const PLAYER2_GESTURES = {
  'STEP FORWARD':        { param: 'pressure',   delta: +3, label: '▲ PRESSURE REGULATE' },
  'STEP BACK':           { param: 'pressure',   delta: -3, label: '▼ PRESSURE REGULATE' },
  'ARM CIRCLES':         { param: 'temperature',delta: -3, label: '⭕ THERMAL CONTROL' },
  'HANDS ABOVE HEAD':    { param: 'radiation',  delta: -4, label: '🛡 RADIATION SHIELD' }
};

// ─── UI Elements ───────────────────────────────────────────────────────────────
const ui = {
  // Screens
  lobby:    () => document.getElementById('lobby-screen'),
  game:     () => document.getElementById('game-screen'),
  end:      () => document.getElementById('end-screen'),

  // Lobby
  btnCreate:      document.getElementById('btn-create'),
  btnJoin:        document.getElementById('btn-join'),
  joinInput:      document.getElementById('join-code-input'),
  roomCodeDisp:   document.getElementById('room-code-display'),
  roomCodeText:   document.getElementById('room-code-text'),
  joinError:      document.getElementById('join-error'),

  // Game
  roleBadge:      document.getElementById('role-badge'),
  connStatus:     document.getElementById('conn-status'),
  timerDisplay:   document.getElementById('timer-display'),
  stabilityVal:   document.getElementById('stability-val'),
  paramBars:      document.getElementById('param-bars'),
  alertBanner:    document.getElementById('alert-banner'),
  loadingOverlay: document.getElementById('loading-overlay'),
  loadingText:    document.getElementById('loading-text'),
  p1Action:       document.getElementById('p1-action'),
  p2Action:       document.getElementById('p2-action'),

  // End
  endStatus:   document.getElementById('end-status'),
  endTitle:    document.getElementById('end-title'),
  endTime:     document.getElementById('end-time'),
  endScore:    document.getElementById('end-score'),
  endGrade:    document.getElementById('end-grade'),
  btnRestart:  document.getElementById('btn-restart'),
  btnLobby:    document.getElementById('btn-lobby'),
};

// ─── Screen Management ─────────────────────────────────────────────────────────
function showScreen(name) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  document.getElementById(`${name}-screen`).classList.add('active');
}

// ─── Lobby Logic ───────────────────────────────────────────────────────────────
ui.btnCreate.addEventListener('click', () => {
  socket.emit('createRoom');
});

ui.btnJoin.addEventListener('click', () => {
  const code = ui.joinInput.value.trim().toUpperCase();
  if (code.length < 3) {
    showJoinError('Please enter a valid room code.');
    return;
  }
  socket.emit('joinRoom', { roomCode: code });
});

ui.joinInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') ui.btnJoin.click();
});

function showJoinError(msg) {
  ui.joinError.textContent = msg;
  ui.joinError.classList.remove('hidden');
}

// ─── Socket Events ─────────────────────────────────────────────────────────────
socket.on('connect', () => {
  ui.connStatus.textContent = 'CONNECTED';
  ui.connStatus.classList.add('connected');
});

socket.on('disconnect', () => {
  ui.connStatus.textContent = 'DISCONNECTED';
  ui.connStatus.classList.remove('connected');
});

socket.on('roomCreated', ({ roomCode, role }) => {
  state.role = role;
  state.roomCode = roomCode;
  document.getElementById('room-code-text').textContent = roomCode;
  ui.roomCodeDisp.classList.remove('hidden');
});

socket.on('joinedRoom', ({ roomCode, role }) => {
  state.role = role;
  state.roomCode = roomCode;
  enterGameScreen();
});

socket.on('playerJoined', ({ playerCount }) => {
  if (playerCount === 2 && state.role === 'player1') {
    enterGameScreen();
  }
});

socket.on('joinError', ({ message }) => {
  showJoinError(message);
});

socket.on('gameStart', ({ duration, params }) => {
  state.timeLeft = duration;
  state.params = { ...params };
  state.gameActive = true;
  ui.loadingOverlay.classList.add('hidden');
  renderParamBars();
});

socket.on('stateUpdate', ({ params, stabilityScore, timeLeft }) => {
  // Update displayed values (smooth interpolation could be added)
  state.params = { ...params };
  state.stabilityScore = stabilityScore;
  state.timeLeft = timeLeft;
  updateParamBarsUI();
  updateTopBar();
  checkAlerts();
});

socket.on('gameOver', ({ survived, survivalTime, stabilityScore, grade }) => {
  state.gameActive = false;
  cancelAnimationFrame(state.animFrame);
  showEndScreen(survived, survivalTime, stabilityScore, grade);
});

socket.on('playerDisconnected', () => {
  if (state.gameActive) {
    state.gameActive = false;
    showEndScreen(false, state.timeLeft ? (180 - state.timeLeft) : 0, state.stabilityScore, 'D');
  }
});

// ─── Enter Game Screen ─────────────────────────────────────────────────────────
async function enterGameScreen() {
  showScreen('game');
  ui.roleBadge.textContent = state.role === 'player1' ? '🔬 BIO SYSTEMS' : '🛸 SPACE SYSTEMS';
  buildParamBars();

  // Assign video/canvas elements based on role
  if (state.role === 'player1') {
    state.videoEl  = document.getElementById('video-p1');
    state.canvasEl = document.getElementById('canvas-p1');
    document.getElementById('p1-no-feed').style.display = 'none';
  } else {
    state.videoEl  = document.getElementById('video-p2');
    state.canvasEl = document.getElementById('canvas-p2');
    document.getElementById('p2-no-feed').style.display = 'none';
  }

  await initCamera();
  await initPoseDetector();
  startDetectionLoop();
}

// ─── Camera Init ───────────────────────────────────────────────────────────────
async function initCamera() {
  ui.loadingText.textContent = 'REQUESTING CAMERA ACCESS...';
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
      audio: false
    });
    state.videoEl.srcObject = stream;
    // Wait for video to be ready
    await new Promise(resolve => {
      state.videoEl.onloadedmetadata = () => {
        state.videoEl.play();
        resolve();
      };
    });
  } catch (err) {
    console.warn('[Camera] Access denied or unavailable:', err.message);
    // Show no-feed overlay gracefully
    if (state.role === 'player1') {
      document.getElementById('p1-no-feed').style.display = 'flex';
    } else {
      document.getElementById('p2-no-feed').style.display = 'flex';
    }
  }
}

// ─── Pose Detector Init ────────────────────────────────────────────────────────
async function initPoseDetector() {
  ui.loadingText.textContent = 'LOADING POSE DETECTION MODEL...';
  try {
    // Use MoveNet Lightning – fast, runs in browser, no server needed
    const model = poseDetection.SupportedModels.MoveNet;
    const detectorConfig = {
      modelType: poseDetection.movenet.modelType.SINGLEPOSE_LIGHTNING,
      enableSmoothing: true
    };
    state.detector = await poseDetection.createDetector(model, detectorConfig);
    ui.loadingText.textContent = 'SYSTEMS ONLINE. AWAITING GAME START...';
  } catch (err) {
    console.error('[Pose] Failed to load detector:', err);
    ui.loadingText.textContent = 'POSE DETECTION UNAVAILABLE — USE KEYBOARD FALLBACK';
    setTimeout(() => ui.loadingOverlay.classList.add('hidden'), 2000);
    setupKeyboardFallback();
  }
}

// ─── Pose Detection Loop ───────────────────────────────────────────────────────
function startDetectionLoop() {
  async function loop() {
    if (state.gameActive && state.detector && state.videoEl.readyState >= 2) {
      try {
        const poses = await state.detector.estimatePoses(state.videoEl, {
          flipHorizontal: true  // video is mirrored, so flip back for detection
        });
        if (poses.length > 0) {
          const gesture = detectGesture(poses[0]);
          drawSkeleton(poses[0]);
          handleGesture(gesture);
        }
      } catch (e) {
        // Silently continue — don't crash the loop
      }
    }
    state.animFrame = requestAnimationFrame(loop);
  }
  loop();
}

// ─── Gesture Detection ─────────────────────────────────────────────────────────
/**
 * Keypoints from MoveNet (17 points):
 * 0: nose, 1: left_eye, 2: right_eye, 3: left_ear, 4: right_ear
 * 5: left_shoulder, 6: right_shoulder, 7: left_elbow, 8: right_elbow
 * 9: left_wrist, 10: right_wrist, 11: left_hip, 12: right_hip
 * 13: left_knee, 14: right_knee, 15: left_ankle, 16: right_ankle
 */
const KP = {
  NOSE: 0, L_SHOULDER: 5, R_SHOULDER: 6,
  L_ELBOW: 7, R_ELBOW: 8, L_WRIST: 9, R_WRIST: 10,
  L_HIP: 11, R_HIP: 12, L_KNEE: 13, R_KNEE: 14,
  L_ANKLE: 15, R_ANKLE: 16
};
const CONFIDENCE = 0.35; // minimum keypoint confidence

function kp(pose, idx) {
  const p = pose.keypoints[idx];
  if (!p || p.score < CONFIDENCE) return null;
  return p;
}

function detectGesture(pose) {
  const lWrist = kp(pose, KP.L_WRIST);
  const rWrist = kp(pose, KP.R_WRIST);
  const lShoulder = kp(pose, KP.L_SHOULDER);
  const rShoulder = kp(pose, KP.R_SHOULDER);
  const lHip = kp(pose, KP.L_HIP);
  const rHip = kp(pose, KP.R_HIP);
  const lKnee = kp(pose, KP.L_KNEE);
  const rKnee = kp(pose, KP.R_KNEE);
  const lElbow = kp(pose, KP.L_ELBOW);
  const rElbow = kp(pose, KP.R_ELBOW);
  const lAnkle = kp(pose, KP.L_ANKLE);
  const rAnkle = kp(pose, KP.R_ANKLE);
  const nose = kp(pose, KP.NOSE);

  if (state.role === 'player1') {
    // ── BOTH ARMS RAISED: both wrists above both shoulders ──
    if (lWrist && rWrist && lShoulder && rShoulder) {
      const lRaised = lWrist.y < lShoulder.y - 30;
      const rRaised = rWrist.y < rShoulder.y - 30;
      if (lRaised && rRaised) return 'BOTH ARMS RAISED';
    }

    // ── SQUAT: knees significantly below hips ──
    if (lKnee && rKnee && lHip && rHip) {
      const avgHipY = (lHip.y + rHip.y) / 2;
      const avgKneeY = (lKnee.y + rKnee.y) / 2;
      const hipKneeDist = avgKneeY - avgHipY;
      // In a squat, knee-to-hip vertical distance is smaller (knees bend up)
      if (hipKneeDist < 70) return 'SQUAT DETECTED';
    }

    // ── LEAN LEFT/RIGHT: shoulder tilt ──
    if (lShoulder && rShoulder) {
      const tilt = lShoulder.y - rShoulder.y; // positive = left shoulder higher (leaning right)
      if (tilt > 35) return 'LEAN RIGHT';
      if (tilt < -35) return 'LEAN LEFT';
    }

  } else {
    // ── HANDS ABOVE HEAD: both wrists above nose ──
    if (lWrist && rWrist && nose) {
      if (lWrist.y < nose.y && rWrist.y < nose.y) return 'HANDS ABOVE HEAD';
    }

    // ── ARM CIRCLES: elbows raised above shoulders, wrists ~shoulder level ──
    if (lElbow && rElbow && lShoulder && rShoulder && lWrist && rWrist) {
      const lElbowRaised = lElbow.y < lShoulder.y - 20;
      const rElbowRaised = rElbow.y < rShoulder.y - 20;
      const lWristMid = Math.abs(lWrist.y - lShoulder.y) < 40;
      const rWristMid = Math.abs(rWrist.y - rShoulder.y) < 40;
      if (lElbowRaised && rElbowRaised && lWristMid && rWristMid) return 'ARM CIRCLES';
    }

    // ── STEP FORWARD/BACK: detect by ankle Y position relative to normal ──
    // Use body lean as proxy (nose vs hip center horizontal offset)
    if (nose && lHip && rHip) {
      const hipCenterX = (lHip.x + rHip.x) / 2;
      const lean = nose.x - hipCenterX; // positive = leaning right (mirror = forward for user)
      if (lean > 50) return 'STEP BACK';
      if (lean < -50) return 'STEP FORWARD';
    }
  }

  return null;
}

// ─── Gesture → Server Correction ──────────────────────────────────────────────
// Require gesture to be held for N frames to reduce false positives
const GESTURE_HOLD_FRAMES = 4;
const CORRECTION_THROTTLE_MS = 500; // min ms between corrections

function handleGesture(gesture) {
  const gestureMap = state.role === 'player1' ? PLAYER1_GESTURES : PLAYER2_GESTURES;
  const actionEl = state.role === 'player1' ? ui.p1Action : ui.p2Action;

  if (gesture && gestureMap[gesture]) {
    if (state.lastGesture === gesture) {
      state.gestureHoldCount++;
    } else {
      state.lastGesture = gesture;
      state.gestureHoldCount = 0;
    }

    const info = gestureMap[gesture];
    actionEl.textContent = info.label;
    actionEl.classList.add('active');

    // Fire correction only after gesture is held long enough + throttle
    if (
      state.gestureHoldCount >= GESTURE_HOLD_FRAMES &&
      state.gameActive &&
      Date.now() - state.lastCorrectionTime > CORRECTION_THROTTLE_MS
    ) {
      socket.emit('poseCorrection', { param: info.param, delta: info.delta });
      state.lastCorrectionTime = Date.now();
    }
  } else {
    state.lastGesture = null;
    state.gestureHoldCount = 0;
    actionEl.textContent = '—';
    actionEl.classList.remove('active');
  }
}

// ─── Skeleton Drawing ──────────────────────────────────────────────────────────
const SKELETON_CONNECTIONS = [
  [5, 6], [5, 7], [7, 9], [6, 8], [8, 10],
  [5, 11], [6, 12], [11, 12], [11, 13], [13, 15],
  [12, 14], [14, 16]
];

function drawSkeleton(pose) {
  if (!state.canvasEl || !state.videoEl) return;

  const canvas = state.canvasEl;
  const video  = state.videoEl;
  const ctx    = canvas.getContext('2d');

  // Match canvas size to video display size
  canvas.width  = video.videoWidth  || video.offsetWidth;
  canvas.height = video.videoHeight || video.offsetHeight;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const keypoints = pose.keypoints;

  // Draw connections
  ctx.strokeStyle = 'rgba(0, 212, 255, 0.6)';
  ctx.lineWidth = 2;
  SKELETON_CONNECTIONS.forEach(([a, b]) => {
    const kpA = keypoints[a];
    const kpB = keypoints[b];
    if (kpA.score > CONFIDENCE && kpB.score > CONFIDENCE) {
      ctx.beginPath();
      ctx.moveTo(kpA.x, kpA.y);
      ctx.lineTo(kpB.x, kpB.y);
      ctx.stroke();
    }
  });

  // Draw keypoints
  keypoints.forEach(kpt => {
    if (kpt.score > CONFIDENCE) {
      ctx.beginPath();
      ctx.arc(kpt.x, kpt.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#00ffaa';
      ctx.fill();
    }
  });
}

// ─── Param Bar Rendering ───────────────────────────────────────────────────────
function buildParamBars() {
  ui.paramBars.innerHTML = '';
  PARAMS.forEach(p => {
    const block = document.createElement('div');
    block.className = 'param-bar-block';
    block.id = `param-block-${p.key}`;
    block.innerHTML = `
      <div class="param-bar-header">
        <span class="param-name" style="color:${p.color}">${p.label}</span>
        <span class="param-value" id="val-${p.key}" style="color:${p.color}">50${p.unit}</span>
      </div>
      <div class="param-bar-track">
        <div class="safe-low"  style="left:${p.safeRange[0]}%"></div>
        <div class="safe-high" style="left:${p.safeRange[1]}%"></div>
        <div class="param-bar-fill" id="fill-${p.key}"
             style="width:50%;background:${p.color}"></div>
      </div>
      <div class="param-status" id="status-${p.key}">OK</div>
    `;
    ui.paramBars.appendChild(block);
  });
}

function renderParamBars() {
  buildParamBars();
  updateParamBarsUI();
}

function updateParamBarsUI() {
  PARAMS.forEach(p => {
    const val = Math.round(state.params[p.key]);
    const fill = document.getElementById(`fill-${p.key}`);
    const valEl = document.getElementById(`val-${p.key}`);
    const statusEl = document.getElementById(`status-${p.key}`);
    if (!fill) return;

    fill.style.width = `${val}%`;

    // Color by danger level
    const [lo, hi] = p.safeRange;
    let status, color;
    if (val <= 0 || val >= 100) {
      status = 'CRITICAL'; color = '#ff3355'; statusEl.className = 'param-status crit';
    } else if (val < lo || val > hi) {
      status = 'WARNING'; color = '#ffd700'; statusEl.className = 'param-status warn';
    } else {
      status = 'NOMINAL'; color = p.color; statusEl.className = 'param-status ok';
    }

    fill.style.background = color;
    valEl.style.color = color;
    valEl.textContent = `${val}${p.unit}`;
    statusEl.textContent = status;
  });
}

// ─── Top Bar Update ────────────────────────────────────────────────────────────
function updateTopBar() {
  // Timer
  const m = Math.floor(state.timeLeft / 60);
  const s = String(state.timeLeft % 60).padStart(2, '0');
  ui.timerDisplay.textContent = `${m}:${s}`;
  if (state.timeLeft <= 30) {
    ui.timerDisplay.classList.add('urgent');
  } else {
    ui.timerDisplay.classList.remove('urgent');
  }

  // Stability
  ui.stabilityVal.textContent = Math.round(state.stabilityScore);
}

// ─── Alert Check ───────────────────────────────────────────────────────────────
function checkAlerts() {
  const anyWarning = PARAMS.some(p => {
    const val = state.params[p.key];
    const [lo, hi] = p.safeRange;
    return val < lo * 0.6 || val > lo + (hi - lo) * 1.2;
  });
  const anyCritical = Object.values(state.params).some(v => v <= 5 || v >= 95);

  if (anyCritical) {
    ui.alertBanner.classList.remove('hidden');
  } else {
    ui.alertBanner.classList.add('hidden');
  }
}

// ─── End Screen ────────────────────────────────────────────────────────────────
function showEndScreen(survived, survivalTime, stabilityScore, grade) {
  showScreen('end');

  const m = Math.floor(survivalTime / 60);
  const s = String(Math.round(survivalTime % 60)).padStart(2, '0');

  ui.endStatus.textContent = survived ? 'MISSION COMPLETE' : 'COLONY LOST';
  ui.endTitle.textContent = survived ? 'COLONY SURVIVED' : 'SYSTEMS FAILED';
  ui.endTitle.className = `end-title ${survived ? 'survived' : 'failed'}`;
  ui.endTime.textContent = `${m}:${s}`;
  ui.endScore.textContent = `${Math.round(stabilityScore)}%`;
  ui.endGrade.textContent = grade;
}

ui.btnRestart.addEventListener('click', () => {
  socket.emit('restartGame');
  showScreen('game');
  ui.loadingOverlay.classList.remove('hidden');
  ui.loadingText.textContent = 'RESTARTING MISSION...';
});

ui.btnLobby.addEventListener('click', () => {
  location.reload(); // simplest way to reset all state
});

// ─── Keyboard Fallback (when camera unavailable) ───────────────────────────────
function setupKeyboardFallback() {
  const keyMap = state.role === 'player1'
    ? {
        'q': { param: 'oxygen',  delta: +4, label: 'Q: OXYGEN ↑' },
        'a': { param: 'oxygen',  delta: -4, label: 'A: OXYGEN ↓' },
        'w': { param: 'food',    delta: +4, label: 'W: FOOD ↑' },
        's': { param: 'food',    delta: -4, label: 'S: FOOD ↓' }
      }
    : {
        'q': { param: 'pressure',    delta: +4, label: 'Q: PRESSURE ↑' },
        'a': { param: 'pressure',    delta: -4, label: 'A: PRESSURE ↓' },
        'w': { param: 'temperature', delta: +4, label: 'W: TEMP ↑' },
        's': { param: 'temperature', delta: -4, label: 'S: TEMP ↓' },
        'e': { param: 'radiation',   delta: -4, label: 'E: SHIELD ↑' }
      };

  document.addEventListener('keydown', (e) => {
    if (!state.gameActive) return;
    const key = e.key.toLowerCase();
    if (keyMap[key]) {
      const { param, delta, label } = keyMap[key];
      socket.emit('poseCorrection', { param, delta });
      const actionEl = state.role === 'player1' ? ui.p1Action : ui.p2Action;
      actionEl.textContent = label;
      actionEl.classList.add('active');
      setTimeout(() => actionEl.classList.remove('active'), 300);
    }
  });

  console.log('[Fallback] Keyboard controls active:', Object.keys(keyMap));
}
