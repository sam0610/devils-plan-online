// 魔鬼的計謀 — 線上對戰伺服器（Express + Socket.IO）
// 房間資料放喺記憶體：部署時用單一 instance。
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const GAMES = {
  equation: require('./games/equation'),
  colorlink: require('./games/colorlink'),
};

const app = express();
app.use(express.static(path.join(__dirname, 'public')));
app.use('/shared', express.static(path.join(__dirname, 'shared')));
app.get('/healthz', (req, res) => res.send('ok'));

const server = http.createServer(app);
const io = new Server(server);

const rooms = new Map();
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_IDLE_MS = 15 * 60 * 1000;

function newCode() {
  let code;
  do {
    code = Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
  } while (rooms.has(code));
  return code;
}
const cleanName = n => String(n || '').trim().slice(0, 16) || '玩家';
const cleanId = id => (typeof id === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(id) ? id : null);
const reply = (ack, data) => { if (typeof ack === 'function') ack(data); };

function roomView(room, seat) {
  const game = GAMES[room.game];
  return {
    code: room.code,
    game: room.game,
    gameName: game.name,
    you: seat,
    players: room.players.map(p => ({ name: p.name, connected: !!p.socketId })),
    score: room.score,
    round: room.round,
    rematch: room.rematch,
    serverNow: Date.now(),
    state: room.state ? game.view(room.state, seat) : null,
  };
}

function broadcast(room) {
  room.players.forEach((p, seat) => {
    if (p.socketId) io.to(p.socketId).emit('room:state', roomView(room, seat));
  });
}

function schedule(room) {
  clearTimeout(room.timer);
  room.timer = null;
  const st = room.state;
  if (!st || !st.deadline) return;
  room.timer = setTimeout(() => {
    if (!rooms.has(room.code) || room.state !== st) return;
    GAMES[room.game].onTimeout(st, Date.now());
    afterChange(room);
  }, Math.max(0, st.deadline - Date.now()) + 50);
}

function afterChange(room) {
  const game = GAMES[room.game];
  if (room.state && game.isOver(room.state) && !room.state._scored) {
    room.state._scored = true;
    const w = game.winner(room.state);
    if (w === 0 || w === 1) room.score[w]++;
  }
  room.lastActive = Date.now();
  schedule(room);
  broadcast(room);
}

function startRound(room) {
  room.round++;
  room.rematch = [false, false];
  room.state = GAMES[room.game].create(room.round % 2 === 1 ? 0 : 1); // 每局輪流先手
  afterChange(room);
}

function attach(socket, room, seat) {
  const p = room.players[seat];
  if (p.socketId && p.socketId !== socket.id) {
    const old = io.sockets.sockets.get(p.socketId);
    if (old) { old.emit('room:kicked', '你喺另一個分頁開咗呢個房間'); old.data.code = null; }
  }
  p.socketId = socket.id;
  socket.data.code = room.code;
  socket.data.seat = seat;
  socket.join(room.code);
}

io.on('connection', socket => {
  socket.on('room:create', (msg, ack) => {
    const game = msg && msg.game;
    const playerId = cleanId(msg && msg.playerId);
    if (!GAMES[game]) return reply(ack, { error: '未知遊戲' });
    if (!playerId) return reply(ack, { error: '玩家識別碼唔啱，請重新載入頁面' });
    const room = {
      code: newCode(), game,
      players: [{ id: playerId, name: cleanName(msg.name), socketId: null }],
      state: null, score: [0, 0], round: 0, rematch: [false, false],
      timer: null, lastActive: Date.now(),
    };
    rooms.set(room.code, room);
    attach(socket, room, 0);
    reply(ack, { ok: true, code: room.code });
    broadcast(room);
  });

  socket.on('room:join', (msg, ack) => {
    const code = String(msg && msg.code || '').toUpperCase().trim();
    const playerId = cleanId(msg && msg.playerId);
    const room = rooms.get(code);
    if (!room) return reply(ack, { error: '搵唔到呢個房間' });
    if (!playerId) return reply(ack, { error: '玩家識別碼唔啱，請重新載入頁面' });
    let seat = room.players.findIndex(p => p.id === playerId);
    if (seat === -1) {
      if (room.players.length >= 2) return reply(ack, { error: '房間已經滿人' });
      room.players.push({ id: playerId, name: cleanName(msg.name), socketId: null });
      seat = room.players.length - 1;
    }
    attach(socket, room, seat);
    reply(ack, { ok: true, code: room.code });
    if (room.players.length === 2 && !room.state) startRound(room);
    else afterChange(room);
  });

  socket.on('game:action', (msg, ack) => {
    const room = rooms.get(socket.data.code);
    if (!room || !room.state) return reply(ack, { error: '遊戲未開始' });
    const seat = socket.data.seat;
    const result = GAMES[room.game].handle(room.state, seat, msg && msg.type, msg && msg.payload, Date.now());
    if (result.error) return reply(ack, { error: result.error });
    reply(ack, { ok: true });
    afterChange(room);
  });

  socket.on('room:rematch', (msg, ack) => {
    const room = rooms.get(socket.data.code);
    if (!room || !room.state || !GAMES[room.game].isOver(room.state)) return reply(ack, { error: '而家唔可以再嚟一局' });
    room.rematch[socket.data.seat] = true;
    reply(ack, { ok: true });
    if (room.rematch[0] && room.rematch[1]) startRound(room);
    else broadcast(room);
  });

  socket.on('room:leave', () => {
    const room = rooms.get(socket.data.code);
    if (room) {
      const p = room.players[socket.data.seat];
      if (p && p.socketId === socket.id) p.socketId = null;
      socket.leave(room.code);
      broadcast(room);
    }
    socket.data.code = null;
  });

  socket.on('disconnect', () => {
    const room = rooms.get(socket.data.code);
    if (!room) return;
    const p = room.players[socket.data.seat];
    if (p && p.socketId === socket.id) p.socketId = null;
    room.lastActive = Date.now();
    broadcast(room);
  });
});

// 清走冇人用嘅房間
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    const anyone = room.players.some(p => p.socketId);
    if (!anyone && now - room.lastActive > ROOM_IDLE_MS) {
      clearTimeout(room.timer);
      rooms.delete(code);
    }
  }
}, 60 * 1000).unref();

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Devil's Plan online listening on :${PORT}`));
