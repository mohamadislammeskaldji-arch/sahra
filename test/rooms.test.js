// اختبار حقيقي: 3 لاعبين يتصلو بالخادم عبر Socket.IO
const assert = require('assert');
const { io: Client } = require('socket.io-client');
const { server, io, rooms } = require('../server');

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

  const a = await connect(port), b = await connect(port), c = await connect(port);
  const last = {};
  for (const [k, s] of Object.entries({ a, b, c })) s.on('room:update', (r) => (last[k] = r));

  // إنشاء غرفة
  let r = await call(a, 'room:create', { name: 'أمين', playerId: 'player-aaaaaaaa' });
  assert(r.ok, 'create');
  const code = r.room.code;
  assert.match(code, /^[A-Z2-9]{5}$/);
  assert.equal(r.room.hostId, 'player-aaaaaaaa');

  // أسماء غير صالحة
  r = await call(b, 'room:join', { code, name: 'x', playerId: 'player-bbbbbbbb' });
  assert(!r.ok, 'short name rejected');
  r = await call(b, 'room:join', { code: 'ZZZZZ', name: 'كريم', playerId: 'player-bbbbbbbb' });
  assert(!r.ok, 'bad code rejected');

  // دخول لاعبين
  r = await call(b, 'room:join', { code: code.toLowerCase(), name: 'كريم', playerId: 'player-bbbbbbbb' });
  assert(r.ok, 'b joins (case-insensitive code)');
  r = await call(c, 'room:join', { code, name: 'كريم', playerId: 'player-cccccccc' });
  assert(!r.ok, 'duplicate name rejected');
  r = await call(c, 'room:join', { code, name: 'سارة', playerId: 'player-cccccccc' });
  assert(r.ok, 'c joins');
  await wait(50);
  assert.equal(last.a.players.length, 3, 'host sees 3 players');

  // صلاحيات صاحب الغرفة
  r = await call(b, 'room:selectGame', { game: 'uno' });
  assert(!r.ok, 'non-host cannot pick game');
  r = await call(a, 'room:selectGame', { game: 'uno' });
  assert(r.ok);
  await wait(50);
  assert.equal(last.c.game, 'uno', 'everyone sees the picked game');
  r = await call(a, 'room:selectGame', { game: 'nope' });
  assert(!r.ok, 'unknown game rejected');

  // بدون لعبة مختارة لا يبدأ، وغير صاحب الغرفة ما يبدأش
  await call(a, 'room:selectGame', { game: null });
  r = await call(a, 'room:start', {});
  assert(!r.ok && /اختار لعبة/.test(r.error), 'cannot start without a game');
  await call(a, 'room:selectGame', { game: 'uno' });
  r = await call(b, 'room:start', {});
  assert(!r.ok, 'non-host cannot start');

  // الطرد
  r = await call(b, 'room:kick', { playerId: 'player-cccccccc' });
  assert(!r.ok, 'non-host cannot kick');
  let kicked = false; c.on('room:kicked', () => (kicked = true));
  r = await call(a, 'room:kick', { playerId: 'player-cccccccc' });
  assert(r.ok);
  await wait(50);
  assert(kicked, 'kicked player notified');
  assert.equal(last.a.players.length, 2);

  // انقطاع + رجوع بنفس الهوية
  b.disconnect();
  await wait(50);
  assert.equal(last.a.players.find((p) => p.id === 'player-bbbbbbbb').connected, false, 'shows offline');
  const b2 = await connect(port);
  r = await call(b2, 'room:join', { code, name: 'كريم', playerId: 'player-bbbbbbbb' });
  assert(r.ok, 'rejoin with same id');
  await wait(50);
  assert.equal(last.a.players.length, 2, 'no duplicate after rejoin');
  assert.equal(last.a.players.find((p) => p.id === 'player-bbbbbbbb').connected, true);

  // خروج صاحب الغرفة → القيادة تنتقل
  await call(a, 'room:leave', {});
  await wait(50);
  const room = rooms.get(code);
  assert.equal(room.hostId, 'player-bbbbbbbb', 'host transferred');

  // آخر واحد يخرج → الغرفة تتمسح
  await call(b2, 'room:leave', {});
  assert(!rooms.has(code), 'empty room deleted');

  console.log('✅ كل الاختبارات نجحت');
  [a, b, b2, c].forEach((s) => s.close());
  io.close();
  server.close();
  setTimeout(() => process.exit(0), 100);
})().catch((e) => { console.error('❌', e); process.exit(1); });
