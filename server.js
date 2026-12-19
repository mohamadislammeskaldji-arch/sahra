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
  quiz: require('./games/quiz'),
  spy: require('./games/spy'),
  ludo: require('./games/ludo'),
};

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (_req, res) => res.json({ ok: true, rooms: rooms.size }));

// ───────────── إعدادات ICE للصوت (STUN + TURN) ─────────────
// بدون TURN، الاتصال الصوتي يفشل كثيراً بين الكمبيوتر والتيليفون (داتا الموبايل CGNAT).
// فعّلو واحد من هذي الخيارات بمتغيرات البيئة في الاستضافة:
//   1) Cloudflare : CF_TURN_KEY_ID + CF_TURN_KEY_TOKEN
//   2) Metered    : METERED_DOMAIN (مثلاً myapp.metered.live) + METERED_API_KEY
//   3) يدوي/coturn: TURN_URLS (مفصولة بفاصلة) + TURN_USERNAME + TURN_CREDENTIAL
const STUN_ONLY = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
const ICE_TTL_SEC = 24 * 3600;
let iceCache = { at: 0, data: null };

function hasTurn(servers) {
  return servers.some((s) => [].concat(s.urls).some((u) => /^turns?:/i.test(u)));
}

async function loadIceServers() {
  const env = process.env;
  if (env.CF_TURN_KEY_ID && env.CF_TURN_KEY_TOKEN) {
    const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.CF_TURN_KEY_ID}/credentials/generate-ice-servers`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.CF_TURN_KEY_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: ICE_TTL_SEC }),
    });
    if (!r.ok) throw new Error('Cloudflare TURN HTTP ' + r.status);
    const j = await r.json();
    if (!Array.isArray(j.iceServers)) throw new Error('Cloudflare TURN: bad response');
    return j.iceServers;
  }
  if (env.METERED_DOMAIN && env.METERED_API_KEY) {
    const r = await fetch(`https://${env.METERED_DOMAIN}/api/v1/turn/credentials?apiKey=${encodeURIComponent(env.METERED_API_KEY)}`);
    if (!r.ok) throw new Error('Metered TURN HTTP ' + r.status);
    const j = await r.json();
    if (!Array.isArray(j)) throw new Error('Metered TURN: bad response');
    return j;
  }
  if (env.TURN_URLS && env.TURN_USERNAME && env.TURN_CREDENTIAL) {
    return [{ urls: env.TURN_URLS.split(',').map((u) => u.trim()).filter(Boolean), username: env.TURN_USERNAME, credential: env.TURN_CREDENTIAL }];
  }
  return [];
}

app.get('/ice', async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  const fresh = iceCache.data && Date.now() - iceCache.at < 30 * 60 * 1000;
  if (!fresh) {
    try {
      const turn = await loadIceServers();
      const servers = turn.length ? [...STUN_ONLY, ...turn] : STUN_ONLY;
      iceCache = { at: Date.now(), data: { iceServers: servers, relay: hasTurn(servers) } };
    } catch (e) {
      console.error('ICE config error:', e.message);
      if (!iceCache.data) iceCache = { at: Date.now() - 25 * 60 * 1000, data: { iceServers: STUN_ONLY, relay: false } }; // نعاود بعد 5 دقايق
    }
  }
  res.json(iceCache.data);
});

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
  spy: {
    id: 'spy', icon: '🥸', name: 'الجاسوس',
    desc: 'الكل يعرف المكان إلا الجاسوس. اسولو بعض بذكاء وكشفو الجاسوس قبل ما يعرف المكان.',
    min: 3, max: 12, ready: true,
  },
  ludo: {
    id: 'ludo', icon: '🎲', name: 'دوداش (لودو)',
    desc: 'ارمي النرد، اخرج بـ 6، كُل قطع الخصوم ووصّل قطعك الأربعة للدار قبل الكل.',
    min: 2, max: 4, ready: true,
    disabled: true, // موقوفة مؤقتاً: ما تظهر في القائمة ولا تنفتح. شيل هذا السطر باش ترجع.
  },
  quiz: {
    id: 'quiz', icon: '⚡', name: 'تحدي الأسئلة',
    desc: 'أسئلة سريعة: العبو فردي، ولا فريق ضد فريق. الأسرع ياخذ نقاط أكثر.',
    min: 2, max: 20, ready: true,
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
  sendChatPolicy(r);
}

// ───────────── الشات ─────────────
// كل لعبة تقدر تعرّف chatPolicy(pid) → { send: [قنوات], read: [قنوات], note }.
// الخادم هو اللي يقرر شكون يكتب وشكون يقرأ (مثلاً: ليلاً الذئاب فقط، والأموات بينهم).
const CHAT_KEEP = 150;
const CHAT_HISTORY = 60;
const CHAT_MAX_LEN = 200;

function chatPolicy(room, pid) {
  const gs = room.gameState;
  if (gs && typeof gs.chatPolicy === 'function') {
    try {
      const p = gs.chatPolicy(pid);
      if (p && Array.isArray(p.send) && Array.isArray(p.read)) return p;
    } catch (e) { console.error('chatPolicy error', e); }
  }
  return { send: ['all'], read: ['all'], note: '' };
}

