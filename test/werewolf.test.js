// اختبار «حشو»: عشرات الألعاب الكاملة بلاعبين آليين يتصرفو عشوائياً،
// للتأكد من أن اللعبة ما تتعطلش وتوصل دايماً لنهاية، وأن الأدوار السرية ما تتسربش.
process.env.SAHRA_FAST = '1';
const assert = require('assert');
const { io: Client } = require('socket.io-client');
const { server, io } = require('../server');
const { SPECIAL_ORDER } = require('../games/werewolf-roles');
const { configError } = require('../games/werewolf');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const call = (s, ev, data) => new Promise((res) => s.emit(ev, data, res));
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const shuffle = (a) => a.map((x) => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map((p) => p[1]);

function connect(port) {
  return new Promise((res) => {
    const s = Client(`http://localhost:${port}`, { transports: ['websocket'], forceNew: true });
    s.on('connect', () => res(s));
  });
}

async function playOne(port, n, gameNo) {
  const socks = [];
  const bots = [];
  const stats = { winner: null, nights: 0 };
  let finished;
  const done = new Promise((r) => (finished = r));

  for (let i = 0; i < n; i++) socks.push(await connect(port));
  const ids = socks.map((_, i) => `bot-${gameNo}-${i}-xxxxxxxx`);
  let r = await call(socks[0], 'room:create', { name: 'بوت0', playerId: ids[0] });
  const code = r.room.code;
  for (let i = 1; i < n; i++) {
    r = await call(socks[i], 'room:join', { code, name: 'بوت' + i, playerId: ids[i] });
    assert(r.ok, 'join');
  }
  await call(socks[0], 'room:selectGame', { game: 'werewolf' });

  socks.forEach((sock, i) => {
    const bot = { lastKey: '', sent: new Set() };
    bots.push(bot);
    sock.on('game:state', (st) => {
      // ───── فحوصات التسرّب ─────
      if (st.phase !== 'over' && st.you.alive) {
        for (const p of st.players) {
          if (p.alive) assert.equal(p.role, null, 'alive roles must stay hidden');
        }
        const myTeam = st.you.role && st.rolesMeta[st.you.role].team;
        if (myTeam !== 'wolves') assert.equal(st.you.pack, null, 'only the wolf team sees the pack');
        if (st.you.role !== 'sister' && st.you.role !== 'brother') assert.equal(st.you.kin, null, 'only siblings see kin');
        if (st.phase !== 'night' || !st.act || st.act.step !== 'wolves') {
          assert(!st.act || !st.act.votes, 'wolf votes only for wolves during their step');
        }
      }
      if (st.phase === 'setup') assert.equal(st.you.role, null, 'no role before deal');
      if (st.phase === 'over') { stats.winner = st.result.winner; stats.nights = st.night; finished(); return; }

      setImmediate(() => {
        const key = [st.phase, st.night, st.day, st.act && st.act.step, st.acted, st.myVote, st.players.find((p) => p.id === st.you.id).ready, st.config.wolves].join('|');
        if (key === bot.lastKey) return;
        bot.lastKey = key;
        const act = (action, data) => sock.emit('game:action', { action, data }, (res) => { if (!res.ok) bot.lastKey = ''; });

        if (st.phase === 'setup' && st.you.isHost) {
          let cfg;
          do {
            cfg = { wolves: st.suggest.wolves, roles: shuffle(SPECIAL_ORDER).slice(0, Math.floor(Math.random() * (st.suggest.roles.length + 4))) };
            while (cfg.roles.length && configError(cfg, n)) cfg.roles.pop();
          } while (configError(cfg, n));
          sock.emit('game:action', { action: 'config', data: cfg }, (res) => {
            assert(res.ok, 'config ok: ' + JSON.stringify(res) + JSON.stringify(cfg));
            act('deal');
          });
        } else if (st.phase === 'deal') act('ready');
        else if (st.phase === 'night' && st.act && !st.acted) {
          const a = st.act;
          const t = a.targets && a.targets.length ? pick(a.targets) : null;
          if (a.step === 'cupid' || a.step === 'troublemaker') act('act', { targets: shuffle(a.targets).slice(0, 2) });
          else if (a.step === 'infect') act('act', Math.random() < 0.7 ? { infect: true } : { skip: true });
          else if (a.step === 'bigwolf' || a.step === 'killer') act('act', Math.random() < 0.2 ? { skip: true } : { target: t });
          else if (a.step === 'peek') act('peek');
          else if (a.step === 'witch') {
            const c = Math.random();
            if (c < 0.4 && a.victim && a.potions.heal) act('act', { heal: true });
            else if (c < 0.7 && a.potions.poison && t) act('act', { poison: t });
            else act('act', { skip: true });
          } else if (a.step === 'guardian' || a.step === 'raven') act('act', Math.random() < 0.2 ? { skip: true } : { target: t });
          else if (t) act('act', { target: t });
        } else if (st.phase === 'hunter' && st.act) act('shoot', Math.random() < 0.2 ? {} : { target: pick(st.act.targets) });
        else if (st.phase === 'day' && st.you.alive) { if (st.you.judgeCan && Math.random() < 0.7) act('judge'); act('readyVote'); }
        else if (st.phase === 'vote' && st.you.alive) {
          if (Math.random() < 0.1) act('vote', { skip: true });
          else act('vote', { target: pick(st.voteTargets) });
        }
      });
    });
  });

  await call(socks[0], 'room:start', {});
  await Promise.race([done, wait(40000).then(() => { throw new Error(`لعبة ${gameNo} (n=${n}) ما خلصتش في 40 ثانية`); })]);
  socks.forEach((s) => s.close());
  return stats;
}

(async () => {
  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;
  const tally = {};
  const N = 40;
  for (let g = 0; g < N; g++) {
    const n = 4 + Math.floor(Math.random() * 9); // 4..12
    const st = await playOne(port, n, g);
    tally[st.winner] = (tally[st.winner] || 0) + 1;
  }
  console.log(`✅ لوغارو: ${N} لعبة كاملة بلا أعطال. النتائج:`, tally);
  io.close(); server.close();
  setTimeout(() => process.exit(0), 100);
})().catch((e) => { console.error('❌', e); process.exit(1); });
