// اختبار «تحدي الأسئلة»: فحص بنك الأسئلة + لعبة كاملة بلاعبين حقيقيين عبر Socket.IO
process.env.SAHRA_FAST = '1'; // مؤقّتات قصيرة (سؤال 2 ثانية، كشف 0.5 ثانية)
const assert = require('assert');
const { io: Client } = require('socket.io-client');
const BANK = require('../games/quiz-questions');
const { server, io } = require('../server');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const call = (s, ev, data) => new Promise((res) => s.emit(ev, data, res));

function connect(port) {
  return new Promise((res) => {
    const s = Client(`http://localhost:${port}`, { transports: ['websocket'], forceNew: true });
    s.on('connect', () => res(s));
  });
}

// ───────── 1) بنك الأسئلة ─────────
function checkBank() {
  assert(BANK.length >= 150, 'at least 60 questions, got ' + BANK.length);
  const cats = {};
  const seen = new Set();
  for (const q of BANK) {
    assert(q.cat && q.q && q.answer, 'fields present: ' + JSON.stringify(q));
    assert(Array.isArray(q.wrong) && q.wrong.length === 3, 'exactly 3 wrong: ' + q.q);
    const all = [q.answer, ...q.wrong];
    assert(all.every((x) => typeof x === 'string' && x.trim()), 'non-empty options: ' + q.q);
    assert.equal(new Set(all).size, 4, 'four distinct options: ' + q.q);
    assert(!seen.has(q.q), 'duplicate question: ' + q.q);
    seen.add(q.q);
    cats[q.cat] = (cats[q.cat] || 0) + 1;
  }
  assert.equal(Object.keys(cats).length, 14, 'six categories: ' + JSON.stringify(cats));
  for (const [c, n] of Object.entries(cats)) assert(n >= 9, `category ${c} has only ${n}`);
  console.log('  بنك الأسئلة:', BANK.length, 'سؤال', JSON.stringify(cats));
}

