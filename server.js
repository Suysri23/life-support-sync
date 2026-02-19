/**
 * Life Support Sync - Game Server
 * Manages rooms, game state, and real-time sync between two players
 */

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

// Serve static files from /public
app.use(express.static(path.join(__dirname, 'public')));

// ─── Game Constants ────────────────────────────────────────────────────────────
const TICK_RATE = 20;          // ms between server ticks (50 fps)
const DRIFT_INTERVAL = 3000;   // ms between random drift events
const GAME_DURATION = 180;     // seconds

// Parameter drift rates per second (random variation applied each drift interval)
const DRIFT_CONFIG = {
  oxygen:      { min: -3, max: 1 },
  temperature: { min: -1, max: 3 },
  pressure:    { min: -2, max: 2 },
  radiation:   { min: 0,  max: 3 },
  food:        { min: -2, max: 0.5 }
};

// Safe range for each parameter (0–100 scale)
const SAFE_RANGE = {
  oxygen:      { low: 20, high: 90 },
  temperature: { low: 15, high: 85 },
  pressure:    { low: 20, high: 80 },
  radiation:   { low: 0,  high: 70 },
  food:        { low: 15, high: 95 }
};

// ─── Room Storage ──────────────────────────────────────────────────────────────
const rooms = {}; // roomCode -> RoomState

function createRoomState() {
  return {
    players: {},          // socketId -> { role, socketId }
    playerCount: 0,
    gameActive: false,
    gameStartTime: null,
    params: {
      oxygen:      50,
      temperature: 50,
      pressure:    50,
      radiation:   30,
      food:        60
    },
    stabilityScore: 100,
    tickInterval: null,
    driftInterval: null
  };
}

function generateRoomCode() {
  return Math.random().toString(36).substring(2, 7).toUpperCase();
}

// ─── Game Logic ────────────────────────────────────────────────────────────────

function startGame(roomCode) {
  const room = rooms[roomCode];
  if (!room || room.gameActive) return;

  room.gameActive = true;
  room.gameStartTime = Date.now();
  room.params = { oxygen: 50, temperature: 50, pressure: 50, radiation: 30, food: 60 };
  room.stabilityScore = 100;

  // Broadcast game start
  io.to(roomCode).emit('gameStart', {
    duration: GAME_DURATION,
    params: room.params
  });

  // Random drift interval: params naturally destabilize
  room.driftInterval = setInterval(() => {
    if (!room.gameActive) return;
    for (const [key, cfg] of Object.entries(DRIFT_CONFIG)) {
      const delta = cfg.min + Math.random() * (cfg.max - cfg.min);
      room.params[key] = Math.max(0, Math.min(100, room.params[key] + delta));
    }
  }, DRIFT_INTERVAL);

  // Game tick: broadcast state + check win/loss
  room.tickInterval = setInterval(() => {
    if (!room.gameActive) return;

    const elapsed = (Date.now() - room.gameStartTime) / 1000;
    const timeLeft = Math.max(0, GAME_DURATION - elapsed);

    // Stability penalty for parameters out of safe range
    let outOfRange = 0;
    for (const [key, range] of Object.entries(SAFE_RANGE)) {
      const val = room.params[key];
      if (val < range.low || val > range.high) {
        outOfRange++;
        room.params[key] = Math.max(0, Math.min(100, room.params[key]));
      }
    }
    // Degrade stability score over time when parameters are critical
    if (outOfRange > 0) {
      room.stabilityScore = Math.max(0, room.stabilityScore - outOfRange * 0.1);
    }

    // Broadcast updated state to all players in room
    io.to(roomCode).emit('stateUpdate', {
      params: room.params,
      stabilityScore: room.stabilityScore,
      timeLeft: Math.round(timeLeft)
    });

    // Loss condition: any param at 0 or 100
    const failed = Object.entries(room.params).some(
      ([k, v]) => v <= 0 || v >= 100
    );

    if (failed || room.stabilityScore <= 0) {
      endGame(roomCode, false, elapsed);
      return;
    }

    // Win condition: survive full duration
    if (timeLeft <= 0) {
      endGame(roomCode, true, GAME_DURATION);
    }
  }, TICK_RATE);
}

