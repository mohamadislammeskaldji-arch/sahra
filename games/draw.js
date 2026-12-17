// ارسم وخمّن — منطق اللعبة على الخادم.
// الخادم هو الحَكَم: الكلمة ما توصل إلا للرسّام، وللجميع كي ينتهي الدور.
const WORDS = require('./draw-words');

const MIN_PLAYERS = 3;
const FAST = !!process.env.SAHRA_FAST; // للاختبارات الآلية فقط
const T = FAST
  ? { choose: 1500, draw: 12000, end: 400, disc: 600 }
  : { choose: 15000, draw: 80000, end: 6000, disc: 10000 };

// ألوان الرسم (8) + الممحاة. لازم تتطابق مع الواجهة.
const COLORS = ['#1a1a1a', '#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#8e24aa', '#6d4c41', 'eraser'];
const MAX_BATCH_POINTS = 100;     // نقاط في الدفعة الواحدة
const MAX_TOTAL_POINTS = 8000;    // نقاط في الرسمة كاملة
const MAX_STROKES = 600;

const fail = (error) => ({ ok: false, error });
const ok = () => ({ ok: true });

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// توحيد الكتابة العربية باش «الكسكسي» و«كسكسي» و«كُسكسي» يتحسبو نفس الشيء
function normalize(s) {
  return String(s)
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^ال/, '');
}

function cleanText(raw, max) {
  if (typeof raw !== 'string') return null;
  const t = raw.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim();
  return t.length >= 1 && t.length <= max ? t : null;
}

