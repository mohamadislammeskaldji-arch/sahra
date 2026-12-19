// تحدي الأسئلة — منطق اللعبة على الخادم.
// الخادم هو الحَكَم: الإجابة الصحيحة ما تتبعثش لأي لاعب قبل مرحلة الكشف،
// وما يختاره الباقي ما يتبانش (برك من جاوب ومن ما جاوبش).
const BANK = require('./quiz-questions');

const MIN_PLAYERS = 2;
const COUNTS = [5, 10, 15];
const FAST = !!process.env.SAHRA_FAST; // للاختبارات الآلية فقط
const T = FAST ? { question: 2000, reveal: 500 } : { question: 15000, reveal: 5000 };
const BASE = 500;       // نقاط الإجابة الصحيحة
const SPEED = 500;      // حتى 500 نقطة زيادة حسب السرعة
const STREAK_MIN = 3;   // سلسلة 3 إجابات صحيحة متتالية فأكثر
const STREAK_BONUS = 100;

const shuffle = (arr) => {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};
const fail = (error) => ({ ok: false, error });
const ok = () => ({ ok: true });

function create(ctx) {
  const room = ctx.room;
  const used = new Set(); // أسئلة تلعبت في هذه الغرفة (باش ما تتكررش)
  let count = 10;
  let cats = [];          // فارغ = كل الفئات
  let mode = 'solo';      // solo | teams
  const TEAM_NAMES = ['الفريق الأحمر 🔴', 'الفريق الأزرق 🔵'];
  let s = null;
  let timer = null;

  const isConn = (id) => { const p = room.players.find((x) => x.id === id); return !!p && p.connected; };

  function setTimer(ms, fn) { clearTimeout(timer); s.deadline = Date.now() + ms; timer = setTimeout(fn, ms); }
  function clearTimer() { clearTimeout(timer); timer = null; if (s) s.deadline = 0; }

  // ───────── الإعداد ─────────
  function startSetup() {
    clearTimer();
    const players = room.players.map((p) => p.id);
    const names = {};
    room.players.forEach((p) => { names[p.id] = p.name; });
    const scores = {};
    const streak = {};
    players.forEach((id) => { scores[id] = 0; streak[id] = 0; });
    s = {
      phase: 'setup', players, names, scores, streak,
      team: {}, teamScore: [0, 0],
      questions: [], qIdx: -1, cur: null, deadline: 0,
    };
    autoTeams();
    ctx.push();
  }

  // توزيع عشوائي متوازن على فريقين
  function autoTeams() {
    const order = shuffle(s.players);
    s.team = {};
    order.forEach((id, i) => { s.team[id] = i % 2; });
  }
  const teamSizes = () => [0, 1].map((t) => s.players.filter((id) => s.team[id] === t).length);

  const ALL_CATS = [...new Set(BANK.map((q) => q.cat))];
  const inScope = (q) => !cats.length || cats.includes(q.cat);

  // نوزّع الأسئلة على الفئات بالتناوب باش ما تجيش كلها من نفس النوع
  function interleave(pool, n) {
    const by = {};
    shuffle(pool).forEach((q) => { (by[q.cat] = by[q.cat] || []).push(q); });
    const order = shuffle(Object.keys(by));
    const out = [];
    while (out.length < n && order.some((c) => by[c].length)) {
      for (const c of order) { if (by[c].length && out.length < n) out.push(by[c].pop()); }
    }
    return out;
  }

  function pickQuestions(n) {
    let pool = BANK.filter((q) => inScope(q) && !used.has(q.q));
    if (pool.length < n) { BANK.filter(inScope).forEach((q) => used.delete(q.q)); pool = BANK.filter(inScope); }
    const chosen = shuffle(interleave(pool, n));
    chosen.forEach((q) => used.add(q.q));
    return chosen.map((q) => {
      const options = shuffle([q.answer, ...q.wrong]); // ترتيب واحد للكل
      return { cat: q.cat, text: q.q, options, correctIdx: options.indexOf(q.answer) };
    });
  }

  function begin() {
    s.questions = pickQuestions(count);
    s.qIdx = -1;
    next();
  }

  // ───────── الأسئلة ─────────
  function next() {
    s.qIdx += 1;
    if (s.qIdx >= s.questions.length) return finish();
    const q = s.questions[s.qIdx];
    s.phase = 'question';
    s.cur = { q, answers: {}, startedAt: Date.now(), reveal: null };
    setTimer(T.question, reveal);
    ctx.push();
  }

  function checkAllAnswered() {
    if (!s || s.phase !== 'question') return;
    const need = s.players.filter(isConn); // المنقطعين ما نستناوهمش
    if (need.length && need.every((id) => id in s.cur.answers)) reveal();
    else ctx.push();
  }

  function reveal() {
    if (!s || s.phase !== 'question') return;
    clearTimer();
    const { q, answers } = s.cur;
    const counts = [0, 0, 0, 0];
    const gains = [];
    for (const id of s.players) {
      const a = answers[id];
      if (a) counts[a.idx] += 1;
      let gain = 0, base = 0, bonus = 0;
      const correct = !!a && a.idx === q.correctIdx;
      if (correct) {
        const ratio = Math.max(0, 1 - a.ms / T.question);
        base = BASE + Math.round(SPEED * ratio);
        s.streak[id] += 1;
        if (s.streak[id] >= STREAK_MIN) bonus = STREAK_BONUS;
        gain = base + bonus;
      } else {
        s.streak[id] = 0;
      }
      s.scores[id] += gain;
      if (mode === 'teams' && s.team[id] != null) s.teamScore[s.team[id]] += gain;
      gains.push({ id, correct, answered: !!a, gain, base, bonus, streak: s.streak[id] });
    }
    s.cur.reveal = { correctIdx: q.correctIdx, counts, gains };
    s.phase = 'reveal';
    setTimer(T.reveal, next);
    ctx.push();
  }

  function finish() {
    clearTimer();
    s.phase = 'over';
    s.cur = null;
    ctx.push();
  }

  // ───────── أفعال اللاعبين ─────────
  function handle(pid, action, data) {
    if (!s) return fail('اللعبة ما بدات.');
    if (!s.players.includes(pid)) return fail('أنت مش في هذه اللعبة.');
    const isHost = room.hostId === pid;

    switch (action) {
      case 'config': {
        if (s.phase !== 'setup') return fail('مش وقتها.');
        if (!isHost) return fail('برك صاحب الغرفة يختار عدد الأسئلة.');
        const n = Number(data && data.count);
        if (!COUNTS.includes(n)) return fail('عدد غير صالح.');
        count = n;
        ctx.push();
        return ok();
      }
      case 'mode': {
        if (s.phase !== 'setup') return fail('مش وقتها.');
        if (!isHost) return fail('برك صاحب الغرفة يختار الأسلوب.');
        if (!data || !['solo', 'teams'].includes(data.mode)) return fail('أسلوب غير صالح.');
        mode = data.mode;
        ctx.push();
        return ok();
      }
      case 'cats': {
        if (s.phase !== 'setup') return fail('مش وقتها.');
        if (!isHost) return fail('برك صاحب الغرفة يختار الفئات.');
        const list = data && data.cats;
        if (!Array.isArray(list) || list.length > ALL_CATS.length || !list.every((c) => ALL_CATS.includes(c))) return fail('فئات غير صالحة.');
        cats = [...new Set(list)];
        if (cats.length === ALL_CATS.length) cats = [];
        ctx.push();
        return ok();
      }
      case 'team': {
        if (s.phase !== 'setup') return fail('مش وقتها.');
        const t = Number(data && data.team);
        if (t !== 0 && t !== 1) return fail('فريق غير صالح.');
        s.team[pid] = t;
        ctx.push();
        return ok();
      }
      case 'shuffle': {
        if (s.phase !== 'setup') return fail('مش وقتها.');
        if (!isHost) return fail('برك صاحب الغرفة.');
        autoTeams();
        ctx.push();
        return ok();
      }
      case 'begin': {
        if (s.phase !== 'setup') return fail('مش وقتها.');
        if (!isHost) return fail('برك صاحب الغرفة يبدأ.');
        if (s.players.length < MIN_PLAYERS) return fail('تحتاجو لاعبين اثنين على الأقل.');
        if (mode === 'teams') {
          const [a, b] = teamSizes();
          if (!a || !b) return fail('لازم لاعب واحد على الأقل في كل فريق.');
        }
        begin();
        return ok();
      }
      case 'answer': {
        if (s.phase !== 'question') return fail('مش وقت الإجابة.');
        if (pid in s.cur.answers) return fail('جاوبت ديجا، ما تقدرش تبدّل.');
        const idx = Number(data && data.idx);
        if (!Number.isInteger(idx) || idx < 0 || idx > 3) return fail('اختيار غير صالح.');
        s.cur.answers[pid] = { idx, ms: Date.now() - s.cur.startedAt };
        checkAllAnswered();
        return ok();
      }
      case 'again': {
        if (s.phase !== 'over') return fail('اللعبة ما خلصتش.');
        if (!isHost) return fail('برك صاحب الغرفة.');
        startSetup();
        return ok();
      }
      case 'end': {
        if (!isHost) return fail('برك صاحب الغرفة.');
        ctx.end('رجعنا للغرفة.');
        return ok();
      }
      default:
        return fail('أمر غير معروف.');
    }
  }

  // ───────── خروج لاعب / انقطاع ─────────
  function onPlayerRemoved(id) {
    if (!s || !s.players.includes(id)) return;
    s.players = s.players.filter((x) => x !== id);
    delete s.scores[id];
    delete s.streak[id];
    delete s.team[id];
    if (s.cur) delete s.cur.answers[id];
    if (s.players.length < MIN_PLAYERS) return ctx.end('خرجو لاعبين وما بقاوش بزاف، رجعنا للغرفة.');
    if (s.phase === 'question') return checkAllAnswered();
    if (s.phase === 'reveal' && s.cur.reveal) {
      s.cur.reveal.gains = s.cur.reveal.gains.filter((g) => g.id !== id);
    }
    ctx.push();
  }

  function onConnectionChange() {
    if (!s) return;
    if (s.phase === 'question') return checkAllAnswered();
    ctx.push();
  }

  // ───────── ما يشوفه كل لاعب ─────────
  function ranking() {
    const list = s.players.map((id) => ({ id, score: s.scores[id] }));
    list.sort((a, b) => b.score - a.score);
    return list.map((p) => ({ ...p, rank: 1 + list.filter((o) => o.score > p.score).length }));
  }

  function view(pid) {
    const rank = {};
    ranking().forEach((r) => { rank[r.id] = r.rank; });
    const answers = s.cur ? s.cur.answers : {};
    const v = {
      game: 'quiz',
      phase: s.phase,
      you: { id: pid, isHost: room.hostId === pid, inGame: s.players.includes(pid) },
      config: { count, mode, cats },
      allCats: ALL_CATS.map((c) => ({ name: c, n: BANK.filter((q) => q.cat === c).length })),
      counts: COUNTS,
      minPlayers: MIN_PLAYERS,
      qNo: Math.max(0, s.qIdx + 1),
      total: s.questions.length || count,
      players: s.players
        .map((id) => ({
          id, name: s.names[id], score: s.scores[id], rank: rank[id],
          connected: isConn(id),
          answered: s.phase === 'question' && id in answers, // برك هل جاوب
          streak: s.streak[id],
          team: mode === 'teams' ? s.team[id] : null,
        }))
        .sort((a, b) => b.score - a.score),
      teams: mode === 'teams'
        ? [0, 1].map((t) => ({ id: t, name: TEAM_NAMES[t], score: s.teamScore[t], size: s.players.filter((id) => s.team[id] === t).length }))
        : null,
      remainingMs: s.deadline ? Math.max(0, s.deadline - Date.now()) : 0,
    };

    if ((s.phase === 'question' || s.phase === 'reveal') && s.cur) {
      v.q = { cat: s.cur.q.cat, text: s.cur.q.text, options: s.cur.q.options };
      v.myAnswer = pid in answers ? answers[pid].idx : null;
      v.answeredCount = Object.keys(answers).length;
      v.needCount = s.players.length;
    }
    if (s.phase === 'reveal' && s.cur && s.cur.reveal) {
      const r = s.cur.reveal;
      v.reveal = {
        correctIdx: r.correctIdx,
        counts: r.counts,
        gains: r.gains,
        mine: r.gains.find((g) => g.id === pid) || null,
        last: s.qIdx + 1 >= s.questions.length,
      };
    }
    return v;
  }

  function destroy() { clearTimeout(timer); timer = null; s = null; }

  return { start: startSetup, handle, view, onPlayerRemoved, onConnectionChange, destroy };
}

module.exports = { create, MIN_PLAYERS, COUNTS };
