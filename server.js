const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

// تنفيذ الألعاب الجاهزة. كل لعبة: create(ctx) → { start, handle, view, onPlayerRemoved, onConnectionChange, destroy }
const IMPL = {
  barra: require('./games/barra'),
  werewolf: require('./games/werewolf'),
  uno: require('./games/uno'),
  draw: require('./games/draw'),
};

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (_req, res) => res.json({ ok: true, rooms: rooms.size }));

// ───────────── كتالوج الألعاب (مصدر واحد للحقيقة) ─────────────
// ready:false = اللعبة ما زالت قيد التصميم. نبدّلوها true كي نخلصو منها.
const GAMES = {
  barra: {
    id: 'barra', icon: '🕵️', name: 'برا السالفة',
    desc: 'واحد فيكم ما يعرف الموضوع… لازم تكتشفوه قبل ما يكتشف هو السالفة.',
    min: 3, max: 12, ready: true,
  },
  werewolf: {
    id: 'werewolf', icon: '🐺', name: 'لوب غارو (المستذئبين)',
    desc: 'قرية، ذئاب مخبّيين، ليل ونهار. من يصمد للصبح؟',
    min: 4, max: 30, ready: true,
  },
  uno: {
    id: 'uno', icon: '🃏', name: 'أونو',
    desc: 'أونو بالقواعد الأصلية: ألوان وأرقام وأوراق خاصة وتحدّي +4.',
    min: 2, max: 10, ready: true,
  },
  draw: {
    id: 'draw', icon: '🎨', name: 'ارسم وخمّن',
    desc: 'واحد يرسم والباقي يخمّنو الكلمة قبل ما يخلص الوقت.',
    min: 3, max: 12, ready: true,
  },
  quiz: {
    id: 'quiz', icon: '⚡', name: 'تحدي الأسئلة',
    desc: 'أسئلة سريعة، أسرع واحد يجاوب يربح النقاط.',
    min: 2, max: 20, ready: false, soon: true,
  },
};

// ───────────── الغرف ─────────────
const rooms = new Map(); // code -> room
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const GRACE_MS = 90 * 1000; // مهلة إعادة الاتصال قبل ما يتشال اللاعب

function makeCode() {
  for (let tries = 0; tries < 50; tries++) {
    let code = '';
    for (let i = 0; i < 5; i++) code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    if (!rooms.has(code)) return code;
  }
  throw new Error('no free room code');
}

function cleanName(raw) {
  if (typeof raw !== 'string') return null;
  const name = raw.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim();
  if (name.length < 2 || name.length > 16) return null;
  return name;
}

function cleanId(raw) {
  return typeof raw === 'string' && /^[\w-]{8,64}$/.test(raw) ? raw : null;
}

function publicRoom(r) {
  return {
    code: r.code,
    hostId: r.hostId,
    game: r.game,
    status: r.status,
    players: r.players.map((p) => ({ id: p.id, name: p.name, connected: p.connected })),
  };
}

function broadcast(r) {
  io.to(r.code).emit('room:update', publicRoom(r));
}

function pushGame(room) {
  if (!room.gameState) return;
  for (const p of room.players) {
    if (!p.socketId) continue;
    try { io.to(p.socketId).emit('game:state', room.gameState.view(p.id)); }
    catch (e) { console.error('view error', e); }
  }
}

function sendGameState(room, player) {
  if (!room.gameState || !player.socketId) return;
  try { io.to(player.socketId).emit('game:state', room.gameState.view(player.id)); }
  catch (e) { console.error('view error', e); }
}

function endGame(room, message) {
  if (room.gameState) { room.gameState.destroy(); room.gameState = null; }
  room.status = 'lobby';
  broadcast(room);
  io.to(room.code).emit('game:ended', { message: message || 'رجعنا للغرفة.' });
}

function attach(socket, room, player) {
  clearTimeout(player.timer);
  player.timer = null;
  player.socketId = socket.id;
  player.connected = true;
  socket.data.playerId = player.id;
  socket.data.code = room.code;
  socket.join(room.code);
}

function pickNewHost(room) {
  const next = room.players.find((p) => p.connected) || room.players[0];
  room.hostId = next ? next.id : null;
}

