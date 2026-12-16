// اختبار جولتين كاملتين من «برا السالفة» بين 3 لاعبين حقيقيين
const assert = require('assert');
const { io: Client } = require('socket.io-client');
const { server, io } = require('../server');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const call = (s, ev, data) => new Promise((res) => s.emit(ev, data, res));

function connect(port) {
  return new Promise((res) => {
    const s = Client(`http://localhost:${port}`, { transports: ['websocket'], forceNew: true });
    s.on('connect', () => res(s));
  });
}

(async () => {
  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;

  const ids = { a: 'player-aaaaaaaa', b: 'player-bbbbbbbb', c: 'player-cccccccc' };
  const socks = { a: await connect(port), b: await connect(port), c: await connect(port) };
  const st = {}; // آخر حالة وصلت لكل لاعب
  for (const k of Object.keys(socks)) socks[k].on('game:state', (s) => (st[k] = s));
  const act = (k, action, data) => call(socks[k], 'game:action', { action, data });

  let r = await call(socks.a, 'room:create', { name: 'أمين', playerId: ids.a });
  const code = r.room.code;
  await call(socks.b, 'room:join', { code, name: 'كريم', playerId: ids.b });
  await call(socks.c, 'room:join', { code, name: 'سارة', playerId: ids.c });

  await call(socks.a, 'room:selectGame', { game: 'barra' });
  r = await call(socks.b, 'room:start', {});
  assert(!r.ok, 'non-host cannot start');
  r = await call(socks.a, 'room:start', {});
  assert(r.ok, 'host starts barra: ' + JSON.stringify(r));
  await wait(100);

  async function playRound({ outsiderWins }) {
    // ── مرحلة الكشف: الدور السري ما يتسربش
    for (const k of ['a', 'b', 'c']) assert.equal(st[k].phase, 'reveal');
    const outsiders = ['a', 'b', 'c'].filter((k) => st[k].you.isOutsider);
    assert.equal(outsiders.length, 1, 'exactly one outsider');
    const out = outsiders[0];
    const cits = ['a', 'b', 'c'].filter((k) => k !== out);
    assert.equal(st[out].you.word, null, 'outsider never gets the word');
    for (const k of cits) assert(st[k].you.word, 'citizens get the word');
    const word = st[cits[0]].you.word;
    assert.equal(st[cits[0]].you.word, st[cits[1]].you.word, 'same word for citizens');
    for (const k of ['a', 'b', 'c']) {
      assert.equal(st[k].outsiderId, null, 'outsider identity hidden');
      assert(!JSON.stringify(st[k]).includes(ids[out] + '"isOutsider":true') || k === out);
    }
    // لا الكلمة ولا الهوية تظهر في حالة اللاعب الغريب
    assert(!JSON.stringify(st[out]).includes(word), 'word absent from outsider payload');

    // ── جاهزين
    r = await act('a', 'ready'); assert(r.ok);
    await act('b', 'ready');
    await act('c', 'ready');
    await wait(100);
    for (const k of ['a', 'b', 'c']) assert.equal(st[k].phase, 'clues');

    // ── التلميحات: 3 لاعبين × تلميحين = 6 أدوار
    let first = true;
    for (let i = 0; i < 6; i++) {
      const cur = st.a.turn.playerId;
      const k = Object.keys(ids).find((x) => ids[x] === cur);
      const other = Object.keys(ids).find((x) => x !== k);
      r = await act(other, 'clue', { text: 'تلميح' });
      assert(!r.ok, 'not your turn rejected');
      if (first && k !== out) {
        r = await act(k, 'clue', { text: word });
        assert(!r.ok && /الكلمة/.test(r.error), 'citizen cannot say the word');
      }
      first = false;
      r = await act(k, 'clue', { text: 'تلميح' + i });
      assert(r.ok, 'clue accepted');
      await wait(30);
    }
    for (const k of ['a', 'b', 'c']) assert.equal(st[k].phase, 'vote');
    assert.equal(st.a.clues.length, 6);

    // ── التصويت
    r = await act('a', 'vote', { target: ids.a });
    assert(!r.ok, 'cannot vote for yourself');
    const before = {};
    for (const k of ['a', 'b', 'c']) before[k] = st[k].players.find((p) => p.id === ids[k]).score;
    const target = outsiderWins ? ids[cits[0]] : ids[out];
    // الكل يصوّت على target (ومن هو target يصوّت على واحد آخر)
    for (const k of ['a', 'b', 'c']) {
      const t = ids[k] === target ? ids[Object.keys(ids).find((x) => x !== k)] : target;
      r = await act(k, 'vote', { target: t });
      assert(r.ok, 'vote ok');
      await wait(20);
    }
    await wait(80);

    if (outsiderWins) {
      // غلط في التصويت (أو تعادل) = برا السالفة يربح +3
      assert.equal(st.a.phase, 'result');
      assert.equal(st.a.result.winner, 'outsider');
      assert.equal(st.a.result.gain[ids[out]], 3);
    } else {
      assert.equal(st.a.phase, 'guess', 'caught → guess phase');
      assert.equal(st.a.outsiderId, ids[out], 'identity revealed after catch');
      r = await act(cits[0], 'guess', { text: word });
      assert(!r.ok, 'only outsider can guess');
      r = await act(out, 'guess', { text: 'شي حاجة غالطة' });
      assert(r.ok);
      await wait(80);
      assert.equal(st.a.phase, 'result');
      assert.equal(st.a.result.winner, 'citizens');
      for (const k of cits) assert.equal(st.a.result.gain[ids[k]], 2);
    }
    assert.equal(st.a.you.word, word, 'word revealed in result');
    for (const k of ['a', 'b', 'c']) {
      const me = st[k].players.find((p) => p.id === ids[k]);
      assert.equal(me.score, before[k] + st[k].result.gain[ids[k]], 'score applied');
    }
    return { out };
  }

  await playRound({ outsiderWins: false });

  // جولة جديدة: برك صاحب الغرفة
  r = await act('b', 'next'); assert(!r.ok, 'non-host cannot start next round');
  r = await act('a', 'next'); assert(r.ok);
  await wait(100);
  assert.equal(st.a.round, 2);
  await playRound({ outsiderWins: true });

  // تخمين صحيح بكلمة مكتوبة بشكل مختلف (ال + تشكيل)
  r = await act('a', 'next'); assert(r.ok);
  await wait(100);
  const out3 = ['a', 'b', 'c'].find((k) => st[k].you.isOutsider);
  const cits3 = ['a', 'b', 'c'].filter((k) => k !== out3);
  const word3 = st[cits3[0]].you.word;
  for (const k of ['a', 'b', 'c']) await act(k, 'ready');
  await wait(80);
  for (let i = 0; i < 6; i++) {
    const cur = st.a.turn.playerId;
    const k = Object.keys(ids).find((x) => ids[x] === cur);
    await act(k, 'clue', { text: 'x' + i });
    await wait(20);
  }
  for (const k of ['a', 'b', 'c']) {
    const t = k === out3 ? ids[cits3[0]] : ids[out3];
    await act(k, 'vote', { target: t });
  }
  await wait(80);
  assert.equal(st.a.phase, 'guess');
  await act(out3, 'guess', { text: 'ال' + word3.replace(/^ال/, '') });
  await wait(80);
  assert.equal(st.a.result.guessCorrect, true, 'normalized guess accepted');
  assert.equal(st.a.result.winner, 'outsider');
  assert.equal(st.a.result.gain[ids[out3]], 2);

  // إنهاء اللعبة → رجوع للغرفة
  let ended = false; socks.b.on('game:ended', () => (ended = true));
  r = await act('a', 'end'); assert(r.ok);
  await wait(80);
  assert(ended, 'game:ended sent');
  r = await act('a', 'ready'); assert(!r.ok, 'no game after end');

  console.log('✅ برا السالفة: كل الاختبارات نجحت');
  Object.values(socks).forEach((s) => s.close());
  io.close(); server.close();
  setTimeout(() => process.exit(0), 100);
})().catch((e) => { console.error('❌', e); process.exit(1); });