// ───────── 2) اللعبة ─────────
(async () => {
  checkBank();

  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;
  const ids = { a: 'player-aaaaaaaa', b: 'player-bbbbbbbb', c: 'player-cccccccc' };
  const names = { a: 'أمين', b: 'كريم', c: 'سارة' };
  const all = [];

  async function makeRoom(keys) {
    const socks = {}, st = {}, events = {};
    for (const k of keys) {
      socks[k] = await connect(port); all.push(socks[k]);
      st[k] = null; events[k] = [];
      socks[k].on('game:state', (x) => { st[k] = x; });
      socks[k].on('game:ended', (x) => events[k].push(['ended', x]));
    }
    let r = await call(socks[keys[0]], 'room:create', { name: names[keys[0]], playerId: ids[keys[0]] });
    const code = r.room.code;
    for (const k of keys.slice(1)) {
      r = await call(socks[k], 'room:join', { code, name: names[k], playerId: ids[k] });
      assert(r.ok, 'join ' + k);
    }
    await call(socks[keys[0]], 'room:selectGame', { game: 'quiz' });
    r = await call(socks[keys[0]], 'room:start', {});
    assert(r.ok, 'start quiz: ' + JSON.stringify(r));
    return { socks, st, events, code };
  }

  async function until(st, k, pred, ms = 6000) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { if (st[k] && pred(st[k])) return st[k]; await wait(15); }
    throw new Error('timeout waiting state for ' + k + ' (last phase=' + (st[k] && st[k].phase) + ', q=' + (st[k] && st[k].qNo) + ')');
  }
  const correctOf = (state) => {
    const item = BANK.find((x) => x.q === state.q.text);
    assert(item, 'question comes from bank');
    return state.q.options.indexOf(item.answer);
  };

  // ═══════ لعبة كاملة بـ 3 لاعبين ═══════
  const R = await makeRoom(['a', 'b', 'c']);
  const { socks, st } = R;
  const act = (k, action, data) => call(socks[k], 'game:action', { action, data });

  await until(st, 'a', (s) => s.phase === 'setup');
  await until(st, 'b', (s) => s.phase === 'setup');
  assert.equal(st.a.config.count, 10, 'default 10 questions');
  assert.equal(st.b.q, undefined, 'no questions in setup');

  // صلاحيات الإعداد
  let r = await act('b', 'config', { count: 5 });
  assert(!r.ok, 'non-host cannot configure');
  r = await act('a', 'config', { count: 7 });
  assert(!r.ok, 'invalid count rejected');
  r = await act('a', 'config', { count: 5 });
  assert(r.ok);
  await wait(60);
  assert.equal(st.c.config.count, 5, 'everyone sees the configured count');
  r = await act('b', 'begin');
  assert(!r.ok, 'non-host cannot begin');
  r = await act('a', 'answer', { idx: 0 });
  assert(!r.ok, 'cannot answer in setup');
  r = await act('a', 'begin');
  assert(r.ok, 'begin ok');

  const asked1 = [];
  const total = { a: 0, b: 0, c: 0 };
  const streakBonuses = { a: [], b: [], c: [] };

  // خطة الإجابات لكل سؤال: [a, b, c] — 'ok' صحيحة فوراً، 'late' صحيحة بعد تأخير، 'bad' خاطئة، 'none' بلا جواب
  const plan = [
    { a: 'ok', b: 'late', c: 'bad' },   // Q1: إنهاء مبكر
    { a: 'ok', b: 'ok', c: 'none' },    // Q2: انتهاء الوقت
    { a: 'ok', b: 'ok', c: 'ok' },      // Q3: سلسلة 3 → +100 لـ a وb
    { a: 'bad', b: 'ok', c: 'bad' },    // Q4: a تنقطع سلسلته، b سلسلة 4
    { a: 'ok', b: 'ok', c: 'ok' },      // Q5
  ];
  const expectStreak = { a: [1, 2, 3, 0, 1], b: [1, 2, 3, 4, 5], c: [0, 0, 1, 0, 1] };

  for (let i = 0; i < plan.length; i++) {
    const qs = {};
    for (const k of ['a', 'b', 'c']) qs[k] = await until(st, k, (s) => s.phase === 'question' && s.qNo === i + 1);
    const t0 = Date.now();
    assert.equal(qs.a.total, 5);
    asked1.push(qs.a.q.text);

    // نفس الأسئلة ونفس ترتيب الخيارات عند الكل
    assert.deepStrictEqual(qs.a.q, qs.b.q, 'same question & option order for all');
    assert.deepStrictEqual(qs.a.q, qs.c.q);
    assert.equal(qs.a.q.options.length, 4);

    // ── عدم التسرب قبل الكشف
    for (const k of ['a', 'b', 'c']) {
      const raw = JSON.stringify(qs[k]);
      assert(!/correct/i.test(raw), 'no "correct" anywhere in question-phase payload');
      assert.equal(qs[k].reveal, undefined, 'no reveal block during question');
      assert.equal(qs[k].myAnswer, null);
      assert(qs[k].players.every((p) => p.answered === false), 'nobody answered yet');
      assert(qs[k].remainingMs > 0 && qs[k].remainingMs <= 2000, 'timer running');
    }
    const ci = correctOf(qs.a);
    const wrong = (ci + 1) % 4;

    const send = async (k, kind) => {
      if (kind === 'none') return null;
      const idx = kind === 'bad' ? wrong : ci;
      return act(k, 'answer', { idx });
    };

    r = await act('a', 'answer', { idx: 9 });
    assert(!r.ok, 'invalid index rejected');

    // a أولاً
    r = await send('a', plan[i].a); assert(r.ok);
    if (i === 0) {
      r = await act('a', 'answer', { idx: ci });
      assert(!r.ok, 'cannot answer twice');
      r = await act('a', 'answer', { idx: wrong });
      assert(!r.ok, 'cannot change answer');
    }
    // الباقي ما يشوفش شنو اختار a، برك أنه جاوب
    await wait(80);
    assert.equal(st.b.myAnswer, null);
    assert.equal(st.b.players.find((p) => p.id === ids.a).answered, true, 'others see that a answered');
    assert(!/"idx"|"choice"/.test(JSON.stringify(st.b)), 'no per-player choice leaked');
    assert.equal(st.a.myAnswer, plan[i].a === 'bad' ? wrong : ci, 'a sees own choice');

    if (plan[i].b === 'late') await wait(400);
    r = await send('b', plan[i].b); assert(r.ok);
    r = await send('c', plan[i].c); if (r) assert(r.ok);

    const rv = {};
    for (const k of ['a', 'b', 'c']) rv[k] = await until(st, k, (s) => s.phase === 'reveal' && s.qNo === i + 1);
    const elapsed = Date.now() - t0;

    if (i === 0) assert(elapsed < 1500, 'early finish when everyone answered (took ' + elapsed + 'ms)');
    if (i === 1) assert(elapsed >= 1700, 'waits for the timer when someone is silent (took ' + elapsed + 'ms)');

    // ── مرحلة الكشف
    assert.equal(rv.a.reveal.correctIdx, ci, 'reveal shows the right answer');
    const counts = rv.a.reveal.counts;
    assert.equal(counts.reduce((x, y) => x + y, 0), ['a', 'b', 'c'].filter((k) => plan[i][k] !== 'none').length, 'option counts add up');
    assert.equal(counts[ci], ['a', 'b', 'c'].filter((k) => plan[i][k] === 'ok' || plan[i][k] === 'late').length);
    assert(!/"voter"|"picked"/.test(JSON.stringify(rv.a.reveal)), 'counts only, no names per option');

    for (const k of ['a', 'b', 'c']) {
      const g = rv.a.reveal.gains.find((x) => x.id === ids[k]);
      const good = plan[i][k] === 'ok' || plan[i][k] === 'late';
      assert.equal(g.correct, good, `${k} correct flag Q${i + 1}`);
      assert.equal(g.answered, plan[i][k] !== 'none');
      if (good) {
        assert(g.base >= 500 && g.base <= 1000, 'base within 500..1000: ' + g.base);
        assert.equal(g.bonus, expectStreak[k][i] >= 3 ? 100 : 0, `streak bonus ${k} Q${i + 1}`);
        assert.equal(g.gain, g.base + g.bonus);
      } else {
        assert.equal(g.gain, 0);
        assert.equal(g.base, 0);
      }
      assert.equal(g.streak, expectStreak[k][i], `streak ${k} Q${i + 1}`);
      assert.deepStrictEqual(rv[k].reveal.mine, g, 'each player gets own result');
      total[k] += g.gain;
      streakBonuses[k].push(g.bonus);
    }
    if (i === 0) {
      const ga = rv.a.reveal.gains.find((x) => x.id === ids.a);
      const gb = rv.a.reveal.gains.find((x) => x.id === ids.b);
      assert(ga.base > gb.base, `faster answer scores more (${ga.base} vs ${gb.base})`);
      assert(ga.base >= 950, 'instant answer gets almost full speed bonus');
    }
    // الترتيب اللحظي مطابق للنقاط
    for (const k of ['a', 'b', 'c']) {
      assert.equal(rv.a.players.find((p) => p.id === ids[k]).score, total[k], `live score ${k}`);
    }
    assert.equal(rv.a.reveal.last, i === plan.length - 1);
    assert(rv.a.remainingMs > 0 && rv.a.remainingMs <= 500, 'reveal timer');
  }

  // ═══════ النهاية ═══════
  const over = await until(st, 'a', (s) => s.phase === 'over');
  await until(st, 'b', (s) => s.phase === 'over');
  assert.equal(over.q, undefined, 'no question in final screen');
  const byScore = ['a', 'b', 'c'].sort((x, y) => total[y] - total[x]);
  assert.deepStrictEqual(over.players.map((p) => p.id), byScore.map((k) => ids[k]), 'final ranking sorted by score');
  over.players.forEach((p, i) => {
    const sc = total[Object.keys(ids).find((k) => ids[k] === p.id)];
    assert.equal(p.score, sc);
    assert.equal(p.rank, 1 + over.players.filter((o) => o.score > sc).length, 'rank with ties');
  });
  assert(total.b > total.a && total.a > total.c, `expected b > a > c, got ${JSON.stringify(total)}`);
  assert.equal(new Set(asked1).size, 5, 'no repeated question in one game');

  // ═══════ إعادة اللعب ═══════
  r = await act('b', 'again'); assert(!r.ok, 'non-host cannot replay');
  r = await act('a', 'again'); assert(r.ok);
  await until(st, 'a', (s) => s.phase === 'setup');
  assert.equal(st.a.players.every((p) => p.score === 0), true, 'scores reset');
  assert.equal(st.a.config.count, 5, 'count kept');
  await act('a', 'begin');
  const asked2 = [];
  for (let i = 0; i < 5; i++) {
    const q = await until(st, 'a', (s) => s.phase === 'question' && s.qNo === i + 1);
    asked2.push(q.q.text);
    for (const k of ['a', 'b', 'c']) await act(k, 'answer', { idx: 0 });
    await until(st, 'a', (s) => s.phase === 'reveal' && s.qNo === i + 1);
  }
  await until(st, 'a', (s) => s.phase === 'over');
  assert(asked2.every((t) => !asked1.includes(t)), 'second game uses new questions');

  // ═══════ صاحب الغرفة يرجّع للغرفة ═══════
  r = await act('a', 'end'); assert(r.ok);
  await wait(100);
  assert(R.events.b.some((e) => e[0] === 'ended'), 'everyone returned to the lobby');

  // ═══════ لاعب منقطع ما يوقفش الإنهاء المبكر ═══════
  const D = await makeRoom(['a', 'b', 'c']);
  const actD = (k, action, data) => call(D.socks[k], 'game:action', { action, data });
  await actD('a', 'begin');
  const q1 = await until(D.st, 'a', (s) => s.phase === 'question');
  const t1 = Date.now();
  D.socks.c.close(); // انقطاع (اللاعب يبقى في الغرفة مهلة 90 ثانية)
  await wait(100);
  await actD('a', 'answer', { idx: 0 });
  await actD('b', 'answer', { idx: 1 });
  await until(D.st, 'a', (s) => s.phase === 'reveal');
  assert(Date.now() - t1 < 1500, 'disconnected player did not block early finish');
  const gC = D.st.a.reveal.gains.find((g) => g.id === ids.c);
  assert.equal(gC.answered, false);
  assert.equal(D.st.a.players.find((p) => p.id === ids.c).connected, false, 'shown as disconnected');
  assert.equal(correctOf(q1) >= 0, true);

  // ═══════ خروج لاعب أثناء السؤال ═══════
  const E = await makeRoom(['a', 'b', 'c']);
  const actE = (k, action, data) => call(E.socks[k], 'game:action', { action, data });
  await actE('a', 'begin');
  await until(E.st, 'a', (s) => s.phase === 'question');
  await actE('a', 'answer', { idx: 0 });
  await call(E.socks.c, 'room:leave', {});
  await until(E.st, 'a', (s) => s.players.length === 2);
  assert(!E.st.a.players.some((p) => p.id === ids.c), 'leaver removed from ranking immediately');
  // a جاوب، c خرج → b هو الوحيد اللي بقى. إذا جاوب نكملو للكشف فوراً
  const tE = Date.now();
  await actE('b', 'answer', { idx: 2 });
  await until(E.st, 'a', (s) => s.phase === 'reveal');
  assert(Date.now() - tE < 1200, 'leaver did not block the round');
  assert.equal(E.st.a.reveal.gains.length, 2);

  // خرج ثاني → أقل من لاعبين → رجوع للغرفة
  await call(E.socks.b, 'room:leave', {});
  await wait(150);
  assert(E.events.a.some((e) => e[0] === 'ended'), 'game ended when fewer than 2 players remain');

  // ═══════ اختيار الفئات ═══════
  {
    const K = await makeRoom(['a', 'b']);
    const actK = (k, action, data) => call(K.socks[k], 'game:action', { action, data });
    assert.equal(K.st.a.allCats.length, 14, 'all categories listed');
    assert(!(await actK('b', 'cats', { cats: ['علوم'] })).ok, 'non-host cannot pick categories');
    assert(!(await actK('a', 'cats', { cats: ['مش موجودة'] })).ok, 'unknown category rejected');
    assert((await actK('a', 'cats', { cats: ['علوم', 'رياضة'] })).ok);
    await actK('a', 'config', { count: 10 });
    await actK('a', 'begin');
    const seenCats = new Set();
    for (let i = 0; i < 10; i++) {
      const q = await until(K.st, 'a', (s) => s.phase === 'question' && s.qNo === i + 1);
      seenCats.add(BANK.find((x) => x.q === q.q.text).cat);
      await actK('a', 'answer', { idx: 0 }); await actK('b', 'answer', { idx: 0 });
      await until(K.st, 'a', (s) => s.phase === 'reveal' && s.qNo === i + 1);
    }
    assert.deepEqual([...seenCats].sort(), ['رياضة', 'علوم'].sort(), 'only chosen categories, both used');
    await actK('a', 'end');
    // خليط: 14 سؤال من «الكل» لازم تغطي فئات متنوعة
    const M = await makeRoom(['a', 'b']);
    const actM = (k, action, data) => call(M.socks[k], 'game:action', { action, data });
    await actM('a', 'config', { count: 15 }); await actM('a', 'begin');
    const mix = new Set();
    for (let i = 0; i < 15; i++) {
      const q = await until(M.st, 'a', (s) => s.phase === 'question' && s.qNo === i + 1);
      mix.add(BANK.find((x) => x.q === q.q.text).cat);
      await actM('a', 'answer', { idx: 0 }); await actM('b', 'answer', { idx: 0 });
      await until(M.st, 'a', (s) => s.phase === 'reveal' && s.qNo === i + 1);
    }
    assert(mix.size >= 12, 'a 15-question game spans many categories, got ' + mix.size);
    await actM('a', 'end');
  }

  // ═══════ وضع الفرق ═══════
  {
    const T = await makeRoom(['a', 'b', 'c']);
    const actT = (k, action, data) => call(T.socks[k], 'game:action', { action, data });
    assert.equal(T.st.a.config.mode, 'solo', 'default solo');
    assert.equal(T.st.a.teams, null);
    assert(!(await actT('b', 'mode', { mode: 'teams' })).ok, 'non-host cannot set mode');
    assert(!(await actT('a', 'mode', { mode: 'x' })).ok, 'bad mode');
    assert((await actT('a', 'mode', { mode: 'teams' })).ok);
    await until(T.st, 'c', (s) => s.config.mode === 'teams' && s.teams);
    const sizes = T.st.c.teams.map((x) => x.size);
    assert.equal(sizes[0] + sizes[1], 3, 'everyone assigned');
    assert(Math.abs(sizes[0] - sizes[1]) <= 1, 'balanced');
    // الكل في فريق واحد → ما يبداش
    for (const k of ['a', 'b', 'c']) assert((await actT(k, 'team', { team: 0 })).ok);
    assert(!(await actT('a', 'begin')).ok, 'cannot begin with an empty team');
    assert(!(await actT('a', 'team', { team: 5 })).ok, 'bad team');
    assert((await actT('c', 'team', { team: 1 })).ok);
    assert((await actT('a', 'shuffle')).ok);
    assert(!(await actT('b', 'shuffle')).ok, 'non-host cannot shuffle');
    await actT('b', 'team', { team: 0 }); await actT('a', 'team', { team: 0 }); await actT('c', 'team', { team: 1 });
    await until(T.st, 'a', (s) => s.teams && s.teams[0].size === 2 && s.teams[1].size === 1);
    assert((await actT('a', 'begin')).ok);
    const q = await until(T.st, 'a', (s) => s.phase === 'question');
    assert(q.teams && q.players.every((p) => p.team === 0 || p.team === 1));
    assert(!(await actT('a', 'team', { team: 1 })).ok, 'cannot switch teams mid-game');
    // الفريق 0 (a,b) يجاوبو صح، c يجاوب غلط
    const full = await new Promise((res) => { const qq = BANK.find((x) => x.q === q.q.text); res(q.q.options.indexOf(qq.answer)); });
    await actT('a', 'answer', { idx: full });
    await actT('b', 'answer', { idx: full });
    await actT('c', 'answer', { idx: (full + 1) % 4 });
    const rv = await until(T.st, 'a', (s) => s.phase === 'reveal');
    const sumT0 = rv.players.filter((p) => p.team === 0).reduce((n, p) => n + p.score, 0);
    assert(rv.teams[0].score > 0 && rv.teams[0].score === sumT0, 'team score = members sum');
    assert.equal(rv.teams[1].score, 0, 'wrong answer gives the other team nothing');
    assert(!JSON.stringify(q).includes('correctIdx'), 'no answer leak during the question');
    await actT('a', 'end');
  }

  console.log('✅ تحدي الأسئلة: كل الاختبارات نجحت');
  all.forEach((s) => s.close());
  io.close(); server.close();
  setTimeout(() => process.exit(0), 100);
})().catch((e) => { console.error('❌', e); process.exit(1); });
