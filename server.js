// 魔鬼的計謀 — 線上對戰伺服器（Express + Socket.IO）
// 房間資料放喺記憶體：部署時用單一 instance。
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const GAMES = {
  equation: require('./games/equation'),
  colorlink: require('./games/colorlink'),
  wallgo: require('./games/wallgo'),
};
const BOTS = {
  equation: require('./games/equation-bot'),
  colorlink: require('./games/colorlink-bot'),
  wallgo: require('./games/wallgo-bot'),
};
const BOT_LEVELS = { easy: '簡單', hard: '困難' };
const BOT_DELAY = process.env.BOT_DELAY ? Number(process.env.BOT_DELAY) : -1; // 測試用：電腦出手前嘅停頓（毫秒）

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
    players: room.players.map(p => ({ name: p.name, connected: !!(p.bot || p.socketId), bot: !!p.bot })),
    vsBot: room.bots.length > 0,
    options: room.options,
    size: room.size,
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
    if (Number.isInteger(w) && w >= 0 && w < room.size) room.score[w]++;
    for (const b of room.bots) room.rematch[b.seat] = true; // 電腦永遠願意再嚟
  }
  room.lastActive = Date.now();
  schedule(room);
  scheduleBot(room);
  broadcast(room);
}

// 電腦玩家：輪到佢就等一陣（似人諗緊嘢）再出手
function scheduleBot(room) {
  clearTimeout(room.botTimer);
  room.botTimer = null;
  if (!room.bots.length || !room.state) return;
  const game = GAMES[room.game], bot = BOTS[room.game];
  const st = room.state;
  if (game.isOver(st)) return;
  const who = room.bots.find(b => bot.needsAction(st, b.seat));
  if (!who) return;
  const seat = who.seat;
  room.botTimer = setTimeout(() => {
    room.botTimer = null;
    if (!rooms.has(room.code) || room.state !== st || !bot.needsAction(st, seat)) return;
    let result;
    try {
      room.botMem[seat] = room.botMem[seat] || {};
      const a = bot.act(st, seat, who.difficulty, room.botMem[seat]);
      result = game.handle(st, seat, a.type, a.payload, Date.now());
      if (result.error) console.error('[bot]', room.game, a.type, result.error);
    } catch (e) {
      console.error('[bot] crashed', e);
      result = { error: e.message };
    }
    if (result.error && bot.fallback) {
      const f = bot.fallback(st, seat);
      if (f) game.handle(st, seat, f.type, f.payload, Date.now());
    }
    afterChange(room);
  }, BOT_DELAY >= 0 ? BOT_DELAY : 900 + Math.random() * 1300);
}

function startRound(room) {
  room.round++;
  room.rematch = new Array(room.size).fill(false);
  room.botMem = {};
  room.state = GAMES[room.game].create((room.round - 1) % room.size, room.size, room.options); // 每局輪流先手
  afterChange(room);
}

function detach(socket) {
  const prev = rooms.get(socket.data.code);
  if (prev) {
    const pp = prev.players[socket.data.seat];
    if (pp && pp.socketId === socket.id) pp.socketId = null;
    socket.leave(prev.code);
    broadcast(prev);
  }
  socket.data.code = null;
}

function attach(socket, room, seat) {
  if (socket.data.code && socket.data.code !== room.code) detach(socket); // 由舊房轉去新房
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
    const G = GAMES[game];
    const size = Math.min(G.maxPlayers || 2, Math.max(G.minPlayers || 2, Number(msg.players) || 2));
    const room = {
      code: newCode(), game, size,
      players: [{ id: playerId, name: cleanName(msg.name), socketId: null }],
      state: null, score: new Array(size).fill(0), round: 0, rematch: new Array(size).fill(false),
      timer: null, lastActive: Date.now(), bots: [], botMem: {}, botTimer: null,
      options: { timeLimit: [0, 60].includes(Number(msg.timeLimit)) ? Number(msg.timeLimit) : 0 },
    };
    rooms.set(room.code, room);
    attach(socket, room, 0);
    reply(ack, { ok: true, code: room.code });
    const level = msg.opponent;
    if (BOT_LEVELS[level]) {
      // 其餘座位全部由電腦補上
      for (let seat = 1; seat < size; seat++) {
        room.bots.push({ seat, difficulty: level });
        const label = size > 2 ? `電腦${seat}（${BOT_LEVELS[level]}）` : `電腦（${BOT_LEVELS[level]}）`;
        room.players.push({ id: 'bot' + seat, name: label, socketId: null, bot: true });
      }
      startRound(room);
    } else {
      broadcast(room);
    }
  });

  socket.on('room:join', (msg, ack) => {
    const code = String(msg && msg.code || '').toUpperCase().trim();
    const playerId = cleanId(msg && msg.playerId);
    const room = rooms.get(code);
    if (!room) return reply(ack, { error: '搵唔到呢個房間' });
    if (!playerId) return reply(ack, { error: '玩家識別碼唔啱，請重新載入頁面' });
    let seat = room.players.findIndex(p => p.id === playerId);
    if (seat === -1) {
      if (room.players.length >= room.size) return reply(ack, { error: '房間已經滿人' });
      room.players.push({ id: playerId, name: cleanName(msg.name), socketId: null });
      seat = room.players.length - 1;
    }
    attach(socket, room, seat);
    reply(ack, { ok: true, code: room.code });
    if (room.players.length === room.size && !room.state) startRound(room);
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
    if (room.rematch.every(Boolean)) startRound(room);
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
      clearTimeout(room.botTimer);
      rooms.delete(code);
    }
  }
}, 60 * 1000).unref();

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Devil's Plan online listening on :${PORT}`));