function removePlayer(room, playerId) {
  const idx = room.players.findIndex((p) => p.id === playerId);
  if (idx === -1) return;
  const [gone] = room.players.splice(idx, 1);
  clearTimeout(gone.timer);
  if (room.players.length === 0) {
    if (room.gameState) room.gameState.destroy();
    rooms.delete(room.code);
    return;
  }
  if (room.hostId === playerId) pickNewHost(room);
  if (room.gameState) {
    try { room.gameState.onPlayerRemoved(playerId); } catch (e) { console.error(e); }
    // ممكن اللعبة وقفت بروحها (ctx.end)
    if (room.gameState && room.players.length < GAMES[room.game].min) {
      endGame(room, 'ما بقاوش لاعبين كفاية، رجعنا للغرفة.');
    }
  }
  broadcast(room);
}

function ack(cb, payload) {
  if (typeof cb === 'function') cb(payload);
}

function findPlayerRoom(socket) {
  const room = rooms.get(socket.data.code);
  if (!room) return {};
  const player = room.players.find((p) => p.id === socket.data.playerId);
  return player ? { room, player } : {};
}

io.on('connection', (socket) => {
  socket.emit('catalog', Object.values(GAMES));

  socket.on('room:create', ({ name, playerId } = {}, cb) => {
    const n = cleanName(name);
    const id = cleanId(playerId);
    if (!n) return ack(cb, { ok: false, error: 'الاسم لازم يكون بين 2 و 16 حرف.' });
    if (!id) return ack(cb, { ok: false, error: 'معرّف اللاعب غير صالح، حدّث الصفحة.' });
    leaveCurrent(socket);
    const room = {
      code: makeCode(), hostId: id, game: null, status: 'lobby', gameState: null,
      players: [{ id, name: n, socketId: null, connected: true, timer: null }],
    };
    rooms.set(room.code, room);
    attach(socket, room, room.players[0]);
    ack(cb, { ok: true, room: publicRoom(room), you: id });
  });

  socket.on('room:join', ({ code, name, playerId } = {}, cb) => {
    const n = cleanName(name);
    const id = cleanId(playerId);
    const c = typeof code === 'string' ? code.trim().toUpperCase() : '';
    if (!n) return ack(cb, { ok: false, error: 'الاسم لازم يكون بين 2 و 16 حرف.' });
    if (!id) return ack(cb, { ok: false, error: 'معرّف اللاعب غير صالح، حدّث الصفحة.' });
    const room = rooms.get(c);
    if (!room) return ack(cb, { ok: false, error: 'ما لقينا غرفة بهذا الكود.' });

    const existing = room.players.find((p) => p.id === id);
    if (existing) {
      // نفس اللاعب رجع (تحديث صفحة أو انقطاع نت)
      leaveCurrent(socket, room.code);
      attach(socket, room, existing);
      broadcast(room);
      ack(cb, { ok: true, room: publicRoom(room), you: id });
      if (room.gameState) {
        sendGameState(room, existing);
        try { room.gameState.onConnectionChange(id); } catch (e) { console.error(e); }
      }
      return;
    }
    if (room.status !== 'lobby') return ack(cb, { ok: false, error: 'اللعبة بدات، استنى الجولة الجاية.' });
    if (room.players.length >= 30) return ack(cb, { ok: false, error: 'الغرفة ممتلئة.' });
    if (room.players.some((p) => p.name.toLowerCase() === n.toLowerCase())) {
      return ack(cb, { ok: false, error: 'فيه واحد بنفس الاسم في الغرفة، بدّل اسمك.' });
    }
    leaveCurrent(socket);
    const player = { id, name: n, socketId: null, connected: true, timer: null };
    room.players.push(player);
    attach(socket, room, player);
    broadcast(room);
    ack(cb, { ok: true, room: publicRoom(room), you: id });
  });

  socket.on('room:selectGame', ({ game } = {}, cb) => {
    const { room } = findPlayerRoom(socket);
    if (!room) return ack(cb, { ok: false, error: 'ما أنتش في غرفة.' });
    if (room.hostId !== socket.data.playerId) return ack(cb, { ok: false, error: 'برك صاحب الغرفة يختار اللعبة.' });
    if (room.status !== 'lobby') return ack(cb, { ok: false, error: 'اللعبة بدات.' });
    if (game !== null && !GAMES[game]) return ack(cb, { ok: false, error: 'لعبة غير معروفة.' });
    room.game = game;
    broadcast(room);
    ack(cb, { ok: true });
  });

  socket.on('room:start', (_payload, cb) => {
    const { room } = findPlayerRoom(socket);
    if (!room) return ack(cb, { ok: false, error: 'ما أنتش في غرفة.' });
    if (room.hostId !== socket.data.playerId) return ack(cb, { ok: false, error: 'برك صاحب الغرفة يبدأ اللعبة.' });
    const g = GAMES[room.game];
    if (!g) return ack(cb, { ok: false, error: 'اختار لعبة الأول.' });
    if (!g.ready) return ack(cb, { ok: false, error: 'هذي اللعبة قيد التصميم، قريب تكون جاهزة.' });
    const n = room.players.length;
    if (n < g.min) return ack(cb, { ok: false, error: `تحتاجو ${g.min} لاعبين على الأقل.` });
    if (n > g.max) return ack(cb, { ok: false, error: `الحد الأقصى ${g.max} لاعبين.` });
    room.status = 'playing';
    room.gameState = IMPL[room.game].create({
      room,
      push: () => pushGame(room),
      end: (message) => endGame(room, message),
    });
    broadcast(room);
    ack(cb, { ok: true });
    room.gameState.start();
  });

  socket.on('room:kick', ({ playerId } = {}, cb) => {
    const { room } = findPlayerRoom(socket);
    if (!room) return ack(cb, { ok: false, error: 'ما أنتش في غرفة.' });
    if (room.hostId !== socket.data.playerId) return ack(cb, { ok: false, error: 'برك صاحب الغرفة يطرد.' });
    if (playerId === room.hostId) return ack(cb, { ok: false, error: 'ما تقدرش تطرد روحك.' });
    const target = room.players.find((p) => p.id === playerId);
    if (!target) return ack(cb, { ok: false, error: 'اللاعب ما عادش موجود.' });
    const sock = target.socketId && io.sockets.sockets.get(target.socketId);
    if (sock) {
      sock.leave(room.code);
      sock.data.code = null;
      sock.emit('room:kicked');
    }
    removePlayer(room, playerId);
    ack(cb, { ok: true });
  });

  socket.on('game:action', ({ action, data } = {}, cb) => {
    const { room } = findPlayerRoom(socket);
    if (!room || !room.gameState) return ack(cb, { ok: false, error: 'ما كاينش لعبة جارية.' });
    let result;
    try { result = room.gameState.handle(socket.data.playerId, action, data); }
    catch (e) { console.error('game error', e); result = { ok: false, error: 'صرات مشكلة في اللعبة.' }; }
    ack(cb, result);
  });


  // ───────────── إشارات الصوت (WebRTC) ─────────────
  socket.on('voice:signal', ({ to, description, candidate } = {}) => {
    const { room, player } = findPlayerRoom(socket);
    if (!room || typeof to !== 'string') return;
    const target = room.players.find((p) => p.id === to && p.connected && p.socketId);
    if (!target || target.id === player.id) return;
    const safeDescription = description && typeof description === 'object'
      && ['offer', 'answer'].includes(description.type)
      ? description : null;
    const safeCandidate = candidate && typeof candidate === 'object' ? candidate : null;
    if (!safeDescription && !safeCandidate) return;
    io.to(target.socketId).emit('voice:signal', {
      from: player.id,
      description: safeDescription,
      candidate: safeCandidate,
    });
  });

  socket.on('room:leave', (_payload, cb) => {
    leaveCurrent(socket);
    ack(cb, { ok: true });
  });

  socket.on('disconnect', () => {
    const { room, player } = findPlayerRoom(socket);
    if (!room || player.socketId !== socket.id) return;
    player.connected = false;
    player.socketId = null;
    if (room.hostId === player.id) {
      const other = room.players.find((p) => p.connected);
      if (other) room.hostId = other.id;
    }
    broadcast(room);
    if (room.gameState) {
      try { room.gameState.onConnectionChange(player.id); } catch (e) { console.error(e); }
    }
    player.timer = setTimeout(() => removePlayer(room, player.id), GRACE_MS);
  });
});

function leaveCurrent(socket, exceptCode) {
  const code = socket.data.code;
  if (!code || code === exceptCode) return;
  const room = rooms.get(code);
  const id = socket.data.playerId;
  socket.leave(code);
  socket.data.code = null;
  if (room && id) removePlayer(room, id);
}

const PORT = process.env.PORT || 3000;
if (require.main === module) {
  server.listen(PORT, () => console.log(`سهرة شغّالة على http://localhost:${PORT}`));
}

module.exports = { server, io, rooms, GAMES };
