process.env.SAHRA_FAST = '1';
const assert = require('assert');
const { create, absOf, isSafe } = require('../games/ludo');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const dv = (d) => (d - 1) / 6 + 0.01; // قيمة rng تعطي النرد d

function mk(n, seq) {
  const ids = Array.from({ length: n }, (_, i) => 'p' + (i + 1));
  const room = { hostId: 'p1', players: ids.map((id) => ({ id, name: 'N' + id, connected: true })) };
  let ended = null;
  const q = seq ? [...seq] : null;
  const rng = q ? () => (q.length ? dv(q.shift()) : Math.random()) : Math.random;
  const g = create({ room, push() {}, end: (m) => { ended = m; }, rng });
  g.start();
  return { g, ids, room, s: g._s(), ended: () => ended };
}
const ph = (g) => g.view('p1').phase;

(async () => {
  // الإعداد والصلاحيات
  { const { g } = mk(3); assert(!g.handle('p2', 'begin').ok); assert(g.handle('p1', 'begin').ok);
    const one = mk(1); assert(!one.g.handle('p1', 'begin').ok, 'min 2');
    const five = mk(5); assert(!five.g.handle('p1', 'begin').ok, 'max 4'); }
  { const { g, s } = mk(2); g.handle('p1', 'begin'); assert.deepEqual([s.color.p1, s.color.p2], [0, 2], '2 players sit opposite'); }

  // الدور والصلاحيات + بدون 6 كل القطع في القاعدة = pass
  { const { g, s } = mk(2, [3]); g.handle('p1', 'begin');
    assert(!g.handle('p2', 'roll').ok, 'not your turn'); assert(!g.handle('p1', 'move', { piece: 0 }).ok, 'cannot move before rolling');
    assert(g.handle('p1', 'roll').ok); assert.equal(ph(g), 'pass'); await wait(60);
    assert.equal(g.view('p1').turn, 'p2', 'passes to next player'); assert.equal(ph(g), 'roll'); }

  // 6 يخرج قطعة + دور زيادة؛ ثلاث 6 تضيّع الدور
  { const { g, s } = mk(2, [6, 6, 4]); g.handle('p1', 'begin');
    g.handle('p1', 'roll'); assert.deepEqual(g.view('p1').legal, [0, 1, 2, 3]);
    assert(!g.handle('p1', 'move', { piece: 9 }).ok, 'bad piece');
    assert(g.handle('p1', 'move', { piece: 0 }).ok); assert.equal(s.pos.p1[0], 0);
    assert.equal(g.view('p1').turn, 'p1', 'extra turn after a 6'); assert.equal(ph(g), 'roll');
    g.handle('p1', 'roll'); g.handle('p1', 'move', { piece: 1 }); // 6 ثانية
    assert.equal(g.view('p1').turn, 'p1');
    g.handle('p1', 'roll'); // 4: يحرك القطعة 0
    assert(g.handle('p1', 'move', { piece: 0 }).ok); assert.equal(s.pos.p1[0], 4); assert.equal(g.view('p1').turn, 'p2'); }
  { const { g, s } = mk(2, [6, 6, 6]); g.handle('p1', 'begin');
    g.handle('p1', 'roll'); g.handle('p1', 'move', { piece: 0 }); g.handle('p1', 'roll'); g.handle('p1', 'move', { piece: 1 });
    g.handle('p1', 'roll'); assert.equal(ph(g), 'pass', 'third six loses the turn'); await wait(60); assert.equal(g.view('p1').turn, 'p2'); }

  // الأكل والخانات الآمنة
  assert(isSafe(0) && isSafe(13) && isSafe(8) && isSafe(21) && !isSafe(5));
  { const { g, s } = mk(2, [3]); g.handle('p1', 'begin');
    s.pos.p1 = [2, -1, -1, -1]; s.pos.p2 = [31, -1, -1, -1]; // p2 (لون 2) rel31 → abs 5
    assert.equal(absOf(2, 31), 5);
    g.handle('p1', 'roll'); g.handle('p1', 'move', { piece: 0 });
    assert.equal(s.pos.p1[0], 5); assert.equal(s.pos.p2[0], -1, 'captured → back to base'); }
  { const { g, s } = mk(2, [3]); g.handle('p1', 'begin');
    s.pos.p1 = [5, -1, -1, -1]; s.pos.p2 = [34, -1, -1, -1]; // p2 abs 8 = نجمة آمنة
    g.handle('p1', 'roll'); g.handle('p1', 'move', { piece: 0 });
    assert.equal(s.pos.p1[0], 8); assert.equal(s.pos.p2[0], 34, 'safe star: no capture'); }
  { const { g, s } = mk(2, [3]); g.handle('p1', 'begin');
    s.pos.p1 = [52 - 2 - 1 + 0, -1, -1, -1]; s.pos.p1[0] = 48; s.pos.p2 = [-1, -1, -1, -1];
    g.handle('p1', 'roll'); g.handle('p1', 'move', { piece: 0 }); assert.equal(s.pos.p1[0], 51, 'enters home column'); }

  // الوصول للدار بالرقم الصحيح بالضبط + الفوز
  { const { g, s } = mk(2, [3, 1, 2]); g.handle('p1', 'begin');
    s.pos.p1 = [54, 56, 56, 56];
    g.handle('p1', 'roll'); assert.equal(ph(g), 'pass', '3 from 54 overshoots → no legal move'); await wait(250);
    g.handle('p2', 'roll'); await wait(250); // p2 يرمي (قاعدة بلا حركة)
    assert.equal(g.view('p1').turn, 'p1'); g.handle('p1', 'roll'); // 2 → 56
    assert(g.view('p1').legal.includes(0)); g.handle('p1', 'move', { piece: 0 });
    assert.equal(ph(g), 'over'); assert.equal(g.view('p2').winner, 'p1'); assert(g.handle('p1', 'again').ok); assert.equal(ph(g), 'setup'); }

  // قطعة في الممر ما تتاكلش
  { const { g, s } = mk(2, [3]); g.handle('p1', 'begin'); s.pos.p1 = [51, -1, -1, -1]; s.pos.p2 = [-1, -1, -1, -1]; // absOf للممر غير معرّف: ما تتاكلش
    s.turn = 1; s.pos.p2 = [29, -1, -1, -1]; g.handle('p2', 'roll'); g.handle('p2', 'move', { piece: 0 }); assert.equal(s.pos.p1[0], 51); }

  // اللعب التلقائي بعد انتهاء الوقت
  { const { g } = mk(2); g.handle('p1', 'begin'); await wait(1800); assert(g.view('p1').turn === 'p2' || g.view('p1').dice !== null, 'timeout plays for the idle player'); g.destroy(); }

  // خروج لاعب
  { const { g, ended } = mk(3); g.handle('p1', 'begin'); g.onPlayerRemoved('p1'); assert.equal(g.view('p2').turn === 'p2' || g.view('p2').turn === 'p3', true); assert.equal(g.view('p2').players.length, 2);
    g.onPlayerRemoved('p3'); assert(ended()); }

  // 60 لعبة كاملة بلاعبين آليين: الثوابت دايماً صحيحة
  let turns = 0;
  for (let k = 0; k < 60; k++) {
    const n = 2 + (k % 3);
    const { g, s, ids } = mk(n); g.handle('p1', 'begin');
    let guard = 0;
    while (ph(g) !== 'over' && guard++ < 6000) {
      const v = g.view('p1');
      if (v.phase === 'roll') g.handle(v.turn, 'roll');
      else if (v.phase === 'move') { const lv = g.view(v.turn).legal; assert(lv.length); g.handle(v.turn, 'move', { piece: lv[Math.floor(Math.random() * lv.length)] }); }
      else await wait(12);
      for (const id of s.players) for (const p of s.pos[id]) assert(p >= -1 && p <= 56);
      turns++;
    }
    assert.equal(ph(g), 'over', 'game finished'); const w = g.view('p1').winner; assert(s.pos[w].every((p) => p === 56)); g.destroy();
  }
  console.log('✅ دوداش (لودو): كل الاختبارات نجحت (60 لعبة كاملة، ' + turns + ' خطوة)');
  process.exit(0);
})().catch((e) => { console.error('❌', e); process.exit(1); });