function endGame(roomCode, survived, elapsed) {
  const room = rooms[roomCode];
  if (!room) return;

  room.gameActive = false;
  clearInterval(room.tickInterval);
  clearInterval(room.driftInterval);

  // Grade based on stability score and survival time
  const timeRatio = elapsed / GAME_DURATION;
  const grade = survived
    ? (room.stabilityScore > 80 ? 'S' : room.stabilityScore > 60 ? 'A' : 'B')
    : (timeRatio > 0.5 ? 'C' : 'D');

  io.to(roomCode).emit('gameOver', {
    survived,
    survivalTime: Math.round(elapsed),
    stabilityScore: Math.round(room.stabilityScore),
    grade
  });
}

// Apply movement correction from a player (server-side validation)
function applyCorrection(roomCode, param, delta) {
  const room = rooms[roomCode];
  if (!room || !room.gameActive) return;
  // Clamp correction magnitude to prevent cheating
  const clamped = Math.max(-5, Math.min(5, delta));
  room.params[param] = Math.max(0, Math.min(100, room.params[param] + clamped));
}

// ─── Socket.io Events ──────────────────────────────────────────────────────────

io.on('connection', (socket) => {
  console.log(`[+] Connected: ${socket.id}`);

  // Player creates a new room
  socket.on('createRoom', () => {
    const code = generateRoomCode();
    rooms[code] = createRoomState();
    const room = rooms[code];

    socket.join(code);
    room.players[socket.id] = { role: 'player1', socketId: socket.id };
    room.playerCount = 1;
    socket.data.roomCode = code;

    socket.emit('roomCreated', { roomCode: code, role: 'player1' });
    console.log(`[Room] ${code} created by ${socket.id}`);
  });

  // Player joins existing room
  socket.on('joinRoom', ({ roomCode }) => {
    const code = roomCode.toUpperCase();
    const room = rooms[code];

    if (!room) {
      return socket.emit('joinError', { message: 'Room not found.' });
    }
    if (room.playerCount >= 2) {
      return socket.emit('joinError', { message: 'Room is full.' });
    }

    socket.join(code);
    room.players[socket.id] = { role: 'player2', socketId: socket.id };
    room.playerCount = 2;
    socket.data.roomCode = code;

    socket.emit('joinedRoom', { roomCode: code, role: 'player2' });
    io.to(code).emit('playerJoined', { playerCount: 2 });

    console.log(`[Room] ${socket.id} joined ${code}`);

    // Auto-start when two players are present
    startGame(code);
  });

  // Player sends detected pose correction
  socket.on('poseCorrection', ({ param, delta }) => {
    const roomCode = socket.data.roomCode;
    if (!roomCode) return;
    applyCorrection(roomCode, param, delta);
  });

  // Player requests game restart
  socket.on('restartGame', () => {
    const roomCode = socket.data.roomCode;
    const room = rooms[roomCode];
    if (!room) return;
    // Only restart if game not currently active
    if (!room.gameActive) {
      startGame(roomCode);
    }
  });

  // Relay player ready status
  socket.on('playerReady', () => {
    const roomCode = socket.data.roomCode;
    if (roomCode) {
      socket.to(roomCode).emit('opponentReady');
    }
  });

  socket.on('disconnect', () => {
    const roomCode = socket.data.roomCode;
    if (roomCode && rooms[roomCode]) {
      const room = rooms[roomCode];
      delete room.players[socket.id];
      room.playerCount = Math.max(0, room.playerCount - 1);

      if (room.gameActive) {
        endGame(roomCode, false, (Date.now() - room.gameStartTime) / 1000);
      }

      io.to(roomCode).emit('playerDisconnected');

      // Clean up empty rooms
      if (room.playerCount === 0) {
        clearInterval(room.tickInterval);
        clearInterval(room.driftInterval);
        delete rooms[roomCode];
        console.log(`[Room] ${roomCode} deleted (empty)`);
      }
    }
    console.log(`[-] Disconnected: ${socket.id}`);
  });
});

// ─── Start Server ──────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`\n🚀 Life Support Sync running at http://localhost:${PORT}\n`);
});
