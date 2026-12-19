// اختبارات قواعد الشخصيات الجديدة: أدوار مفروضة يدوياً + محرك اللعبة مباشرة (بدون شبكة)
process.env.SAHRA_FAST = '1';
const assert = require('assert');
const { create } = require('../games/werewolf');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 8000, what = '') {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await wait(20); }
  throw new Error('timeout: ' + what);
}

// roles: { id: role } ؛ cfgRoles: الشخصيات الخاصة في الإعداد
async function game(n, wolves, cfgRoles, roles) {
  const ids = Array.from({ length: n }, (_, i) => 'p' + (i + 1));
  const room = { hostId: 'p1', players: ids.map((id) => ({ id, name: 'L' + id, connected: true, socketId: id })) };
  let ended = null;
  const g = create({ room, push() {}, end: (m) => { ended = m; } });
  g.start();
  let r = g.handle('p1', 'config', { wolves, roles: cfgRoles });
  assert(r.ok, 'config: ' + JSON.stringify(r));
  r = g.handle('p1', 'deal');
  assert(r.ok);
  const s = g._s();
  Object.assign(s.roles, roles);
  for (const id of ids) g.handle(id, 'ready');
  const act = (id, data) => g.handle(id, 'act', data);
  const step = (id) => g.view(id).act && g.view(id).act.step;
  return { g, s, ids, act, step, ended: () => ended };
}
const fill = (map, n) => { const m = { ...map }; for (let i = 1; i <= n; i++) if (!m['p' + i]) m['p' + i] = 'villager'; return m; };