function sendChatPolicy(room, only) {
  for (const p of room.players) {
    if (!p.socketId || (only && p !== only)) continue;
    const pol = chatPolicy(room, p.id);
    const key = JSON.stringify(pol);
    if (!only && p.chatKey === key) continue; // ما نبعثوش إذا ما تبدّلش
    p.chatKey = key;
    io.to(p.socketId).emit('chat:policy', pol);
  }
}

function cleanChat(raw) {
  if (typeof raw !== 'string') return null;
  const t = raw.replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e]/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length ? t : null;
}

function pushGame(room) {
  if (!room.gameState) return;
  sendChatPolicy(room);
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
  socket.emit('catalog', Object.values(GAMES).filter(g => !g.disabled));

  socket.on('room:create', ({ name, playerId } = {}, cb) => {
    const n = cleanName(name);
    const id = cleanId(playerId);
    if (!n) return ack(cb, { ok: false, error: 'الاسم لازم يكون بين 2 و 16 حرف.' });
    if (!id) return ack(cb, { ok: false, error: 'معرّف اللاعب غير صالح، حدّث الصفحة.' });
    leaveCurrent(socket);
    const room = {
      code: makeCode(), hostId: id, game: null, status: 'lobby', gameState: null, chat: [], chatSeq: 0,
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
    if (game !== null && (!GAMES[game] || GAMES[game].disabled)) return ack(cb, { ok: false, error: 'لعبة غير معروفة.' });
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
    if (g.disabled) return ack(cb, { ok: false, error: 'هذي اللعبة موقوفة حاليا.' });
    if (!g.ready) return ack(cb, { ok: false, error: 'هذي اللعبة قيد التصميم، قريب تكون جاهزة.' });
    const n = room.players.length;
    if (n < g.min) return ack(cb, { ok: false, error: `تحتاجو ${g.min} لاعبين على الأقل.` });
    if (n > g.max) return ack(cb, { ok: false, error: `الحد الأقصى ${g.max} لاعبين.` });
    room.status = 'playing';
    room.gameState = IMPL[room.game].create({
      room,
      push: () => pushGame(room),
      end: (message) => endGame(room, message),
      // بث حدث فوري لكل اللاعبين (مثلاً خطوط الرسم) بدون إعادة إرسال الحالة كاملة
      emit: (event, payload, exceptPid) => {
        for (const p of room.players) {
          if (!p.socketId || p.id === exceptPid) continue;
          io.to(p.socketId).emit('game:event', { event, payload });
        }
      },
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
  socket.on('voice:signal', ({ to, sid, restart, description, candidate } = {}) => {
    const { room, player } = findPlayerRoom(socket);
    if (!room || typeof to !== 'string') return;
    const target = room.players.find((p) => p.id === to && p.connected && p.socketId);
    if (!target || target.id === player.id) return;
    const safeDescription = description && typeof description === 'object'
      && ['offer', 'answer'].includes(description.type)
      ? description : null;
    const safeCandidate = candidate && typeof candidate === 'object' ? candidate : null;
    const safeRestart = restart === true;
    if (!safeDescription && !safeCandidate && !safeRestart) return;
    io.to(target.socketId).emit('voice:signal', {
      from: player.id,
      sid: typeof sid === 'string' && sid.length <= 64 ? sid : null,
      restart: safeRestart,
      description: safeDescription,
      candidate: safeCandidate,
    });
  });

  // مزامنة الشات (عند دخول الغرفة أو رجوع الاتصال): السياسة + آخر الرسائل المسموح لهذا اللاعب بقراءتها
  socket.on('chat:sync', (_payload, cb) => {
    const { room, player } = findPlayerRoom(socket);
    if (!room) return ack(cb, { ok: false });
    sendChatPolicy(room, player);
    ack(cb, { ok: true, history: room.chat.filter((m) => chatPolicy(room, player.id).read.includes(m.channel)).slice(-CHAT_HISTORY) });
  });

  socket.on('chat:send', ({ text, channel } = {}, cb) => {
    const { room, player } = findPlayerRoom(socket);
    if (!room) return ack(cb, { ok: false, error: 'ما أنتش في غرفة.' });
    const pol = chatPolicy(room, player.id);
    const t = cleanChat(text);
    if (!t) return ack(cb, { ok: false, error: 'اكتب رسالة.' });
    if (t.length > CHAT_MAX_LEN) return ack(cb, { ok: false, error: `الرسالة طويلة (الحد ${CHAT_MAX_LEN} حرف).` });
    let ch = pol.send[0];
    if (typeof channel === 'string') {
      if (!pol.send.includes(channel)) return ack(cb, { ok: false, error: pol.note || 'ما تقدرش تكتب في هذي القناة دابا.' });
      ch = channel;
    }
    if (!ch) return ack(cb, { ok: false, error: pol.note || 'ما تقدرش تكتب دابا.' });
    const now = Date.now();
    if (player.lastChat && now - player.lastChat < 600) return ack(cb, { ok: false, error: 'براحة شوية 😅' });
    player.lastChat = now;

    room.chatSeq += 1;
    const msg = { id: room.chatSeq, ts: now, pid: player.id, name: player.name, text: t, channel: ch };
    room.chat.push(msg);
    if (room.chat.length > CHAT_KEEP) room.chat.splice(0, room.chat.length - CHAT_KEEP);
    for (const p of room.players) {
      if (p.socketId && chatPolicy(room, p.id).read.includes(ch)) io.to(p.socketId).emit('chat:message', msg);
    }
    ack(cb, { ok: true });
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
