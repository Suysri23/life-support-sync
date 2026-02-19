# 🚀 Life Support Sync

**Two-player, real-time, webcam-controlled Mars colony survival game.**

Players use body movements (detected via webcam + TensorFlow.js MoveNet) to cooperate and keep a failing life-support system stable. One player controls Bio Systems, the other controls Space Systems.

---

## 📁 Folder Structure

```
life-support-sync/
├── server.js              ← Node.js + Socket.io game server
├── package.json
├── README.md
└── public/
    ├── index.html         ← Full game UI
    ├── style.css          ← All styles
    └── js/
        └── game.js        ← Client logic (pose detection, sockets, UI)
```

---

## 🔧 Requirements

- **Node.js** v16+ ([nodejs.org](https://nodejs.org))
- A modern browser (Chrome recommended)
- Two webcams (one per player — can be on different computers)

---

## 📦 Install Dependencies

```bash
cd life-support-sync
npm install
```

---

## ▶️ Run Locally

```bash
npm start
```

Then open **two browser tabs** (or two computers on same network):

```
http://localhost:3000
```

**Player 1:** Click "INITIALIZE MISSION" → share the 5-letter code  
**Player 2:** Enter the code → click "JOIN MISSION"

The game starts automatically when both players are in the room.

---

## 🎮 Controls

### 🔬 Player 1 — BIO SYSTEMS
| Movement | Effect |
|---|---|
| Raise both arms above shoulders | ↑ Oxygen Production |
| Squat (bend knees) | ↑ Food/Water Cycling |
| Lean left | ← Food Balance |
| Lean right | → Food Balance |

### 🛸 Player 2 — SPACE SYSTEMS
| Movement | Effect |
|---|---|
| Lean body forward | ▲ Regulate Pressure |
| Lean body backward | ▼ Regulate Pressure |
| Raise elbows to side (T-pose variant) | ⭕ Thermal Control |
| Both hands above head | 🛡 Radiation Shield |

### ⌨️ Keyboard Fallback (if camera unavailable)
If the camera is denied or unavailable, keyboard controls activate:

**Player 1:** `Q/A` = Oxygen up/down, `W/S` = Food up/down  
**Player 2:** `Q/A` = Pressure up/down, `W/S` = Temperature up/down, `E` = Radiation shield

---

## 🌐 Deploy for Free

### Option 1: Railway (Easiest)
1. Push code to GitHub
2. Go to [railway.app](https://railway.app) → New Project → Deploy from GitHub
3. Set start command: `npm start`
4. Done — Railway gives you a public URL

### Option 2: Render
1. Push to GitHub
2. Go to [render.com](https://render.com) → New Web Service
3. Build command: `npm install`
4. Start command: `node server.js`
5. Free tier is sufficient

### Option 3: Glitch
1. Go to [glitch.com](https://glitch.com) → New Project → Import from GitHub
2. Works instantly, no setup needed

### ⚠️ Multiplayer Across Devices
When deployed, players on different computers use the public URL.  
For local LAN play, use your machine's local IP (e.g., `http://192.168.1.x:3000`).

---

## 🛠 Development Mode (Auto-restart)

```bash
npm run dev
```

Requires nodemon (installed as devDependency).

---

## 🧠 Technical Notes

- **Pose Detection:** TensorFlow.js MoveNet Lightning — runs entirely in browser, no server call
- **Gesture Hold Requirement:** Gestures must be held for 4 frames to prevent false positives
- **Correction Throttle:** Max one server correction every 500ms per player
- **Game Duration:** 3 minutes (180 seconds)
- **Drift:** Parameters destabilize randomly every 3 seconds
- **Two-player sync:** Server is authoritative for all parameter values

---

## 🔒 Privacy

All camera processing happens **locally in your browser**. No video is ever sent to the server or stored anywhere.
