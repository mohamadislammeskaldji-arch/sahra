// الجاسوس — الكل يعرف المكان إلا الجاسوس. الخادم هو الحَكَم: المكان ما يوصلش للجاسوس أبداً قبل النهاية.
const LOCATIONS = require('./spy-locations');

const MIN_PLAYERS = 3;
const TIMES = [5, 8, 10]; // دقائق
const FAST = !!process.env.SAHRA_FAST; // للاختبارات الآلية فقط
const T = FAST ? { guess: 1200, fastPlay: 2500 } : { guess: 25000 };

const pick = (a) => a[Math.floor(Math.random() * a.length)];
const fail = (error) => ({ ok: false, error });
const ok = () => ({ ok: true });

function create(ctx) {
  const room = ctx.room;
  let s = null;
  let timer = null;
  let minutes = 8;
  let scores = {};

  const isConn = (id) => { const p = room.players.find((x) => x.id === id); return !!p && p.connected; };
  const setTimer = (ms, fn) => { clearTimeout(timer); s.deadline = Date.now() + ms; timer = setTimeout(fn, ms); };
  const clearTimer = () => { clearTimeout(timer); timer = null; if (s) s.deadline = 0; };

  function startSetup() {
    clearTimer();
    const players = room.players.map((p) => p.id);
    const names = {};
    room.players.forEach((p) => { names[p.id] = p.name; });
    players.forEach((id) => { if (!(id in scores)) scores[id] = 0; });
    s = { phase: 'setup', players, names, spy: null, location: null, votes: {}, deadline: 0, result: null, round: (s ? s.round : 0) };
    ctx.push();
  }

  function begin() {
    s.phase = 'play';
    s.round += 1;
    s.spy = pick(s.players);
    s.location = pick(LOCATIONS);
    s.votes = {};
    s.result = null;
    setTimer(FAST ? T.fastPlay : minutes * 60 * 1000, () => finish('time'));
    ctx.push();
  }

  // reason: time | spyGuessRight | spyGuessWrong | caught | wrongAccuse | spyLeft
  function finish(reason, extra = {}) {
    clearTimer();
    const spyWins = ['time', 'spyGuessRight', 'wrongAccuse'].includes(reason) || (reason === 'caught' && extra.guessRight);
    if (reason === 'spyLeft') { /* القرية تربح بدون نقاط للجاسوس */ }
    for (const id of s.players) {
      if (id === s.spy) { if (spyWins) scores[id] = (scores[id] || 0) + 2; }
      else if (!spyWins) scores[id] = (scores[id] || 0) + 1;
    }
    s.result = { reason, spyWins, spy: s.spy, location: s.location, accused: extra.accused || null, guess: extra.guess || null };
    s.phase = 'over';
    ctx.push();
  }

  function tally() {
    const t = {};
    for (const [v, target] of Object.entries(s.votes)) if (s.players.includes(v) && s.players.includes(target)) t[target] = (t[target] || 0) + 1;
    return t;
  }

  function checkMajority() {
    const need = Math.floor(s.players.length / 2) + 1;
    const t = tally();
    const top = Object.keys(t).find((id) => t[id] >= need);
    if (!top) return ctx.push();
    if (top === s.spy) {
      s.phase = 'guess';
      s.accused = top;
      setTimer(T.guess, () => finish('caught', { accused: top, guessRight: false }));
      ctx.push();
    } else finish('wrongAccuse', { accused: top });
  }

  function handle(pid, action, data) {
    if (!s) return fail('اللعبة ما بدات.');
    if (!s.players.includes(pid)) return fail('أنت مش في هذه اللعبة.');
    const isHost = room.hostId === pid;
    switch (action) {
      case 'config': {
        if (s.phase !== 'setup') return fail('مش وقتها.');
        if (!isHost) return fail('برك صاحب الغرفة.');
        const m = Number(data && data.minutes);
        if (!TIMES.includes(m)) return fail('مدة غير صالحة.');
        minutes = m; ctx.push(); return ok();
      }
      case 'begin': {
        if (s.phase !== 'setup') return fail('مش وقتها.');
        if (!isHost) return fail('برك صاحب الغرفة يبدأ.');
        if (s.players.length < MIN_PLAYERS) return fail(`تحتاجو ${MIN_PLAYERS} لاعبين على الأقل.`);
        begin(); return ok();
      }
      case 'vote': {
        if (s.phase !== 'play') return fail('مش وقت التصويت.');
        const t = data && data.target;
        if (!t) { delete s.votes[pid]; ctx.push(); return ok(); }
        if (typeof t !== 'string' || !s.players.includes(t) || t === pid) return fail('اختيار غير صالح.');
        s.votes[pid] = t;
        checkMajority();
        return ok();
      }
      case 'spyGuess': {
        // الجاسوس يخمّن المكان: وقت اللعب (يكشف نفسه) ولا بعد ما انكشف
        if (pid !== s.spy) return fail('برك الجاسوس.');
        if (s.phase !== 'play' && s.phase !== 'guess') return fail('مش وقتها.');
        const g = data && data.location;
        if (!LOCATIONS.includes(g)) return fail('مكان غير معروف.');
        if (s.phase === 'guess') finish('caught', { accused: s.accused, guess: g, guessRight: g === s.location });
        else finish(g === s.location ? 'spyGuessRight' : 'spyGuessWrong', { guess: g });
        return ok();
      }
      case 'again': {
        if (s.phase !== 'over') return fail('الجولة ما خلصتش.');
        if (!isHost) return fail('برك صاحب الغرفة.');
        startSetup(); return ok();
      }
      case 'end': {
        if (!isHost) return fail('برك صاحب الغرفة.');
        ctx.end('رجعنا للغرفة.'); return ok();
      }
      default: return fail('أمر غير معروف.');
    }
  }

  function onPlayerRemoved(id) {
    if (!s || !s.players.includes(id)) return;
    const wasSpy = id === s.spy && s.phase !== 'setup' && s.phase !== 'over';
    s.players = s.players.filter((x) => x !== id);
    delete s.votes[id];
    for (const [v, t] of Object.entries(s.votes)) if (t === id) delete s.votes[v];
    delete scores[id];
    if (s.players.length < MIN_PLAYERS && s.phase !== 'over') return ctx.end('خرجو لاعبين وما بقاوش بزاف، رجعنا للغرفة.');
    if (wasSpy) return finish('spyLeft');
    if (s.phase === 'play') return checkMajority();
    ctx.push();
  }

  function onConnectionChange() { if (s) ctx.push(); }

  function view(pid) {
    const over = s.phase === 'over';
    const inGame = s.players.includes(pid);
    const isSpy = inGame && pid === s.spy && s.phase !== 'setup';
    const t = tally();
    const v = {
      game: 'spy',
      phase: s.phase,
      round: s.round,
      you: { id: pid, isHost: room.hostId === pid, inGame, isSpy },
      minutes, times: TIMES, minPlayers: MIN_PLAYERS,
      locations: LOCATIONS,
      players: s.players.map((id) => ({ id, name: s.names[id], connected: isConn(id), score: scores[id] || 0, votes: t[id] || 0, myVote: s.votes[pid] === id })),
      votesCast: Object.keys(s.votes).length,
      need: Math.floor(s.players.length / 2) + 1,
      remainingMs: s.deadline ? Math.max(0, s.deadline - Date.now()) : 0,
    };
    if ((s.phase === 'play' || s.phase === 'guess') && inGame && !isSpy) v.location = s.location;
    if (s.phase === 'guess') v.accused = s.accused;
    if (over) v.result = s.result; // يكشف الجاسوس والمكان في النهاية برك
    return v;
  }

  function destroy() { clearTimeout(timer); timer = null; s = null; }

  return { start: startSetup, handle, view, onPlayerRemoved, onConnectionChange, destroy };
}

module.exports = { create, MIN_PLAYERS };
