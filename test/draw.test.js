// اختبار «ارسم وخمّن» بلاعبين حقيقيين عبر Socket.IO (مؤقّتات سريعة)
process.env.SAHRA_FAST = '1'; global.__t0 = Date.now();
const assert = require('assert');
const { io: Client } = require('socket.io-client');
const { server, io } = require('../server');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const call = (s, ev, data) => new Promise((res) => s.emit(ev, data, res));

async function waitFor(fn, ms = 6000, label = 'condition') {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('timeout waiting for ' + label);
    await wait(15);
  }
}

function mk(port) {
  return new Promise((res) => {
    const sock = Client(`http://localhost:${port}`, { transports: ['websocket'], forceNew: true });
    const p = { sock, st: null, states: [], ev: [], ended: null };
    sock.on('game:state', (s) => { p.st = s; p.states.push(s); });
    sock.on('game:event', (e) => p.ev.push(e));
    sock.on('game:ended', (m) => { p.ended = m; });
    sock.on('connect', () => res(p));
  });
}
const act = (p, action, data) => call(p.sock, 'game:action', { action, data });

async function makeRoom(port, n, tag) {
  const P = [];
  const ids = [];
  for (let i = 0; i < n; i++) { P.push(await mk(port)); ids.push(`${tag}-player-${i}-xxxx`); }
  const names = ['أمين', 'كريم', 'سارة', 'ليلى', 'يوسف'];
  let r = await call(P[0].sock, 'room:create', { name: names[0], playerId: ids[0] });
  const code = r.room.code;
  for (let i = 1; i < n; i++) {
    r = await call(P[i].sock, 'room:join', { code, name: names[i], playerId: ids[i] });
    assert(r.ok, 'join');
  }
  await call(P[0].sock, 'room:selectGame', { game: 'draw' });
  return { P, ids, names, code };
}

