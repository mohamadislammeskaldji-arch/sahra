process.env.SAHRA_FAST = '1';
const assert = require('assert');
const { create } = require('../games/spy');
const LOCS = require('../games/spy-locations');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function mk(n) {
  const ids = Array.from({ length: n }, (_, i) => 'p' + (i + 1));
  const room = { hostId: 'p1', players: ids.map((id) => ({ id, name: 'N' + id, connected: true })) };
  let ended = null;
  const g = create({ room, push() {}, end: (m) => { ended = m; } });
  g.start();
  return { g, ids, ended: () => ended };
}
const begin = (g) => { assert(g.handle('p1', 'begin').ok); };
const spyOf = (g, ids) => ids.find((id) => g.view(id).you.isSpy);

(async () => {
  // إعداد وصلاحيات
  { const { g } = mk(3);
    assert(!g.handle('p2', 'config', { minutes: 5 }).ok); assert(!g.handle('p1', 'config', { minutes: 99 }).ok); assert(g.handle('p1', 'config', { minutes: 5 }).ok);
    assert(!g.handle('p2', 'begin').ok, 'non-host');
    const t = mk(2); assert(!t.g.handle('p1', 'begin').ok, 'min 3 players'); }

  // تسرّب: الجاسوس ما يشوفش المكان
  for (let k = 0; k < 30; k++) {
    const { g, ids } = mk(5); begin(g);
    const spy = spyOf(g, ids);
    assert.equal(ids.filter((id) => g.view(id).you.isSpy).length, 1, 'exactly one spy');
    const loc = g.view(ids.find((i) => i !== spy)).location;
    assert(LOCS.includes(loc));
    const sv = JSON.stringify(g.view(spy));
    assert(!('location' in g.view(spy)), 'spy has no location field');
    const sview = g.view(spy);
    assert(!('result' in sview) && !('spy' in sview) && !('accused' in sview), 'no reveal during play');
    for (const l of LOCS) assert(!sv.includes('"location":"' + l + '"'), 'location never in spy view');
    for (const id of ids.filter((i) => i !== spy)) assert.equal(g.view(id).location, loc, 'all others same place');
    g.destroy();
  }

  // أغلبية على الجاسوس → فرصة تخمين خاطئة → القرية تربح
  { const { g, ids } = mk(5); begin(g); const spy = spyOf(g, ids);
    const others = ids.filter((i) => i !== spy);
    assert(!g.handle(others[0], 'vote', { target: others[0] }).ok, 'no self vote');
    for (const id of others.slice(0, 3)) assert(g.handle(id, 'vote', { target: spy }).ok);
    assert.equal(g.view('p1').phase, 'guess');
    assert(!g.handle(others[0], 'spyGuess', { location: LOCS[0] }).ok, 'only the spy guesses');
    const real = g.view(others[0]).location;
    const wrong = LOCS.find((l) => l !== real);
    assert(g.handle(spy, 'spyGuess', { location: wrong }).ok);
    const v = g.view('p1'); assert.equal(v.phase, 'over'); assert.equal(v.result.spy, spy); assert.equal(v.result.spyWins, false);
    assert.equal(v.players.find((p) => p.id === others[0]).score, 1); assert.equal(v.players.find((p) => p.id === spy).score, 0);
    // جولة ثانية: النقاط تبقى
    assert(g.handle('p1', 'again').ok); begin(g);
    assert.equal(g.view('p1').players.find((p) => p.id === others[0]).score, 1, 'scores kept across rounds');
    g.destroy(); }

  // أغلبية على الجاسوس + تخمين صحيح → الجاسوس يربح
  { const { g, ids } = mk(4); begin(g); const spy = spyOf(g, ids); const others = ids.filter((i) => i !== spy);
    for (const id of others.slice(0, 3)) g.handle(id, 'vote', { target: spy });
    assert(g.handle(spy, 'spyGuess', { location: g.view(others[0]).location }).ok);
    const v = g.view('p1'); assert(v.result.spyWins); assert.equal(v.players.find((p) => p.id === spy).score, 2); g.destroy(); }

  // اتهام بريء → الجاسوس يربح
  { const { g, ids } = mk(4); begin(g); const spy = spyOf(g, ids); const [a, b, c] = ids.filter((i) => i !== spy);
    g.handle(spy, 'vote', { target: a }); g.handle(b, 'vote', { target: a }); g.handle(c, 'vote', { target: a });
    const v = g.view('p1'); assert.equal(v.phase, 'over'); assert.equal(v.result.reason, 'wrongAccuse'); assert(v.result.spyWins); g.destroy(); }

  // الجاسوس يكشف نفسه ويخمّن
  { const { g, ids } = mk(3); begin(g); const spy = spyOf(g, ids);
    assert(g.handle(spy, 'spyGuess', { location: 'مكان وهمي' }).ok === false, 'unknown place');
    const real = g.view(ids.find((i) => i !== spy)).location;
    assert(g.handle(spy, 'spyGuess', { location: real }).ok);
    assert.equal(g.view('p1').result.reason, 'spyGuessRight'); g.destroy(); }

  // الوقت يخلص → الجاسوس يربح
  { const { g, ids } = mk(3); begin(g); await wait(3000); const v = g.view('p1'); assert.equal(v.phase, 'over'); assert.equal(v.result.reason, 'time'); g.destroy(); }

  // خروج الجاسوس
  { const { g, ids } = mk(4); begin(g); const spy = spyOf(g, ids); g.onPlayerRemoved(spy); const v = g.view(ids.find((i) => i !== spy)); assert.equal(v.result.reason, 'spyLeft'); assert(!v.result.spyWins); g.destroy(); }
  // خروج لاعبين حتى أقل من 3 → رجوع للغرفة
  { const { g, ids, ended } = mk(3); begin(g); g.onPlayerRemoved('p3'); assert(ended()); g.destroy(); }

  console.log('✅ الجاسوس: كل الاختبارات نجحت');
  process.exit(0);
})().catch((e) => { console.error('❌', e); process.exit(1); });