(async () => {
  // ── الأختان / الإخوة: يعرفو بعضهم ──
  {
    const ids = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'];
    const room = { hostId: 'p1', players: ids.map((id) => ({ id, name: id, connected: true, socketId: id })) };
    const g = create({ room, push() {}, end() {} });
    g.start();
    assert(g.handle('p1', 'config', { wolves: 1, roles: ['sisters', 'brothers'] }).ok);
    assert(!g.handle('p1', 'config', { wolves: 1, roles: ['sisters', 'brothers', 'seer', 'witch'] }).ok, 'cards exceed players (1+2+3+2=8>7)');
    assert(g.handle('p1', 'deal').ok);
    const s = g._s();
    const sis = ids.filter((id) => s.roles[id] === 'sister');
    const bro = ids.filter((id) => s.roles[id] === 'brother');
    assert.equal(sis.length, 2); assert.equal(bro.length, 3);
    assert.deepEqual(g.view(sis[0]).you.kin, [sis[1]]);
    assert.deepEqual(g.view(bro[0]).you.kin.sort(), bro.filter((x) => x !== bro[0]).sort());
    const other = ids.find((id) => !sis.includes(id) && !bro.includes(id));
    assert.equal(g.view(other).you.kin, null, 'others do not see kin');
    g.destroy();
  }

  // ── أبو الذئاب يحوّل الضحية ──
  {
    const { g, s, act, step } = await game(7, 1, ['infect_father'], fill({ p1: 'wolf', p2: 'infect_father' }, 7));
    await until(() => step('p1') === 'wolves', 4000, 'wolves step');
    assert(act('p1', { target: 'p5' }).ok); assert(act('p2', { target: 'p5' }).ok);
    await until(() => step('p2') === 'infect', 4000, 'infect step');
    assert.equal(g.view('p2').act.victim, 'p5');
    assert(act('p2', { infect: true }).ok);
    await until(() => s.phase === 'day', 6000, 'day');
    assert(s.alive.has('p5'), 'infected player survives');
    assert.equal(s.roles.p5, 'wolf', 'now a wolf');
    assert(g.view('p5').you.pack.includes('p1') && g.view('p5').you.pack.includes('p2'));
    assert(s.infectUsed);
    g.destroy();
  }

  // ── فارس السيف الصدئ ──
  {
    const { g, s, act, step } = await game(7, 1, ['knight'], fill({ p1: 'wolf', p2: 'knight' }, 7));
    await until(() => step('p1') === 'wolves', 4000);
    act('p1', { target: 'p2' });
    await until(() => s.phase === 'day', 6000);
    assert(!s.alive.has('p2'));
    assert.equal(s.curse, 'p1', 'curse targets the wolf');
    assert(g.handle('p1', 'skipDiscuss').ok);
    await until(() => s.phase === 'over', 12000, 'game over after sword');
    assert.equal(s.result.winner, 'village');
    assert(s.log.some((l) => l.text.includes('سيف')), 'sword death logged');
    g.destroy();
  }

  // ── الملاك: يربح بالتصويت الأول فقط ──
  {
    const { g, s } = await game(6, 1, ['angel'], fill({ p1: 'wolf', p2: 'angel' }, 6));
    await until(() => s.phase === 'day', 8000);
    g.handle('p1', 'skipDiscuss');
    await until(() => s.phase === 'vote', 2000);
    for (const id of ['p1', 'p3', 'p4', 'p5', 'p6']) assert(g.handle(id, 'vote', { target: 'p2' }).ok);
    await until(() => s.phase === 'over', 3000);
    assert.equal(s.result.winner, 'angel'); assert.deepEqual(s.result.winners, ['p2']);
    g.destroy();
  }

  // ── القاضي: تصويت إضافي مرة وحدة ──
  {
    const { g, s } = await game(7, 1, ['judge'], fill({ p1: 'wolf', p2: 'judge' }, 7));
    await until(() => s.phase === 'day', 8000);
    assert(!g.handle('p3', 'judge').ok, 'only the judge');
    assert(g.view('p2').you.judgeCan);
    assert(g.handle('p2', 'judge').ok);
    assert(!g.handle('p2', 'judge').ok, 'once only');
    g.handle('p1', 'skipDiscuss');
    await until(() => s.phase === 'vote', 2000);
    for (const id of ['p1', 'p2', 'p3']) g.handle(id, 'vote', { target: 'p5' });
    await until(() => !s.alive.has('p5'), 3000);
    await until(() => s.phase === 'vote' && s.dayNo === 1 && !s.votes.p1, 3000, 'second vote same day');
    assert.equal(s.extraVote, false);
    g.destroy();
  }

  // ── القاتل المتسلسل: الذئاب ما يقتلوهش وهو يقتل ──
  {
    const { g, s, act, step } = await game(8, 1, ['serial_killer'], fill({ p1: 'wolf', p2: 'serial_killer' }, 8));
    await until(() => step('p1') === 'wolves', 4000);
    act('p1', { target: 'p2' }); // الذئب يحاول ياكل القاتل
    await until(() => step('p2') === 'killer', 4000, 'killer step');
    assert(act('p2', { target: 'p4' }).ok);
    await until(() => s.phase === 'day', 6000);
    assert(s.alive.has('p2'), 'serial killer survives wolves');
    assert(!s.alive.has('p4'), 'killer victim dead');
    assert(s.log.some((l) => l.text.includes('القاتل المتسلسل')));
    g.destroy();
  }

  // ── الطفل المتوحش ──
  {
    const { g, s, act, step } = await game(8, 1, ['wild_child'], fill({ p1: 'wolf', p2: 'wild_child' }, 8));
    await until(() => step('p2') === 'wildchild', 4000, 'wildchild step');
    assert(act('p2', { target: 'p5' }).ok);
    await until(() => step('p1') === 'wolves', 4000);
    act('p1', { target: 'p5' });
    await until(() => s.phase === 'day', 6000);
    assert(!s.alive.has('p5'));
    assert.equal(s.roles.p2, 'wolf', 'wild child turned into a wolf');
    assert(g.view('p2').you.pack.includes('p1'));
    assert(g.view('p1').you.pack.includes('p2'));
    g.destroy();
  }

  // ── المشعوذ ──
  {
    const { g, s, act, step } = await game(8, 1, ['troublemaker'], fill({ p1: 'wolf', p2: 'troublemaker' }, 8));
    await until(() => step('p2') === 'troublemaker', 4000);
    assert(!act('p2', { targets: ['p2', 'p3'] }).ok, 'cannot include self');
    assert(act('p2', { targets: ['p1', 'p3'] }).ok);
    assert.equal(s.roles.p1, 'villager'); assert.equal(s.roles.p3, 'wolf');
    assert(g.view('p3').notes.some((x) => x.includes('بدّل دورك')));
    g.destroy();
  }

  // ── الذئب الكبير: ضحية ثانية، والذئب المتخفي يخدع العرّاف ──
  {
    const { g, s, act, step } = await game(9, 1, ['big_bad_wolf', 'disguised_wolf', 'seer'], fill({ p1: 'wolf', p2: 'big_bad_wolf', p3: 'disguised_wolf', p4: 'seer' }, 9));
    await until(() => step('p4') === 'seer', 4000);
    act('p4', { target: 'p3' });
    assert(g.view('p4').notes.some((x) => x.includes('قروي')), 'seer sees disguised wolf as villager');
    await until(() => step('p1') === 'wolves', 4000);
    act('p1', { target: 'p5' });
    await until(() => step('p2') === 'bigwolf', 4000, 'bigwolf step');
    assert(act('p2', { target: 'p6' }).ok);
    await until(() => s.phase === 'day', 6000);
    assert(!s.alive.has('p5') && !s.alive.has('p6'), 'two victims');
    g.destroy();
  }

  // ── الوسيط: شات الأموات ليلاً ──
  {
    const { g, s } = await game(7, 1, ['medium'], fill({ p1: 'wolf', p2: 'medium' }, 7));
    await until(() => s.phase === 'night', 3000);
    const pol = g.chatPolicy('p2');
    assert.deepEqual(pol.send, ['dead']); assert(pol.read.includes('dead'));
    assert.deepEqual(g.chatPolicy('p3').send, [], 'villagers cannot talk at night');
    g.destroy();
  }

  // ── السكير: يفيق في الليلة الثالثة ──
  {
    const { g, s } = await game(7, 1, ['drunk', 'seer'], fill({ p1: 'wolf', p2: 'drunk', p3: 'seer' }, 7));
    // المحرك يمر بالليالي لوحده إذا ما عمل حد حاجة
    for (let i = 0; i < 40 && s.nightNo < 3; i++) {
      await until(() => s.phase === 'night' || s.phase === 'day' || s.phase === 'vote', 3000);
      if (s.phase === 'day') g.handle('p1', 'skipDiscuss');
      await wait(100);
    }
    await until(() => s.nightNo >= 3, 20000, 'night 3');
    assert.notEqual(s.roles.p2, 'drunk', 'drunk woke up');
    assert(g.view('p2').notes.some((x) => x.includes('فقت من السكر')));
    g.destroy();
  }

  console.log('✅ شخصيات لوغارو الجديدة: كل الاختبارات نجحت');
  process.exit(0);
})().catch((e) => { console.error('❌', e); process.exit(1); });
