// دوداش (لودو) — الخادم يرمي النرد ويتحقق من كل حركة. كل شي علني، ما كاين أسرار.
const MIN_PLAYERS = 2, MAX_PLAYERS = 4;
const FAST = !!process.env.SAHRA_FAST; // للاختبارات الآلية فقط
const T = FAST ? { turn: 1500, pass: 10, disc: 200 } : { turn: 30000, pass: 1100, disc: 2000 };
const RING = 52, LAST = 56; // -1 قاعدة | 0..50 الحلبة | 51..55 الممر | 56 دار
const fail = (error) => ({ ok: false, error });
const ok = () => ({ ok: true });
const absOf = (color, p) => (color * 13 + p) % RING;
const isSafe = (abs) => abs % 13 === 0 || abs % 13 === 8;

function create(ctx) {
  const room = ctx.room;
  const rng = ctx.rng || Math.random;
  let s = null, timer = null;

  const isConn = (id) => { const p = room.players.find((x) => x.id === id); return !!p && p.connected; };
  const cur = () => s.players[s.turn];
  const setTimer = (ms, fn) => { clearTimeout(timer); s.deadline = Date.now() + ms; timer = setTimeout(fn, ms); };
  const log = (t) => { s.log.push(t); if (s.log.length > 30) s.log.shift(); };

  function startSetup() {
    clearTimeout(timer);
    const players = room.players.map((p) => p.id);
    const names = {}; room.players.forEach((p) => { names[p.id] = p.name; });
    s = { phase: 'setup', players, names, color: {}, pos: {}, turn: 0, dice: null, sixes: 0, legal: [], deadline: 0, winner: null, log: [], last: null };
    ctx.push();
  }

  function begin() {
    const cols = s.players.length === 2 ? [0, 2] : [0, 1, 2, 3];
    s.players.forEach((id, i) => { s.color[id] = cols[i]; s.pos[id] = [-1, -1, -1, -1]; });
    s.turn = 0; s.sixes = 0; s.dice = null; s.legal = [];
    startRoll();
  }

  function startRoll() {
    s.phase = 'roll'; s.dice = null; s.legal = [];
    // دور لاعب منقطع: نلعبو عنو بسرعة
    setTimer(isConn(cur()) ? T.turn : T.disc, autoPlay);
    ctx.push();
  }

  function legalMoves(id, d) {
    const out = [];
    s.pos[id].forEach((p, i) => { if (p === -1 ? d === 6 : p + d <= LAST) out.push(i); });
    return out;
  }

  function nextTurn() {
    s.sixes = 0; s.turn = (s.turn + 1) % s.players.length;
    startRoll();
  }

  function doRoll(id) {
    const d = 1 + Math.floor(rng() * 6);
    s.dice = d;
    s.last = { who: id, dice: d };
    if (d === 6) s.sixes += 1;
    if (d === 6 && s.sixes >= 3) {
      log(`${s.names[id]} جاب 6 ثلاث مرات! ضاع دورو.`);
      s.phase = 'pass'; s.legal = [];
      setTimer(T.pass, nextTurn); ctx.push(); return;
    }
    s.legal = legalMoves(id, d);
    if (!s.legal.length) { s.phase = 'pass'; setTimer(T.pass, () => (d === 6 ? startRoll() : nextTurn())); ctx.push(); return; }
    s.phase = 'move';
    setTimer(T.turn, autoPlay);
    ctx.push();
  }

  function doMove(id, i) {
    const d = s.dice, col = s.color[id];
    const from = s.pos[id][i];
    const to = from === -1 ? 0 : from + d;
    s.pos[id][i] = to;
    let captured = null;
    if (to <= 50) {
      const a = absOf(col, to);
      if (!isSafe(a)) {
        for (const o of s.players) {
          if (o === id) continue;
          s.pos[o].forEach((p, j) => { if (p >= 0 && p <= 50 && absOf(s.color[o], p) === a) { s.pos[o][j] = -1; captured = o; } });
        }
      }
    }
    s.last = { who: id, dice: d, piece: i, from, to, captured };
    if (captured) log(`${s.names[id]} أكل قطعة ${s.names[captured]} 💥`);
    if (to === LAST) log(`${s.names[id]} وصّل قطعة للدار 🏠`);
    if (s.pos[id].every((p) => p === LAST)) {
      s.winner = id; s.phase = 'over'; s.legal = []; clearTimeout(timer); s.deadline = 0;
      return ctx.push();
    }
    s.legal = [];
    // 6 = دور زيادة (ولا ضرب قطعة ما نزيدوش: القاعدة الكلاسيكية)
    if (d === 6) startRoll(); else nextTurn();
  }

  function autoPlay() {
    if (!s) return;
    const id = cur();
    if (s.phase === 'roll') doRoll(id);
    else if (s.phase === 'move') doMove(id, s.legal[Math.floor(rng() * s.legal.length)]);
  }

  function handle(pid, action, data) {
    if (!s) return fail('اللعبة ما بدات.');
    if (!s.players.includes(pid)) return fail('أنت مش في هذه اللعبة.');
    const isHost = room.hostId === pid;
    switch (action) {
      case 'begin':
        if (s.phase !== 'setup') return fail('مش وقتها.');
        if (!isHost) return fail('برك صاحب الغرفة يبدأ.');
        if (s.players.length < MIN_PLAYERS) return fail(`تحتاجو ${MIN_PLAYERS} لاعبين على الأقل.`);
        if (s.players.length > MAX_PLAYERS) return fail(`الأقصى ${MAX_PLAYERS} لاعبين.`);
        begin(); return ok();
      case 'roll':
        if (s.phase !== 'roll') return fail('مش وقت الرمي.');
        if (cur() !== pid) return fail('مش دورك.');
        doRoll(pid); return ok();
      case 'move': {
        if (s.phase !== 'move') return fail('مش وقت الحركة.');
        if (cur() !== pid) return fail('مش دورك.');
        const i = data && data.piece;
        if (!Number.isInteger(i) || !s.legal.includes(i)) return fail('حركة غير ممكنة.');
        doMove(pid, i); return ok();
      }
      case 'again':
        if (s.phase !== 'over') return fail('اللعبة ما خلصتش.');
        if (!isHost) return fail('برك صاحب الغرفة.');
        startSetup(); return ok();
      case 'end':
        if (!isHost) return fail('برك صاحب الغرفة.');
        ctx.end('رجعنا للغرفة.'); return ok();
      default: return fail('أمر غير معروف.');
    }
  }

  function onPlayerRemoved(id) {
    if (!s || !s.players.includes(id)) return;
    const idx = s.players.indexOf(id);
    const wasCur = s.phase !== 'setup' && s.phase !== 'over' && idx === s.turn;
    s.players.splice(idx, 1);
    delete s.pos[id]; delete s.color[id];
    if (s.phase === 'setup') return ctx.push();
    if (s.players.length < MIN_PLAYERS && s.phase !== 'over') return ctx.end('خرجو لاعبين وما بقاوش بزاف، رجعنا للغرفة.');
    if (idx < s.turn) s.turn -= 1;
    if (wasCur) { s.turn %= s.players.length; s.sixes = 0; startRoll(); } else ctx.push();
  }

  function onConnectionChange() {
    if (!s) return;
    if ((s.phase === 'roll' || s.phase === 'move') && !isConn(cur())) setTimer(T.disc, autoPlay);
    ctx.push();
  }

  function view(pid) {
    const inGame = s.players.includes(pid);
    return {
      game: 'ludo', phase: s.phase, minPlayers: MIN_PLAYERS,
      you: { id: pid, isHost: room.hostId === pid, inGame },
      players: s.players.map((id) => ({
        id, name: s.names[id], connected: isConn(id), color: s.color[id] ?? null,
        pieces: s.pos[id] || null, home: s.pos[id] ? s.pos[id].filter((p) => p === LAST).length : 0,
      })),
      turn: s.phase === 'setup' ? null : cur(), dice: s.dice, sixes: s.sixes,
      legal: s.phase === 'move' && cur() === pid ? s.legal : [],
      last: s.last, log: s.log.slice(-6), winner: s.winner,
      remainingMs: s.deadline ? Math.max(0, s.deadline - Date.now()) : 0,
    };
  }

  function destroy() { clearTimeout(timer); timer = null; s = null; }
  return { start: startSetup, handle, view, onPlayerRemoved, onConnectionChange, destroy, ...(FAST ? { _s: () => s } : {}) };
}

module.exports = { create, MIN_PLAYERS, MAX_PLAYERS, absOf, isSafe };