function create(ctx) {
  const room = ctx.room;
  let s = null;
  let timer = null;
  let hint1 = null;
  let hint2 = null;
  let disc = null;

  const isConn = (id) => { const p = room.players.find((x) => x.id === id); return !!p && p.connected; };

  function setTimer(ms, fn) {
    clearTimeout(timer);
    s.deadline = Date.now() + ms;
    s.totalMs = ms;
    timer = setTimeout(fn, ms);
  }
  let recheck = null;
  function clearTimers() {
    clearTimeout(timer); clearTimeout(hint1); clearTimeout(hint2); clearTimeout(disc); clearTimeout(recheck);
    timer = hint1 = hint2 = disc = null; recheck = null;
    if (s) s.deadline = 0;
  }

  // ───────── البداية ─────────
  function startGame() {
    const ids = room.players.map((p) => p.id);
    if (ids.length < MIN_PLAYERS) return ctx.end('عدد اللاعبين قليل، رجعنا للغرفة.');
    const names = {};
    const scores = {};
    room.players.forEach((p) => { names[p.id] = p.name; scores[p.id] = 0; });
    const rounds = ids.length <= 5 ? 2 : 1;
    const order = shuffle(ids);
    const turns = [];
    for (let r = 0; r < rounds; r++) turns.push(...order);
    s = {
      phase: 'choose', participants: ids, names, scores, turns, turnIdx: -1,
      used: new Set(), offSince: {}, drawer: null, options: [], word: null, strokes: [], totalPts: 0,
      guesses: [], solved: {}, solveCount: 0, hintOrder: [], revealed: 0, lastGuess: {},
      result: null, deadline: 0, totalMs: 0, startAt: 0,
    };
    nextTurn();
  }

  function pickOptions() {
    let pool = WORDS.filter((w) => !s.used.has(w));
    if (pool.length < 3) { s.used.clear(); pool = WORDS.slice(); }
    return shuffle(pool).slice(0, 3);
  }

  function nextTurn() {
    if (!s) return;
    clearTimers();
    s.turnIdx += 1;
    while (s.turnIdx < s.turns.length && !s.participants.includes(s.turns[s.turnIdx])) s.turnIdx += 1;
    if (s.turnIdx >= s.turns.length) return finish();
    s.drawer = s.turns[s.turnIdx];
    s.options = pickOptions();
    s.word = null;
    s.strokes = [];
    s.totalPts = 0;
    s.guesses = [];
    s.solved = {};
    s.solveCount = 0;
    s.hintOrder = [];
    s.revealed = 0;
    s.result = null;
    s.phase = 'choose';
    setTimer(T.choose, () => pick(Math.floor(Math.random() * s.options.length)));
    watchDrawer();
    ctx.push();
  }

  function finish() {
    clearTimers();
    s.phase = 'over';
    s.drawer = null;
    s.strokes = [];
    ctx.push();
  }

  function pick(i) {
    if (!s || s.phase !== 'choose') return;
    s.word = s.options[i];
    s.used.add(s.word);
    startDrawing();
  }

  function startDrawing() {
    s.phase = 'drawing';
    s.startAt = Date.now();
    const letters = [];
    Array.from(s.word).forEach((c, i) => { if (c !== ' ') letters.push(i); });
    s.hintOrder = shuffle(letters).slice(0, Math.min(2, Math.max(0, letters.length - 1)));
    s.revealed = 0;
    setTimer(T.draw, () => endTurn(false));
    hint1 = setTimeout(() => { if (s && s.phase === 'drawing') { s.revealed = 1; ctx.push(); } }, T.draw * 0.5);
    hint2 = setTimeout(() => { if (s && s.phase === 'drawing') { s.revealed = 2; ctx.push(); } }, T.draw * 0.75);
    ctx.push();
  }

  function endTurn(cancelled) {
    if (!s || (s.phase !== 'choose' && s.phase !== 'drawing')) return;
    clearTimers();
    const gain = {};
    const solvers = Object.keys(s.solved).sort((a, b) => s.solved[a].order - s.solved[b].order);
    if (!cancelled) {
      for (const id of solvers) gain[id] = s.solved[id].points;
      if (solvers.length) gain[s.drawer] = (gain[s.drawer] || 0) + 50 * solvers.length;
      for (const [id, g] of Object.entries(gain)) s.scores[id] = (s.scores[id] || 0) + g;
    }
    s.result = { word: s.word, cancelled: !!cancelled, gain, solvers };
    s.phase = 'roundEnd';
    setTimer(T.end, nextTurn);
    ctx.push();
  }

  function checkAllSolved() {
    if (!s || s.phase !== 'drawing') return ctx.push();
    // المنقطع يُستنّى فيه مهلة قصيرة (هاتف يعيّط) قبل ما نتجاهلوه
    const now = Date.now();
    const need = s.participants.filter((id) => id !== s.drawer && (isConn(id) || (s.offSince[id] && now - s.offSince[id] < T.disc)));
    if (need.length && need.every((id) => s.solved[id])) return endTurn(false);
    ctx.push();
  }

  // انقطاع الرسّام: نعطيوه مهلة قصيرة قبل ما نلغيو دوره
  function watchDrawer() {
    if (!s || (s.phase !== 'choose' && s.phase !== 'drawing')) return;
    const connected = isConn(s.drawer);
    if (!connected && !disc) {
      disc = setTimeout(() => {
        disc = null;
        if (s && (s.phase === 'choose' || s.phase === 'drawing') && !isConn(s.drawer)) endTurn(true);
      }, T.disc);
    } else if (connected && disc) {
      clearTimeout(disc);
      disc = null;
    }
  }

  // ───────── الرسم ─────────
  function recount() {
    s.totalPts = s.strokes.reduce((n, st) => n + st.pts.length / 2, 0);
  }

  function handleStroke(pid, data) {
    const d = data || {};
    if (typeof d.id !== 'string' || !/^[\w-]{1,24}$/.test(d.id)) return fail('خط غير صالح.');
    if (!COLORS.includes(d.color)) return fail('لون غير صالح.');
    if (!Number.isInteger(d.size) || d.size < 0 || d.size > 2) return fail('حجم غير صالح.');
    if (!Array.isArray(d.pts) || d.pts.length < 2 || d.pts.length % 2 !== 0 || d.pts.length > MAX_BATCH_POINTS * 2) {
      return fail('دفعة نقاط غير صالحة.');
    }
    const pts = [];
    for (const v of d.pts) {
      if (typeof v !== 'number' || !Number.isFinite(v)) return fail('نقطة غير صالحة.');
      pts.push(Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000);
    }
    if (s.totalPts + pts.length / 2 > MAX_TOTAL_POINTS) return fail('الرسمة كبيرة بزاف، امسح شوية.');

    let stroke = null;
    for (let i = s.strokes.length - 1; i >= 0 && i >= s.strokes.length - 5; i--) {
      if (s.strokes[i].id === d.id) { stroke = s.strokes[i]; break; }
    }
    if (stroke) {
      if (stroke.color !== d.color || stroke.size !== d.size) return fail('خط غير صالح.');
      stroke.pts.push(...pts);
    } else {
      if (s.strokes.length >= MAX_STROKES) return fail('خطوط بزاف، امسح شوية.');
      stroke = { id: d.id, color: d.color, size: d.size, pts };
      s.strokes.push(stroke);
    }
    s.totalPts += pts.length / 2;
    ctx.emit('stroke', { id: d.id, color: d.color, size: d.size, pts }, pid);
    return ok();
  }

  // ───────── أفعال اللاعبين ─────────
  function handle(pid, action, data) {
    if (!s) return fail('اللعبة ما بدات.');
    const inGame = s.participants.includes(pid);
    const isHost = room.hostId === pid;
    const drawing = s.phase === 'drawing';

    switch (action) {
      case 'pick': {
        if (s.phase !== 'choose' || pid !== s.drawer) return fail('مش دورك.');
        const i = data && data.index;
        if (!Number.isInteger(i) || i < 0 || i >= s.options.length) return fail('اختيار غير صالح.');
        pick(i);
        return ok();
      }
      case 'stroke':
        if (!drawing || pid !== s.drawer) return fail('مش دورك ترسم.');
        return handleStroke(pid, data);
      case 'undo':
        if (!drawing || pid !== s.drawer) return fail('مش دورك ترسم.');
        s.strokes.pop();
        recount();
        ctx.emit('undo', {}, pid);
        return ok();
      case 'clear':
        if (!drawing || pid !== s.drawer) return fail('مش دورك ترسم.');
        s.strokes = [];
        s.totalPts = 0;
        ctx.emit('clear', {}, pid);
        return ok();
      case 'guess': {
        if (!drawing || !inGame) return fail('مش وقت التخمين.');
        if (pid === s.drawer) return fail('أنت الرسّام!');
        if (s.solved[pid]) return fail('خمّنتها ديجا 😉');
        const now = Date.now();
        if (s.lastGuess[pid] && now - s.lastGuess[pid] < 250) return fail('براحة شوية.');
        s.lastGuess[pid] = now;
        const t = cleanText(data && data.text, 40);
        if (!t) return fail('اكتب تخمينك.');
        if (normalize(t) === normalize(s.word)) {
          const frac = Math.max(0, Math.min(1, (s.deadline - now) / T.draw));
          const first = s.solveCount === 0;
          s.solved[pid] = { points: 100 + Math.round(100 * frac) + (first ? 20 : 0), order: s.solveCount };
          s.solveCount += 1;
          s.guesses.push({ pid, text: null, correct: true });
          checkAllSolved();
        } else {
          s.guesses.push({ pid, text: t, correct: false });
          ctx.push();
        }
        return ok();
      }
      case 'again': {
        if (s.phase !== 'over') return fail('اللعبة ما خلصتش.');
        if (!isHost) return fail('برك صاحب الغرفة.');
        clearTimers();
        startGame();
        return ok();
      }
      case 'end': {
        if (!isHost) return fail('برك صاحب الغرفة يوقف اللعبة.');
        ctx.end('رجعنا للغرفة.');
        return ok();
      }
      default:
        return fail('أمر غير معروف.');
    }
  }

  // ───────── خروج لاعب / انقطاع ─────────
  function onPlayerRemoved(id) {
    if (!s || !s.participants.includes(id)) return;
    s.participants = s.participants.filter((x) => x !== id);
    if (s.participants.length < MIN_PLAYERS) return ctx.end('خرجو لاعبين وما بقاوش بزاف، رجعنا للغرفة.');
    // نحذف أدواره الجاية (الأدوار اللي فاتت تبقى باش ما تتخلطش الفهارس)
    s.turns = s.turns.filter((x, i) => x !== id || i <= s.turnIdx);
    if (s.phase === 'over') return ctx.push();
    if (s.drawer === id && (s.phase === 'choose' || s.phase === 'drawing')) return endTurn(true);
    if (s.phase === 'drawing') return checkAllSolved();
    ctx.push();
  }

  function onConnectionChange() {
    if (!s) return;
    const now = Date.now();
    for (const id of s.participants) {
      if (isConn(id)) delete s.offSince[id];
      else if (!s.offSince[id]) s.offSince[id] = now;
    }
    if (s.phase === 'drawing' && s.participants.some((id) => !isConn(id))) {
      clearTimeout(recheck);
      recheck = setTimeout(() => { recheck = null; if (s && s.phase === 'drawing') checkAllSolved(); }, T.disc + 50);
    }
    watchDrawer();
    if (s.phase === 'drawing') return checkAllSolved();
    ctx.push();
  }

  // ───────── ما يشوفه كل لاعب ─────────
  function maskFor() {
    const shown = new Set(s.hintOrder.slice(0, s.revealed));
    return Array.from(s.word).map((c, i) => (c === ' ' ? ' ' : shown.has(i) ? c : '_'));
  }

  function view(pid) {
    const isDrawer = pid === s.drawer;
    const drawing = s.phase === 'drawing';
    let word = null;
    if (s.phase === 'roundEnd') word = s.result.word;
    else if (drawing && isDrawer) word = s.word;

    return {
      game: 'draw',
      phase: s.phase,
      turn: Math.max(1, s.turnIdx + 1),
      totalTurns: s.turns.length,
      drawerId: s.drawer,
      names: s.names,
      you: {
        id: pid,
        isHost: room.hostId === pid,
        inGame: s.participants.includes(pid),
        isDrawer,
        solved: !!s.solved[pid],
      },
      players: s.participants.map((id) => ({
        id, name: s.names[id], connected: isConn(id), score: s.scores[id] || 0,
        solved: !!s.solved[id], isDrawer: id === s.drawer,
      })),
      options: s.phase === 'choose' && isDrawer ? s.options : null,
      word,
      mask: drawing && !isDrawer ? maskFor() : null,
      strokes: s.phase === 'choose' ? [] : s.strokes,
      guesses: s.guesses.slice(-40),
      result: s.phase === 'roundEnd' ? s.result : null,
      remainingMs: s.deadline ? Math.max(0, s.deadline - Date.now()) : 0,
      totalMs: s.totalMs || 0,
    };
  }

  function destroy() {
    clearTimers();
    s = null;
  }

  return { start: startGame, handle, view, onPlayerRemoved, onConnectionChange, destroy };
}

module.exports = { create, MIN_PLAYERS, normalize };
