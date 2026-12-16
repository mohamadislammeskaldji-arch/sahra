// برا السالفة — منطق اللعبة على الخادم.
// الخادم هو الحَكَم: الكلمة السرية ودور كل لاعب ما يوصلو إلا للي يحق له يشوفهم.
const CATEGORIES = require('./barra-words');

const MIN_PLAYERS = 3;
const CLUE_ROUNDS = 2; // كل لاعب يعطي تلميحين
const T = { reveal: 40000, clue: 30000, vote: 60000, guess: 30000 };

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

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

const fail = (error) => ({ ok: false, error });
const ok = () => ({ ok: true });

function create(ctx) {
  const room = ctx.room;
  const scores = {};
  const used = new Set();
  let roundNo = 0;
  let s = null; // حالة الجولة الحالية
  let timer = null;

  const player = (id) => room.players.find((p) => p.id === id);
  const isConnected = (id) => { const p = player(id); return !!p && p.connected; };

  function setTimer(ms, fn) {
    clearTimeout(timer);
    s.deadline = Date.now() + ms;
    timer = setTimeout(fn, ms);
  }
  function clearTimer() {
    clearTimeout(timer);
    timer = null;
    if (s) s.deadline = 0;
  }

  // ───────── الجولة ─────────
  function buildPool() {
    const pool = [];
    for (const c of CATEGORIES) for (const w of c.words) if (!used.has(c.cat + '|' + w)) pool.push({ cat: c.cat, word: w });
    return pool;
  }

  function startRound() {
    const ids = room.players.map((p) => p.id);
    if (ids.length < MIN_PLAYERS) return ctx.end('عدد اللاعبين قليل، رجعنا للغرفة.');
    ids.forEach((id) => { if (!(id in scores)) scores[id] = 0; });

    let pool = buildPool();
    if (!pool.length) { used.clear(); pool = buildPool(); }
    const choice = pick(pool);
    used.add(choice.cat + '|' + choice.word);

    const names = {};
    room.players.forEach((p) => { names[p.id] = p.name; });

    roundNo += 1;
    s = {
      phase: 'reveal',
      participants: ids,
      names,
      category: choice.cat,
      word: choice.word,
      outsiderId: pick(ids),
      ready: new Set(),
      queue: [],
      turnIdx: 0,
      clues: [],
      votes: {},
      accused: null,
      guess: null,
      result: null,
      deadline: 0,
    };
    setTimer(T.reveal, startClues);
    ctx.push();
  }

  function checkReady() {
    const need = s.participants.filter(isConnected);
    if (need.length && need.every((id) => s.ready.has(id))) startClues();
    else ctx.push();
  }

  function startClues() {
    if (!s || s.phase !== 'reveal') return;
    const order = shuffle(s.participants);
    s.queue = [];
    for (let r = 0; r < CLUE_ROUNDS; r++) s.queue.push(...order);
    s.turnIdx = 0;
    s.phase = 'clues';
    beginTurn();
  }

  function beginTurn() {
    // نتخطّى اللي منقطعين
    while (s.turnIdx < s.queue.length && !isConnected(s.queue[s.turnIdx])) {
      s.clues.push({ playerId: s.queue[s.turnIdx], text: null });
      s.turnIdx += 1;
    }
    if (s.turnIdx >= s.queue.length) return startVote();
    setTimer(T.clue, () => {
      s.clues.push({ playerId: s.queue[s.turnIdx], text: null });
      s.turnIdx += 1;
      beginTurn();
    });
    ctx.push();
  }

  function startVote() {
    s.phase = 'vote';
    s.votes = {};
    setTimer(T.vote, resolveVotes);
    ctx.push();
  }

  function checkVotes() {
    const need = s.participants.filter(isConnected);
    if (need.length && need.every((id) => id in s.votes)) resolveVotes();
    else ctx.push();
  }

  function resolveVotes() {
    if (!s || s.phase !== 'vote') return;
    const tally = {};
    for (const t of Object.values(s.votes)) tally[t] = (tally[t] || 0) + 1;
    const max = Math.max(0, ...Object.values(tally));
    const top = Object.keys(tally).filter((k) => tally[k] === max);
    s.accused = max > 0 && top.length === 1 ? top[0] : null; // تعادل = ما قبضوش على حتى واحد

    if (s.accused === s.outsiderId && isConnected(s.outsiderId)) {
      s.phase = 'guess';
      setTimer(T.guess, () => finish(null));
      ctx.push();
      return;
    }
    finish(null);
  }

  function finish(guessText) {
    clearTimer();
    const caught = s.accused === s.outsiderId;
    const guessCorrect = caught && guessText != null && normalize(guessText) === normalize(s.word);
    s.guess = guessText;

    const gain = {};
    s.participants.forEach((id) => { gain[id] = 0; });
    let winner;
    if (!caught) {
      winner = 'outsider';
      gain[s.outsiderId] = 3;
    } else if (guessCorrect) {
      winner = 'outsider';
      gain[s.outsiderId] = 2;
    } else {
      winner = 'citizens';
      s.participants.forEach((id) => { if (id !== s.outsiderId) gain[id] = 2; });
    }
    for (const id of Object.keys(gain)) scores[id] = (scores[id] || 0) + gain[id];

    s.result = {
      cancelled: false,
      winner,
      caught,
      guess: guessText,
      guessCorrect,
      gain,
      votes: Object.entries(s.votes).map(([voter, target]) => ({ voter, target })),
    };
    s.phase = 'result';
    ctx.push();
  }

  function cancelRound(message) {
    clearTimer();
    s.result = { cancelled: true, message, gain: {}, votes: [] };
    s.phase = 'result';
    ctx.push();
  }

  // ───────── أفعال اللاعبين ─────────
  function handle(pid, action, data) {
    if (!s) return fail('اللعبة ما بدات.');
    const inRound = s.participants.includes(pid);

    switch (action) {
      case 'ready': {
        if (s.phase !== 'reveal' || !inRound) return fail('مش وقتها.');
        s.ready.add(pid);
        checkReady();
        return ok();
      }
      case 'clue': {
        if (s.phase !== 'clues' || s.queue[s.turnIdx] !== pid) return fail('مش دورك.');
        const t = cleanText(data && data.text, 24);
        if (!t) return fail('اكتب تلميح من 1 إلى 24 حرف.');
        if (pid !== s.outsiderId && normalize(t) === normalize(s.word)) return fail('ما تقولش الكلمة نفسها! عطي تلميح.');
        s.clues.push({ playerId: pid, text: t });
        s.turnIdx += 1;
        beginTurn();
        return ok();
      }
      case 'vote': {
        if (s.phase !== 'vote' || !inRound) return fail('مش وقت التصويت.');
        const target = data && data.target;
        if (!s.participants.includes(target) || target === pid) return fail('اختيار غير صالح.');
        s.votes[pid] = target;
        checkVotes();
        return ok();
      }
      case 'guess': {
        if (s.phase !== 'guess' || pid !== s.outsiderId) return fail('مش دورك.');
        const t = cleanText(data && data.text, 40);
        if (!t) return fail('اكتب تخمينك.');
        finish(t);
        return ok();
      }
      case 'next': {
        if (s.phase !== 'result') return fail('الجولة ما خلصتش.');
        if (room.hostId !== pid) return fail('برك صاحب الغرفة يبدأ جولة جديدة.');
        startRound();
        return ok();
      }
      case 'end': {
        if (room.hostId !== pid) return fail('برك صاحب الغرفة يوقف اللعبة.');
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
    if (s.phase === 'result') return ctx.push();
    if (id === s.outsiderId) return cancelRound('اللي «برا السالفة» خرج، الجولة ما تحسبش.');

    delete s.votes[id];
    for (const v of Object.keys(s.votes)) if (s.votes[v] === id) delete s.votes[v];
    s.ready.delete(id);

    if (s.phase === 'clues') {
      const current = s.queue[s.turnIdx];
      const before = s.queue.slice(0, s.turnIdx).filter((x) => x === id).length;
      s.queue = s.queue.filter((x) => x !== id);
      s.turnIdx -= before;
      if (current === id) beginTurn();
      else ctx.push();
    } else if (s.phase === 'reveal') checkReady();
    else if (s.phase === 'vote') checkVotes();
    else ctx.push();
  }

  function onConnectionChange() {
    if (!s) return;
    if (s.phase === 'reveal') checkReady();
    else if (s.phase === 'vote') checkVotes();
    else ctx.push();
  }

  // ───────── ما يشوفه كل لاعب ─────────
  function view(pid) {
    const inRound = s.participants.includes(pid);
    const isOutsider = inRound && pid === s.outsiderId;
    const exposed = s.phase === 'guess' || s.phase === 'result';
    return {
      game: 'barra',
      phase: s.phase,
      round: roundNo,
      category: s.category,
      you: {
        id: pid,
        isHost: room.hostId === pid,
        inRound,
        isOutsider,
        // الكلمة: للمواطنين دايماً، وللكل في النتيجة. أما «برا السالفة» فما يشوفهاش قبل.
        word: s.phase === 'result' || (inRound && !isOutsider) ? s.word : null,
      },
      names: s.names,
      players: s.participants.map((id) => ({
        id,
        name: s.names[id],
        connected: isConnected(id),
        score: scores[id] || 0,
        ready: s.ready.has(id),
        voted: id in s.votes,
      })),
      turn: s.phase === 'clues' ? { playerId: s.queue[s.turnIdx], index: s.turnIdx, total: s.queue.length } : null,
      clues: s.clues,
      myVote: s.votes[pid] || null,
      outsiderId: exposed ? s.outsiderId : null,
      accused: exposed ? s.accused : null,
      result: s.phase === 'result' ? s.result : null,
      remainingMs: s.deadline ? Math.max(0, s.deadline - Date.now()) : 0,
    };
  }

  function destroy() {
    clearTimeout(timer);
    timer = null;
    s = null;
  }

  return { start: startRound, handle, view, onPlayerRemoved, onConnectionChange, destroy };
}

module.exports = { create, MIN_PLAYERS };
