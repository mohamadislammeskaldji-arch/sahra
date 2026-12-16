// اختبار الشات: غرفة عادية + صلاحيات لوب غارو (ليلاً الذئاب فقط، والأموات قناتهم)
process.env.SAHRA_FAST = '1';
const assert = require('assert');
const { io: Client } = require('socket.io-client');
const { server, io } = require('../server');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const call = (s, ev, data) => new Promise((res) => s.emit(ev, data, res));
const until = async (fn, ms, label) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await wait(10); } throw new Error('timeout: ' + label); };

function bot(port, i) {
  return new Promise((res) => {
    const sock = Client(`http://localhost:${port}`, { transports: ['websocket'], forceNew: true });
    const b = { sock, id: `chat-bot-${i}-xxxxxxxx`, st: null, policy: null, msgs: [] };
    sock.on('game:state', (s) => { b.st = s; });
    sock.on('chat:policy', (p) => { b.policy = p; });
    sock.on('chat:message', (m) => b.msgs.push(m));
    sock.on('connect', () => res(b));
  });
}
const act = (b, action, data) => call(b.sock, 'game:action', { action, data });

(async () => {
  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;
  const P = [];
  for (let i = 0; i < 5; i++) P.push(await bot(port, i));
  let r = await call(P[0].sock, 'room:create', { name: 'بوت0', playerId: P[0].id });
  const code = r.room.code;

  // ── غرفة عادية: الكل يكتب ويقرأ
  for (let i = 1; i < 3; i++) await call(P[i].sock, 'room:join', { code, name: 'بوت' + i, playerId: P[i].id });
  await wait(50);
  assert.deepEqual(P[0].policy.send, ['all']);
  r = await call(P[1].sock, 'chat:send', { text: '  سلام   عليكم  ' });
  assert(r.ok, 'send ok');
  await wait(50);
  for (const b of P.slice(0, 3)) { assert.equal(b.msgs.length, 1); assert.equal(b.msgs[0].text, 'سلام عليكم', 'whitespace collapsed'); assert.equal(b.msgs[0].channel, 'all'); }
  r = await call(P[1].sock, 'chat:send', { text: 'x' }); assert(!r.ok && /براحة/.test(r.error), 'rate limited');
  await wait(650);
  r = await call(P[1].sock, 'chat:send', { text: '   ' }); assert(!r.ok, 'empty rejected');
  r = await call(P[1].sock, 'chat:send', { text: 'ا'.repeat(201) }); assert(!r.ok && /طويلة/.test(r.error), 'too long');
  r = await call(P[1].sock, 'chat:send', { text: 'hi', channel: 'wolves' }); assert(!r.ok, 'cannot post to wolves channel in lobby');
  r = await call(P[1].sock, 'chat:send', { text: '<img src=x onerror=alert(1)>' }); assert(r.ok, 'html stored as plain text');
  // لاعب يدخل متأخر ياخذ السجل
  for (let i = 3; i < 5; i++) await call(P[i].sock, 'room:join', { code, name: 'بوت' + i, playerId: P[i].id });
  r = await call(P[4].sock, 'chat:sync', {});
  assert(r.ok && r.history.length === 2, 'late joiner gets history: ' + JSON.stringify(r.history && r.history.length));
  // برا الغرفة ما يكتبش
  const stranger = await bot(port, 99);
  r = await call(stranger.sock, 'chat:send', { text: 'hello' }); assert(!r.ok, 'outside a room cannot chat');
  stranger.sock.close();

  // ── لوب غارو
  await call(P[0].sock, 'room:selectGame', { game: 'werewolf' });
  r = await call(P[0].sock, 'room:start', {}); assert(r.ok);
  await until(() => P.every((b) => b.st && b.st.phase === 'setup'), 2000, 'setup');
  r = await act(P[0], 'config', { wolves: 1, roles: [] }); assert(r.ok, JSON.stringify(r));
  r = await act(P[0], 'deal'); assert(r.ok);
  await until(() => P.every((b) => b.st.phase === 'deal'), 2000, 'deal');
  for (const b of P) await act(b, 'ready');
  await until(() => P.every((b) => b.st.phase === 'night'), 2000, 'night');

  const wolf = P.find((b) => b.st.you.role === 'wolf');
  const villagers = P.filter((b) => b !== wolf);
  // ليلاً
  assert.deepEqual(wolf.policy.send, ['wolves'], 'wolf can only write to wolves at night');
  assert(wolf.policy.read.includes('wolves'));
  for (const v of villagers) { assert.deepEqual(v.policy.send, [], 'villager cannot write at night'); assert(!v.policy.read.includes('wolves'), 'villager cannot read wolves'); }
  r = await call(villagers[0].sock, 'chat:send', { text: 'نسمع؟' }); assert(!r.ok && /الليل/.test(r.error), 'villager blocked at night: ' + JSON.stringify(r));
  await wait(650);
  r = await call(wolf.sock, 'chat:send', { text: 'ناكلو الأول' }); assert(r.ok, 'wolf writes at night');
  r = await call(wolf.sock, 'chat:send', { text: 'x', channel: 'all' }); assert(!r.ok, 'wolf cannot post to all at night');
  await wait(60);
  assert(wolf.msgs.some((m) => m.channel === 'wolves' && m.text === 'ناكلو الأول'), 'wolf receives wolves message');
  for (const v of villagers) assert(!v.msgs.some((m) => m.channel === 'wolves'), 'villagers never receive wolves chat');

  // الذئب يهاجم قروي → يموت
  const victim = villagers[0];
  await until(() => wolf.st.act && wolf.st.act.step === 'wolves', 2000, 'wolf step');
  r = await act(wolf, 'act', { target: victim.id }); assert(r.ok, JSON.stringify(r));
  await until(() => victim.st.you.alive === false, 3000, 'victim dead');
  await until(() => victim.policy.send.includes('dead'), 1000, 'dead policy');
  assert.deepEqual(victim.policy.send, ['dead']);
  assert(victim.policy.read.includes('wolves'), 'dead can read wolves chat');
  await wait(650);
  const alive = P.filter((b) => b !== victim);
  const before = alive.map((b) => b.msgs.length);
  r = await call(victim.sock, 'chat:send', { text: 'أنا ميت' }); assert(r.ok, 'dead writes to dead channel');
  r = await call(victim.sock, 'chat:send', { text: 'x', channel: 'all' }); assert(!r.ok, 'dead cannot talk to the living');
  await wait(80);
  alive.forEach((b, i) => assert.equal(b.msgs.length, before[i], 'living do not see dead chat'));
  assert(victim.msgs.some((m) => m.channel === 'dead'));
  // الميت يقرا قناة الذئاب القديمة (سجل)
  r = await call(victim.sock, 'chat:sync', {});
  assert(r.history.some((m) => m.channel === 'wolves'), 'dead gets wolves history on sync');
  r = await call(villagers[1].sock, 'chat:sync', {});
  assert(!r.history.some((m) => m.channel === 'wolves' || m.channel === 'dead'), 'living villagers history has no secret channels');

  // نهار: الأحياء يكتبو للكل (لو لقينا نافذة)
  console.log('✅ الشات: كل الاختبارات نجحت');
  P.forEach((b) => b.sock.close());
  io.close(); server.close();
  setTimeout(() => process.exit(0), 100);
})().catch((e) => { console.error('❌', e); process.exit(1); });