(async () => {
  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;

  // ═══════════ الغرفة A: 3 لاعبين، 6 أدوار (كل واحد يرسم مرتين) ═══════════
  const { P, ids, names, code } = await makeRoom(port, 3, 'A');
  let r = await call(P[1].sock, 'room:start', {});
  assert(!r.ok, 'non-host cannot start');
  r = await call(P[0].sock, 'room:start', {});
  assert(r.ok, 'host starts draw: ' + JSON.stringify(r));

  let turnNo = 0;

  async function playTurn(mode, { reconnect = false } = {}) {
    turnNo += 1;
    // ── مرحلة الاختيار
    const drawer = await waitFor(() => P.find((p) => p.st && p.st.phase === 'choose' && p.st.you.isDrawer && p.st.turn === turnNo), 6000, 'choose turn ' + turnNo);
    const guessers = P.filter((p) => p !== drawer);
    await waitFor(() => guessers.every((g) => g.st && g.st.phase === 'choose' && g.st.turn === turnNo), 2000, 'guessers choose');
    const opts = drawer.st.options;
    assert.equal(opts.length, 3, 'drawer gets 3 options');
    assert.equal(new Set(opts).size, 3, 'distinct options');
    for (const g of guessers) {
      assert.equal(g.st.options, null, 'guesser never sees options');
      assert.equal(g.st.word, null);
      const js = JSON.stringify(g.st);
      for (const o of opts) assert(!js.includes(o), 'options absent from guesser payload');
    }
    const marks = guessers.map((g) => g.states.length - 1);
    r = await act(guessers[0], 'pick', { index: 0 });
    assert(!r.ok, 'non-drawer cannot pick');

    // ── اختيار الكلمة
    if (mode === 'autopick') {
      // نخلي الوقت ينتهي: لازم تتختار كلمة عشوائياً
      await waitFor(() => drawer.st.phase === 'drawing' && drawer.st.turn === turnNo, 3000, 'auto pick');
      assert(opts.includes(drawer.st.word), 'auto-picked word is one of the options');
    } else {
      r = await act(drawer, 'pick', { index: 7 });
      assert(!r.ok, 'bad option index rejected');
      r = await act(drawer, 'pick', { index: 0 });
      assert(r.ok, 'pick ok');
    }
    await waitFor(() => P.every((p) => p.st.phase === 'drawing' && p.st.turn === turnNo), 2000, 'drawing');
    const word = drawer.st.word;
    assert(word && opts.includes(word), 'drawer sees chosen word');
    for (const g of guessers) {
      const js = JSON.stringify(g.st);
      assert(!js.includes(word), 'word hidden from guesser in drawing: ' + word);
      assert.equal(g.st.word, null);
      assert.equal(g.st.options, null);
      assert(Array.isArray(g.st.mask) && g.st.mask.length === Array.from(word).length, 'mask has one slot per char');
      assert(g.st.mask.every((c) => c === '_' || c === ' '), 'no letters revealed at the start');
    }
    assert.equal(drawer.st.mask, null, 'drawer has no mask');

    if (mode === 'nobody') {
      await waitFor(() => P.every((p) => p.st.phase === 'roundEnd'), 16000, 'timer ends the turn');
      assert.equal(drawer.st.result.word, word);
      assert.deepEqual(drawer.st.result.gain, {}, 'nobody scored');
      assert.equal(drawer.st.result.solvers.length, 0);
      // التلميحات: اتكشفو حرفين قبل ما يخلص الوقت (على الأقل حرف إذا الكلمة قصيرة)
      const drawingStates = guessers[0].states.filter((s) => s.turn === turnNo && s.phase === 'drawing');
      const shown = Math.max(...drawingStates.map((s) => s.mask.filter((c) => c !== '_' && c !== ' ').length));
      const maxHints = Math.min(2, Math.max(0, Array.from(word).filter((c) => c !== ' ').length - 1));
      assert.equal(shown, maxHints, 'hints revealed progressively');
      return { drawer, word };
    }

    // ── رفض الرسم من غير الرسّام + تحقق من المدخلات
    for (const g of guessers) {
      assert(!(await act(g, 'stroke', { id: 'abc', color: '#1a1a1a', size: 1, pts: [0.1, 0.1] })).ok, 'guesser cannot stroke');
      assert(!(await act(g, 'clear', {})).ok, 'guesser cannot clear');
      assert(!(await act(g, 'undo', {})).ok, 'guesser cannot undo');
    }
    assert(!(await act(drawer, 'stroke', { id: 'abc', color: 'red', size: 1, pts: [0.1, 0.1] })).ok, 'bad color');
    assert(!(await act(drawer, 'stroke', { id: 'abc', color: '#1a1a1a', size: 5, pts: [0.1, 0.1] })).ok, 'bad size');
    assert(!(await act(drawer, 'stroke', { id: 'a b!', color: '#1a1a1a', size: 1, pts: [0.1, 0.1] })).ok, 'bad id');
    assert(!(await act(drawer, 'stroke', { id: 'abc', color: '#1a1a1a', size: 1, pts: [0.1, 0.1, 0.3] })).ok, 'odd pts');
    assert(!(await act(drawer, 'stroke', { id: 'abc', color: '#1a1a1a', size: 1, pts: new Array(202).fill(0.5) })).ok, 'batch too long');
    assert(!(await act(drawer, 'stroke', { id: 'abc', color: '#1a1a1a', size: 1, pts: [0.1, 'x'] })).ok, 'non-number');
    assert(!(await act(drawer, 'stroke', { id: 'abc', color: '#1a1a1a', size: 1, pts: [0.1, NaN] })).ok, 'NaN');

    // ── رسم حقيقي: يوصل للمخمّنين فوراً، وما يرجعش للرسّام
    const evBefore = guessers.map((g) => g.ev.length);
    const drawerEvBefore = drawer.ev.length;
    r = await act(drawer, 'stroke', { id: 'st1', color: '#e53935', size: 1, pts: [0.1, 0.1, 0.2, 0.2, 0.3, 0.1] });
    assert(r.ok, 'stroke ok');
    r = await act(drawer, 'stroke', { id: 'st1', color: '#e53935', size: 1, pts: [0.5, 0.5] });
    assert(r.ok, 'stroke append ok');
    r = await act(drawer, 'stroke', { id: 'st2', color: 'eraser', size: 2, pts: [0.9, 0.9, 1.7, -3] });
    assert(r.ok, 'eraser stroke ok (clamped)');
    await wait(60);
    guessers.forEach((g, i) => {
      const evs = g.ev.slice(evBefore[i]).filter((e) => e.event === 'stroke');
      assert.equal(evs.length, 3, 'guesser got 3 stroke events');
      assert.deepEqual(evs[0].payload.pts, [0.1, 0.1, 0.2, 0.2, 0.3, 0.1]);
      assert.deepEqual(evs[2].payload.pts, [0.9, 0.9, 1, 0], 'coords clamped to 0..1');
      assert(!JSON.stringify(g.ev).includes(word), 'word absent from events');
    });
    assert.equal(drawer.ev.length, drawerEvBefore, 'no echo to drawer');
    r = await act(drawer, 'undo', {});
    assert(r.ok);
    await wait(40);
    assert(guessers.every((g) => g.ev.some((e) => e.event === 'undo')), 'undo broadcast');
    r = await act(drawer, 'stroke', { id: 'st3', color: '#1e88e5', size: 0, pts: [0.4, 0.4, 0.6, 0.6] });
    assert(r.ok);
    r = await act(guessers[0], 'guess', { text: 'x' });
    assert(r.ok, 'wrong guess accepted as a guess');
    await wait(300); // ما نخلوش rate-limit يتدخل
    await waitFor(() => P.every((p) => p.st.guesses.some((x) => x.text === 'x' && !x.correct)), 1000, 'wrong guess visible');
    assert(!(await act(drawer, 'guess', { text: word })).ok, 'drawer cannot guess');

    // ── التخمين
    const [g1, g2] = guessers;
    const variant = (w) => (/^ال/.test(w) ? w : 'ال' + w);
    r = await act(g1, 'guess', { text: variant(word) + '  ' });
    assert(r.ok, 'correct guess (with ال prefix + spaces)');
    await wait(300);
    r = await act(g1, 'guess', { text: word });
    assert(!r.ok, 'cannot guess twice');
    await waitFor(() => P.every((p) => p.st.guesses.some((x) => x.pid === g1.st.you.id && x.correct)), 1000, 'correct visible');
    // التخمين الصحيح ما يظهرش نصه
    for (const p of P) {
      const c = p.st.guesses.find((x) => x.correct);
      assert.equal(c.text, null, 'correct guess text hidden');
      if (p !== drawer) assert.equal(p.st.word, null, 'word still hidden');
    }
    assert(g1.st.you.solved && g1.st.players.find((x) => x.id === g1.st.you.id).solved);
    assert.equal(g1.st.phase, 'drawing', 'turn continues until everyone guessed');

    let guesser2 = g2;
    if (reconnect) {
      // انقطاع + رجوع بنفس الهوية: يستلم الرسم كامل والكلمة مخفية
      const idx = P.indexOf(g2);
      g2.sock.close();
      await waitFor(() => drawer.st.players.find((x) => x.id === ids[idx]).connected === false, 2000, 'offline shown');
      const n2 = await mk(port);
      r = await call(n2.sock, 'room:join', { code, name: names[idx], playerId: ids[idx] });
      assert(r.ok, 'rejoin');
      await waitFor(() => n2.st && n2.st.phase === 'drawing', 2000, 'state after rejoin');
      assert.equal(n2.st.strokes.length, 2, 'rejoined player gets the drawing (st1 + st3, st2 undone)');
      assert.equal(n2.st.word, null, 'word hidden after rejoin');
      assert(!JSON.stringify(n2.st).includes(word));
      P[idx] = n2;
      guesser2 = n2;
    }
    r = await act(guesser2, 'guess', { text: word });
    assert(r.ok, 'second correct guess');

    // ── الدور خلص (الكل خمّنو)
    await waitFor(() => P.every((p) => p.st.phase === 'roundEnd' && p.st.turn === turnNo), 2000, 'early end');
    const res = drawer.st.result;
    assert.equal(res.word, word);
    assert(!res.cancelled);
    assert.deepEqual(res.solvers, [g1.st.you.id, guesser2.st.you.id], 'solver order');
    assert.equal(res.gain[drawer.st.you.id], 100, 'drawer: 50 per solver');
    const a1 = res.gain[g1.st.you.id];
    const a2 = res.gain[guesser2.st.you.id];
    assert(a1 >= 120 && a1 <= 220, 'first solver 100+time+20, got ' + a1);
    assert(a2 >= 100 && a2 <= 200, 'second solver 100+time, got ' + a2);
    assert(a1 > a2, 'first solver earns more');
    for (const p of P) {
      assert.equal(p.st.word, word, 'word revealed at the end of the turn');
      assert(p.st.strokes.length >= 1, 'drawing still visible at the end');
    }
    for (const g of [g1, guesser2]) {
      // ما تسرّبتش الكلمة في أي حالة قبل نهاية الدور
      const i = guessers.indexOf(g);
      if (i >= 0) {
        const early = g.states.slice(marks[i]).filter((s) => s.turn === turnNo && (s.phase === 'choose' || s.phase === 'drawing'));
        for (const s of early) assert(!JSON.stringify(s).includes(word), 'no leak before round end');
      }
    }
    return { drawer, word, gain: res.gain };
  }

  const scoreOf = (p, id) => p.st.players.find((x) => x.id === id).score;

  const t1 = await playTurn('normal');
  // الدور 2: ما خمّن حد، الوقت يخلص لوحده
  await playTurn('nobody');
  // الدور 3: الرسّام ما يختارش كلمة
  await playTurn('autopick');
  // الدور 4: مع انقطاع ورجوع لمخمّن
  await playTurn('normal', { reconnect: true });
  await playTurn('normal');
  await playTurn('normal');

  // ── نهاية اللعبة
  await waitFor(() => P.every((p) => p.st.phase === 'over'), 4000, 'game over');
  const total = P[0].st.players.reduce((n, p) => n + p.score, 0);
  assert(total > 0, 'scores accumulated');
  for (const p of P) {
    assert.equal(p.st.players.length, 3);
    assert.deepEqual(p.st.players.map((x) => x.score), P[0].st.players.map((x) => x.score), 'same scores everywhere');
  }
  assert.equal(P[0].st.word, null);
  r = await act(P[1], 'again', {});
  assert(!r.ok, 'non-host cannot restart');
  r = await act(P[0], 'again', {});
  assert(r.ok);
  await waitFor(() => P.every((p) => p.st.phase === 'choose' && p.st.turn === 1), 2000, 'restart');
  assert(P.every((p) => p.st.players.every((x) => x.score === 0)), 'scores reset');
  r = await act(P[0], 'end', {});
  assert(r.ok);
  await waitFor(() => P.every((p) => p.ended), 1500, 'game:ended');
  P.forEach((p) => p.sock.close());

  // ═══════════ الغرفة B: خروج لاعب أثناء الرسم ═══════════
  {
    const R = await makeRoom(port, 4, 'B');
    const Q = R.P;
    assert((await call(Q[0].sock, 'room:start', {})).ok);
    const drawer = await waitFor(() => Q.find((p) => p.st && p.st.phase === 'choose' && p.st.you.isDrawer), 3000, 'B choose');
    await act(drawer, 'pick', { index: 0 });
    await waitFor(() => Q.every((p) => p.st.phase === 'drawing'), 2000, 'B drawing');
    assert.equal(drawer.st.turn, 1);
    const others = Q.filter((p) => p !== drawer);
    // الرسّام يخرج → الدور يتلغى
    await call(drawer.sock, 'room:leave', {});
    await waitFor(() => others.every((p) => p.st.phase === 'roundEnd'), 2000, 'B cancelled');
    assert(others[0].st.result.cancelled, 'turn cancelled when the drawer leaves');
    assert.deepEqual(others[0].st.result.gain, {}, 'no points for a cancelled turn');
    assert.equal(others[0].st.players.length, 3, 'left player removed');
    // الدور الجاي يبدا بدون الرسّام اللي خرج
    await waitFor(() => others.every((p) => p.st.phase === 'choose'), 2000, 'B next turn');
    assert(others.every((p) => p.st.drawerId !== drawer.st.you.id), 'leaver never draws again');
    // خروج واحد آخر → ما بقاوش 3 → رجوع للغرفة
    await call(others[2].sock, 'room:leave', {});
    await waitFor(() => others[0].ended && others[1].ended, 2000, 'B game ended');
    Q.forEach((p) => p.sock.close());
  }

  // ═══════════ الغرفة C: انقطاع اتصال الرسّام ═══════════
  {
    const R = await makeRoom(port, 3, 'C');
    const Q = R.P;
    assert((await call(Q[0].sock, 'room:start', {})).ok);
    const drawer = await waitFor(() => Q.find((p) => p.st && p.st.phase === 'choose' && p.st.you.isDrawer), 3000, 'C choose');
    await act(drawer, 'pick', { index: 1 });
    await waitFor(() => Q.every((p) => p.st.phase === 'drawing'), 2000, 'C drawing');
    const others = Q.filter((p) => p !== drawer);
    drawer.sock.close(); // انقطاع (مش خروج)
    await waitFor(() => others.every((p) => p.st.phase === 'roundEnd'), 3000, 'C cancelled after disconnect');
    assert(others[0].st.result.cancelled, 'disconnected drawer turn is cancelled');
    Q.forEach((p) => p.sock.close());
  }

  console.log('✅ ارسم وخمّن: كل الاختبارات نجحت');
  io.close(); server.close();
  setTimeout(() => process.exit(0), 100);
})().catch((e) => { console.error('❌', e); process.exit(1); });
