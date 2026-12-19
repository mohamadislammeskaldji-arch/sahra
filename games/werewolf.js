// لوغارو (المستذئبين) — منطق اللعبة على الخادم.
// الخادم هو الحَكَم: كل لاعب يتلقى فقط اللي يحق له يعرفه (دوره، نتائج قدرته، وزملاؤه الذئاب).
const { ROLES, SPECIAL_ORDER, DEFAULT_ORDER, GROUP } = require('./werewolf-roles');
const cardsOf = (r) => GROUP[r] || [r];
const cardCount = (roles) => roles.reduce((n, r) => n + cardsOf(r).length, 0);

const MIN_PLAYERS = 4;
const FAST = !!process.env.SAHRA_FAST; // للاختبارات الآلية فقط
const T = FAST
  ? { deal: 800, step: 800, wolves: 800, hunter: 800, discuss: 150, vote: 800, fake: () => 15 }
  : { deal: 45000, step: 40000, wolves: 60000, hunter: 30000, discuss: 180000, vote: 75000, fake: () => 4000 + Math.random() * 4000 };

const STEP_ROLE = {
  troublemaker: 'troublemaker', wildchild: 'wild_child', cupid: 'cupid', guardian: 'guardian', seer: 'seer', fox: 'fox', raven: 'raven',
  mystic: 'mystic_wolf', wolves: 'wolf', bigwolf: 'big_bad_wolf', killer: 'serial_killer', infect: 'infect_father', witch: 'witch',
};
const STEP_ORDER = ['troublemaker', 'wildchild', 'cupid', 'guardian', 'seer', 'fox', 'raven', 'mystic', 'wolves', 'bigwolf', 'killer', 'infect', 'witch'];
const FIRST_NIGHT_ONLY = ['troublemaker', 'wildchild', 'cupid'];
const CAUSE = {
  wolves: 'أكلته الذئاب', poison: 'مات مسموم', vote: 'أعدمته القرية',
  love: 'مات حزناً على حبيبه', hunter: 'أصابه سهم الصياد', left: 'خرج من اللعبة',
  killer: 'قتله القاتل المتسلسل', sword: 'مات بسيف الفارس الصدئ',
};

const shuffle = (arr) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const fail = (error) => ({ ok: false, error });
const ok = () => ({ ok: true });

function defaultConfig(n) {
  const wolves = Math.max(1, Math.round(n / 4));
  const k = Math.max(1, Math.floor((n - wolves) * 0.6));
  return { wolves, roles: DEFAULT_ORDER.slice(0, Math.min(k, DEFAULT_ORDER.length)) };
}

function configError(cfg, n) {
  if (!cfg || !Number.isInteger(cfg.wolves) || !Array.isArray(cfg.roles)) return 'إعداد غير صالح.';
  if (cfg.wolves < 1) return 'لازم ذئب واحد على الأقل.';
  const wolfTeam = cfg.wolves + cfg.roles.filter((r) => ROLES[r] && ROLES[r].team === 'wolves').length;
  if (wolfTeam * 2 >= n) return 'الذئاب لازم يكونو أقل من نصف اللاعبين.';
  if (new Set(cfg.roles).size !== cfg.roles.length) return 'شخصية مكررة.';
  if (cfg.roles.some((r) => !SPECIAL_ORDER.includes(r))) return 'شخصية غير معروفة.';
  if (cfg.wolves + cardCount(cfg.roles) > n) return 'الشخصيات أكثر من اللاعبين.';
  return null;
}

function create(ctx) {
  const room = ctx.room;
  let s = null;
  let timer = null;

  const isConn = (id) => { const p = room.players.find((x) => x.id === id); return !!p && p.connected; };
  const roleOf = (id) => s.roles[id];
  const isWolf = (id) => !!ROLES[s.roles[id]] && ROLES[s.roles[id]].team === 'wolves';
  const teamOf = (id) => ROLES[roleOf(id)].team;
  const aliveIds = () => s.players.filter((id) => s.alive.has(id));
  const nm = (id) => s.names[id];

  function setTimer(ms, fn) { clearTimeout(timer); s.deadline = Date.now() + ms; timer = setTimeout(fn, ms); }
  function clearTimer() { clearTimeout(timer); timer = null; if (s) s.deadline = 0; }
  const say = (text, kind = 'info') => { s.log.push({ text, kind }); };
  const note = (id, text) => { (s.notes[id] = s.notes[id] || []).push(text); };

  function neighbors(id) {
    const al = aliveIds();
    const i = al.indexOf(id);
    if (i === -1 || al.length < 2) return [];
    const left = al[(i - 1 + al.length) % al.length];
    const right = al[(i + 1) % al.length];
    return left === right ? [left] : [left, right];
  }

  // ───────── الإعداد ─────────
  function startSetup() {
    const players = room.players.map((p) => p.id);
    const names = {};
    room.players.forEach((p) => { names[p.id] = p.name; });
    s = {
      phase: 'setup', players, names, config: defaultConfig(players.length),
      roles: {}, alive: new Set(players), revealed: {}, lovers: null,
      log: [], notes: {}, ready: new Set(), pending: [], hunterNext: null,
      nightNo: 0, dayNo: 0, night: null, votes: {}, readyVote: new Set(),
      potions: { heal: true, poison: true }, guardianLast: null, elderUsed: false,
      foxActive: true, ravenMark: null, result: null, deadline: 0,
      model: null, infectUsed: false, wolfDied: false, curse: null, judgeUsed: false, extraVote: false,
    };
    ctx.push();
  }

  function deal() {
    const n = s.players.length;
    const pool = [];
    for (let i = 0; i < s.config.wolves; i++) pool.push('wolf');
    for (const r of s.config.roles) pool.push(...cardsOf(r));
    while (pool.length < n) pool.push('villager');
    const shuffled = shuffle(pool);
    s.players.forEach((id, i) => { s.roles[id] = shuffled[i]; });
    s.phase = 'deal';
    s.ready = new Set();
    setTimer(T.deal, beginNight);
    ctx.push();
  }

  // ───────── الليل ─────────
  const hasRole = (role) => role === 'wolf' || s.config.roles.includes(role);

  function stepExists(step, no) {
    if (FIRST_NIGHT_ONLY.includes(step)) return no === 1 && hasRole(STEP_ROLE[step]);
    return hasRole(STEP_ROLE[step]);
  }

  function stepActors(step) {
    const role = STEP_ROLE[step];
    let list = step === 'wolves' ? aliveIds().filter(isWolf) : aliveIds().filter((id) => roleOf(id) === role);
    if (step === 'bigwolf' && s.wolfDied) list = [];
    if (step === 'infect') {
      const v = s.night && s.night.victim;
      if (s.infectUsed || !v || !s.alive.has(v) || isWolf(v)) list = [];
    }
    if (step === 'fox' && !s.foxActive) list = [];
    if (step === 'witch' && !s.potions.heal && !s.potions.poison) list = [];
    return list;
  }

  function beginNight() {
    if (!s || (s.phase !== 'deal' && s.phase !== 'vote' && s.phase !== 'hunter' && s.phase !== 'day')) return;
    s.nightNo += 1;
    if (s.nightNo === 3) wakeDrunk();
    if (s.nightNo === 1 && hasRole('mayor')) {
      const mayor = s.players.find((id) => roleOf(id) === 'mayor');
      say(`🎖️ العمدة هو ${nm(mayor)}، وصوته يتحسب بصوتين.`);
    }
    say(`🌙 الليلة ${s.nightNo}: القرية نامت…`, 'night');
    s.phase = 'night';
    s.night = {
      no: s.nightNo,
      steps: STEP_ORDER.filter((st) => stepExists(st, s.nightNo)),
      idx: -1, done: new Set(), wolfVotes: {}, victim: null, protect: null,
      healed: false, poison: null, lgPeeked: false, lgDetected: false, started: false,
    };
    nextStep();
  }

  function wakeDrunk() {
    const pool = s.config.roles.filter((r) => ROLES[r] && ROLES[r].team === 'village' && !GROUP[r] && !['cupid', 'mayor', 'drunk'].includes(r));
    for (const id of aliveIds().filter((x) => roleOf(x) === 'drunk')) {
      const nr = pool.length ? pick(pool) : 'villager';
      s.roles[id] = nr;
      note(id, `🍺 فقت من السكر! دورك الحقيقي: ${ROLES[nr].icon} ${ROLES[nr].name}.`);
    }
  }

  const curStep = () => (s.night && s.night.idx >= 0 ? s.night.steps[s.night.idx] : null);

  function nextStep() {
    const nt = s.night;
    nt.idx += 1;
    nt.done = new Set();
    if (nt.idx >= nt.steps.length) return resolveNight();
    const step = nt.steps[nt.idx];
    if (stepActors(step).length === 0) {
      if (step === 'wolves') finalizeWolves();
      setTimer(T.fake(), nextStep);
    } else {
      setTimer(step === 'wolves' ? T.wolves : T.step, () => endStep());
    }
    ctx.push();
  }

  function endStep() {
    const step = curStep();
    if (!step) return;
    if (step === 'wolves') finalizeWolves();
    if (step === 'guardian' && s.night.protect === null) s.guardianLast = null;
    nextStep();
  }

  function checkStepDone() {
    if (!s || s.phase !== 'night') return;
    const step = curStep();
    if (!step) return;
    const actors = stepActors(step);
    if (actors.length === 0 || actors.every((id) => s.night.done.has(id))) {
      clearTimer();
      endStep();
    } else ctx.push();
  }

  function finalizeWolves() {
    const nt = s.night;
    const tally = {};
    for (const t of Object.values(nt.wolfVotes)) tally[t] = (tally[t] || 0) + 1;
    let victim = null;
    const max = Math.max(0, ...Object.values(tally));
    if (max > 0) victim = pick(Object.keys(tally).filter((k) => tally[k] === max));
    if (nt.lgDetected) {
      const lg = aliveIds().find((id) => roleOf(id) === 'little_girl');
      if (lg) victim = lg; // اكتشفوها: هي الضحية
    }
    nt.victim = victim;
  }

  function resolveNight() {
    const nt = s.night;
    clearTimer();
    s.phase = 'morning';
    say(`🌅 طلع الصباح (اليوم ${s.nightNo})`, 'info');
    const deaths = [];
    if (s.curse) {
      const c = s.curse; s.curse = null;
      if (s.alive.has(c)) deaths.push([c, 'sword']);
    }
    const v = nt.victim;
    if (v && s.alive.has(v)) {
      if (nt.protect === v) { /* الحارس حماه */ }
      else if (nt.healed) { /* الساحرة أنقذته */ }
      else if (roleOf(v) === 'serial_killer') { /* ما تقتلوش الذئاب */ }
      else if (roleOf(v) === 'elder' && !s.elderUsed) s.elderUsed = true;
      else if (nt.infect === v) infectPlayer(v);
      else deaths.push([v, 'wolves']);
    }
    const v2 = nt.victim2;
    if (v2 && v2 !== v && s.alive.has(v2) && nt.protect !== v2 && roleOf(v2) !== 'serial_killer') {
      if (roleOf(v2) === 'elder' && !s.elderUsed) s.elderUsed = true;
      else deaths.push([v2, 'wolves']);
    }
    if (nt.poison && s.alive.has(nt.poison)) deaths.push([nt.poison, 'poison']);
    if (nt.killTarget && s.alive.has(nt.killTarget)) deaths.push([nt.killTarget, 'killer']);

    if (!deaths.length) say('😴 ليلة هادية، ما مات حتى واحد.');
    for (const [id, cause] of deaths) kill(id, cause);

    const bear = aliveIds().find((id) => roleOf(id) === 'bear');
    if (bear && neighbors(bear).some(isWolf)) say('🐻 الدب زمجر! فيه ذئب بين جيران مروض الدب.');

    settle(startDay);
  }

  function infectPlayer(v) {
    s.roles[v] = 'wolf';
    note(v, '🧬 أبو الذئاب حوّلك لذئب! الآن أنت مع الذئاب: ' + s.players.filter((x) => x !== v && isWolf(x)).map(nm).join('، '));
    for (const w of aliveIds().filter((x) => x !== v && isWolf(x))) note(w, `🧬 ${nm(v)} تحوّل لذئب وانضم لكم.`);
  }

  // أول ذئب حي على يسار اللاعب (حسب ترتيب الجلوس)
  function wolfOnLeft(id) {
    const n = s.players.length;
    const i = s.players.indexOf(id);
    for (let k = 1; k < n; k++) {
      const c = s.players[(i - k + n) % n];
      if (s.alive.has(c) && isWolf(c)) return c;
    }
    return null;
  }

  // ───────── الموت ─────────
  function kill(id, cause) {
    if (!s.alive.has(id)) return;
    if (isWolf(id)) s.wolfDied = true;
    if (cause === 'wolves' && roleOf(id) === 'knight') s.curse = wolfOnLeft(id);
    s.alive.delete(id);
    s.revealed[id] = roleOf(id);
    const r = ROLES[roleOf(id)];
    say(`${r.icon} ${nm(id)} ${CAUSE[cause]} — دوره: ${r.name}`, 'death');
    if (s.lovers && s.lovers.includes(id)) {
      const other = s.lovers.find((x) => x !== id);
      if (s.alive.has(other)) kill(other, 'love');
    }
    if (roleOf(id) === 'hunter' && cause !== 'left') s.pending.push(id);
    if (s.model === id) {
      const wc = aliveIds().find((x) => roleOf(x) === 'wild_child');
      if (wc) {
        s.roles[wc] = 'wolf';
        note(wc, `🧒 قدوتك ${nm(id)} مات! تحوّلت لذئب. رفاقك: ` + s.players.filter((x) => x !== wc && s.alive.has(x) && isWolf(x)).map(nm).join('، '));
      }
      s.model = null;
    }
  }

  function checkWin() {
    const al = aliveIds();
    if (al.length === 0) return { winner: 'draw' };
    if (s.lovers && al.length === 2 && al.every((id) => s.lovers.includes(id)) && teamOf(s.lovers[0]) !== teamOf(s.lovers[1])) {
      return { winner: 'lovers' };
    }
    const sk = al.filter((id) => roleOf(id) === 'serial_killer');
    if (sk.length) return al.length === 1 ? { winner: 'killer' } : null; // القاتل لازم يموت أو يبقى وحدو
    const w = al.filter(isWolf).length;
    if (w === 0) return { winner: 'village' };
    if (w >= al.length - w) return { winner: 'wolves' };
    return null;
  }

  function settle(next) {
    if (s.pending.length) {
      s.phase = 'hunter';
      s.hunterNext = next;
      setTimer(T.hunter, () => shoot(null));
      ctx.push();
      return;
    }
    const w = checkWin();
    if (w) return finishGame(w);
    next();
  }

  function shoot(target) {
    if (!s || s.phase !== 'hunter') return;
    clearTimer();
    s.pending.shift();
    if (target && s.alive.has(target)) kill(target, 'hunter');
    else say('🏹 الصياد ما رمى حتى سهم.');
    const next = s.hunterNext;
    settle(next);
  }

  function finishGame(res) {
    clearTimer();
    let winners = [];
    if (res.winner === 'village') winners = s.players.filter((id) => teamOf(id) === 'village');
    else if (res.winner === 'wolves') winners = s.players.filter(isWolf);
    else if (res.winner === 'lovers') winners = s.lovers.slice();
    else if (res.winner === 'tanner') winners = [res.tannerId];
    else if (res.winner === 'angel') winners = [res.angelId];
    else if (res.winner === 'killer') winners = aliveIds();
    s.result = { winner: res.winner, winners };
    s.phase = 'over';
    ctx.push();
  }

  // ───────── النهار ─────────
  function startDay() {
    s.dayNo += 1;
    s.phase = 'day';
    s.readyVote = new Set();
    if (s.ravenMark && s.alive.has(s.ravenMark)) say(`🪶 الغراب علّم ${nm(s.ravenMark)}: يبدا التصويت بـ +2 صوت ضده.`);
    else s.ravenMark = null;
    setTimer(T.discuss, startVote);
    ctx.push();
  }

  function startVote() {
    if (!s || s.phase !== 'day') return;
    s.phase = 'vote';
    s.votes = {};
    setTimer(T.vote, resolveVote);
    ctx.push();
  }

  function checkVotes() {
    const need = aliveIds().filter(isConn);
    if (need.length && need.every((id) => id in s.votes)) resolveVote();
    else ctx.push();
  }

  function resolveVote() {
    if (!s || s.phase !== 'vote') return;
    clearTimer();
    const weights = {};
    const byTarget = {};
    for (const [voter, t] of Object.entries(s.votes)) {
      if (t === 'skip' || !s.alive.has(voter)) continue;
      weights[t] = (weights[t] || 0) + (roleOf(voter) === 'mayor' ? 2 : 1);
      (byTarget[t] = byTarget[t] || []).push(nm(voter));
    }
    const mark = s.ravenMark && s.alive.has(s.ravenMark) ? s.ravenMark : null;
    if (mark) weights[mark] = (weights[mark] || 0) + 2;

    const parts = Object.keys(weights).map((t) => `${nm(t)} (${weights[t]})${byTarget[t] ? ' ← ' + byTarget[t].join('، ') : ''}${t === mark ? ' 🪶' : ''}`);
    say(parts.length ? `🗳️ نتيجة التصويت: ${parts.join(' | ')}` : '🗳️ ما صوّتو حتى واحد.', 'vote');

    const max = Math.max(0, ...Object.values(weights));
    const top = Object.keys(weights).filter((t) => weights[t] === max);
    s.ravenMark = null;

    if (max > 0 && top.length === 1) {
      const id = top[0];
      if (roleOf(id) === 'tanner') {
        kill(id, 'vote');
        return finishGame({ winner: 'tanner', tannerId: id });
      }
      if (roleOf(id) === 'angel' && s.dayNo === 1) {
        kill(id, 'vote');
        return finishGame({ winner: 'angel', angelId: id });
      }
      kill(id, 'vote');
    } else {
      say('⚖️ تعادل أو ما كاينش أغلبية: ما تعدم حد.');
    }
    if (s.extraVote) {
      s.extraVote = false;
      say('⚖️ تصويت إضافي بطلب من القاضي!');
      return settle(() => { s.phase = 'day'; startVote(); });
    }
    settle(beginNight);
  }

  // ───────── أفعال اللاعبين ─────────
  const aliveTarget = (t) => typeof t === 'string' && s.alive.has(t);

  function handleAct(pid, data) {
    if (s.phase !== 'night') return fail('مش وقتها.');
    const step = curStep();
    if (!step || !stepActors(step).includes(pid)) return fail('مش دورك.');
    const nt = s.night;
    if (nt.done.has(pid) && step !== 'wolves') return fail('ديجا خدمت قدرتك.');
    const d = data || {};

    switch (step) {
      case 'troublemaker': {
        const t = d.targets;
        if (!Array.isArray(t) || t.length !== 2 || t[0] === t[1] || !t.every(aliveTarget) || t.includes(pid)) return fail('اختار لاعبين آخرين مختلفين.');
        const [a, b] = t;
        [s.roles[a], s.roles[b]] = [s.roles[b], s.roles[a]];
        for (const id of t) { const r = ROLES[roleOf(id)]; note(id, `🃏 المشعوذ بدّل دورك! دورك الجديد: ${r.icon} ${r.name}.`); }
        note(pid, `🃏 بدّلت دور ${nm(a)} و${nm(b)}.`);
        break;
      }
      case 'wildchild': {
        if (!aliveTarget(d.target) || d.target === pid) return fail('اختيار غير صالح.');
        s.model = d.target;
        note(pid, `🧒 اخترت ${nm(d.target)} قدوة. إذا مات تتحول لذئب.`);
        break;
      }
      case 'mystic': {
        if (!aliveTarget(d.target) || d.target === pid) return fail('اختيار غير صالح.');
        const r = ROLES[roleOf(d.target)];
        note(pid, `🌫️ الليلة ${nt.no}: ${nm(d.target)} هو ${r.icon} ${r.name}.`);
        break;
      }
      case 'bigwolf': {
        if (d.skip) break;
        if (!aliveTarget(d.target) || isWolf(d.target)) return fail('اختار واحد من القرية.');
        nt.victim2 = d.target;
        note(pid, `👹 ضحيتك الثانية الليلة: ${nm(d.target)}.`);
        break;
      }
      case 'killer': {
        if (d.skip) break;
        if (!aliveTarget(d.target) || d.target === pid) return fail('اختيار غير صالح.');
        nt.killTarget = d.target;
        note(pid, `🔪 الليلة ${nt.no}: قتلت ${nm(d.target)}.`);
        break;
      }
      case 'infect': {
        if (d.skip) break;
        if (!d.infect) return fail('اختار تصرف.');
        nt.infect = nt.victim;
        s.infectUsed = true;
        note(pid, `🧬 حوّلت ${nm(nt.victim)} لذئب (إلا إذا نجا من الهجوم).`);
        break;
      }
      case 'cupid': {
        const t = d.targets;
        if (!Array.isArray(t) || t.length !== 2 || t[0] === t[1] || !t.every(aliveTarget)) return fail('اختار لاعبين مختلفين.');
        s.lovers = [t[0], t[1]];
        note(t[0], `💘 كيوبيد ربطك مع ${nm(t[1])}. إذا مات واحد فيكم يموت الآخر.`);
        note(t[1], `💘 كيوبيد ربطك مع ${nm(t[0])}. إذا مات واحد فيكم يموت الآخر.`);
        if (!t.includes(pid)) note(pid, `💘 ربطت ${nm(t[0])} و${nm(t[1])}.`);
        break;
      }
      case 'guardian': {
        if (d.skip) { nt.protect = null; s.guardianLast = null; break; }
        if (!aliveTarget(d.target)) return fail('اختيار غير صالح.');
        if (d.target === s.guardianLast) return fail('ما تقدرش تحمي نفس الشخص ليلتين ورا بعض.');
        nt.protect = d.target;
        s.guardianLast = d.target;
        note(pid, `🛡️ حميت ${nm(d.target)} الليلة ${nt.no}.`);
        break;
      }
      case 'seer': {
        if (!aliveTarget(d.target) || d.target === pid) return fail('اختيار غير صالح.');
        const shown = roleOf(d.target) === 'disguised_wolf' ? 'villager' : roleOf(d.target);
        const r = ROLES[shown];
        note(pid, `🔮 الليلة ${nt.no}: ${nm(d.target)} هو ${r.icon} ${r.name}.`);
        break;
      }
      case 'fox': {
        if (!aliveTarget(d.target)) return fail('اختيار غير صالح.');
        const group = [d.target, ...neighbors(d.target)];
        const found = group.some(isWolf);
        note(pid, `🦊 الليلة ${nt.no}: فحصت ${group.map(nm).join('، ')} → ${found ? 'فيهم ذئب 🐺' : 'ما فيهمش ذئب'}.`);
        if (!found) { s.foxActive = false; note(pid, '🦊 ما لقيتش ذئب، ضاعت قدرتك.'); }
        break;
      }
      case 'raven': {
        if (d.skip) break;
        if (!aliveTarget(d.target) || d.target === pid) return fail('اختيار غير صالح.');
        s.ravenMark = d.target;
        note(pid, `🐦 علّمت ${nm(d.target)} للتصويت الجاي.`);
        break;
      }
      case 'wolves': {
        if (!aliveTarget(d.target) || isWolf(d.target)) return fail('اختار واحد من القرية.');
        nt.wolfVotes[pid] = d.target;
        break;
      }
      case 'witch': {
        if (d.skip) break;
        if (d.heal) {
          if (!s.potions.heal) return fail('جرعة الإنقاذ استعملتها.');
          if (!nt.victim) return fail('ما كاينش ضحية باش تنقذها.');
          s.potions.heal = false;
          nt.healed = true;
          note(pid, `🧪 أنقذت ${nm(nt.victim)}.`);
        } else if (d.poison) {
          if (!s.potions.poison) return fail('جرعة السم استعملتها.');
          if (!aliveTarget(d.poison) || d.poison === pid) return fail('اختيار غير صالح.');
          s.potions.poison = false;
          nt.poison = d.poison;
          note(pid, `☠️ سمّمت ${nm(d.poison)}.`);
        } else return fail('اختار تصرف.');
        break;
      }
      default:
        return fail('مش وقتها.');
    }
    nt.done.add(pid);
    checkStepDone();
    return ok();
  }

  function handlePeek(pid) {
    if (s.phase !== 'night' || curStep() !== 'wolves') return fail('مش وقتها.');
    if (roleOf(pid) !== 'little_girl' || !s.alive.has(pid)) return fail('مش دورك.');
    const nt = s.night;
    if (nt.lgPeeked) return fail('تجسست ديجا الليلة.');
    nt.lgPeeked = true;
    const wolves = aliveIds().filter(isWolf);
    const w = pick(wolves);
    if (Math.random() < 0.3) {
      nt.lgDetected = true;
      note(pid, `👧 الليلة ${nt.no}: شفتي ${nm(w)} ذئب… لكن الذئاب حسّو بيك! راك في خطر.`);
    } else {
      note(pid, `👧 الليلة ${nt.no}: تجسست وعرفتي أن ${nm(w)} ذئب.`);
    }
    ctx.push();
    return ok();
  }

  function handle(pid, action, data) {
    if (!s) return fail('اللعبة ما بدات.');
    if (!s.players.includes(pid)) return fail('أنت مش في هذه اللعبة.');
    const isHost = room.hostId === pid;
    const alive = s.alive.has(pid);

    switch (action) {
      case 'config': {
        if (s.phase !== 'setup') return fail('مش وقتها.');
        if (!isHost) return fail('برك صاحب الغرفة يغيّر الإعداد.');
        const cfg = { wolves: Number(data && data.wolves), roles: data && data.roles };
        const err = configError(cfg, s.players.length);
        if (err) return fail(err);
        s.config = { wolves: cfg.wolves, roles: SPECIAL_ORDER.filter((r) => cfg.roles.includes(r)) };
        ctx.push();
        return ok();
      }
      case 'deal': {
        if (s.phase !== 'setup') return fail('مش وقتها.');
        if (!isHost) return fail('برك صاحب الغرفة يوزّع الأدوار.');
        const err = configError(s.config, s.players.length);
        if (err) return fail(err);
        deal();
        return ok();
      }
      case 'ready': {
        if (s.phase !== 'deal') return fail('مش وقتها.');
        s.ready.add(pid);
        const need = s.players.filter(isConn);
        if (need.every((id) => s.ready.has(id))) { clearTimer(); beginNight(); } else ctx.push();
        return ok();
      }
      case 'act': return handleAct(pid, data);
      case 'peek': return handlePeek(pid);
      case 'shoot': {
        if (s.phase !== 'hunter' || s.pending[0] !== pid) return fail('مش دورك.');
        const t = data && data.target;
        if (t && (!aliveTarget(t) || t === pid)) return fail('اختيار غير صالح.');
        shoot(t || null);
        return ok();
      }
      case 'readyVote': {
        if (s.phase !== 'day' || !alive) return fail('مش وقتها.');
        if (s.readyVote.has(pid)) s.readyVote.delete(pid); else s.readyVote.add(pid);
        if (s.readyVote.size * 2 > aliveIds().length) { clearTimer(); startVote(); } else ctx.push();
        return ok();
      }
      case 'judge': {
        if ((s.phase !== 'day' && s.phase !== 'vote') || !alive || roleOf(pid) !== 'judge') return fail('مش وقتها.');
        if (s.judgeUsed) return fail('استعملت قدرتك ديجا.');
        s.judgeUsed = true;
        s.extraVote = true;
        say(`⚖️ القاضي ${nm(pid)} كشف هويتو وطلب تصويت إضافي بعد هذا التصويت.`);
        ctx.push();
        return ok();
      }
      case 'skipDiscuss': {
        if (s.phase !== 'day') return fail('مش وقتها.');
        if (!isHost) return fail('برك صاحب الغرفة.');
        clearTimer();
        startVote();
        return ok();
      }
      case 'vote': {
        if (s.phase !== 'vote' || !alive) return fail('مش وقت التصويت.');
        const t = data && data.target;
        if (data && data.skip) s.votes[pid] = 'skip';
        else if (aliveTarget(t) && t !== pid) s.votes[pid] = t;
        else return fail('اختيار غير صالح.');
        checkVotes();
        return ok();
      }
      case 'again': {
        if (s.phase !== 'over') return fail('اللعبة ما خلصتش.');
        if (!isHost) return fail('برك صاحب الغرفة.');
        clearTimer();
        startSetup();
        return ok();
      }
      case 'end': {
        if (!isHost) return fail('برك صاحب الغرفة.');
        ctx.end('رجعنا للغرفة.');
        return ok();
      }
      default:
        return fail('أمر غير معروف.');
    }
  }

  // ───────── خروج لاعب / انقطاع ─────────
  function onPlayerRemoved(id) {
    if (!s || !s.players.includes(id)) return;
    if (s.phase === 'setup') {
      s.players = s.players.filter((x) => x !== id);
      s.alive.delete(id);
      if (s.players.length < MIN_PLAYERS) return ctx.end('خرجو لاعبين وما بقاوش بزاف، رجعنا للغرفة.');
      if (configError(s.config, s.players.length)) s.config = defaultConfig(s.players.length);
      return ctx.push();
    }
    if (s.phase === 'over') {
      s.players = s.players.filter((x) => x !== id);
      if (s.players.length < MIN_PLAYERS) return ctx.end('خرجو لاعبين، رجعنا للغرفة.');
      return ctx.push();
    }
    if (!s.alive.has(id)) return ctx.push();
    if (s.players.length - 1 < MIN_PLAYERS && aliveIds().length - 1 < 2) return ctx.end('ما بقاوش لاعبين كفاية، رجعنا للغرفة.');

    // نحسبه ميت (بدون سهم الصياد)
    kill(id, 'left');
    s.ready.delete(id);
    delete s.votes[id];
    s.readyVote.delete(id);
    const w = checkWin();
    if (w && s.phase !== 'hunter') return finishGame(w);

    if (s.phase === 'deal') { const need = s.players.filter((x) => isConn(x) && s.alive.has(x)); if (need.every((x) => s.ready.has(x))) { clearTimer(); return beginNight(); } }
    if (s.phase === 'night') return checkStepDone();
    if (s.phase === 'hunter') {
      s.pending = s.pending.filter((x) => s.alive.has(x) || s.pending[0] === x);
      return ctx.push();
    }
    if (s.phase === 'vote') return checkVotes();
    if (s.phase === 'day' && s.readyVote.size * 2 > aliveIds().length) { clearTimer(); return startVote(); }
    ctx.push();
  }

  function onConnectionChange() {
    if (!s) return;
    if (s.phase === 'deal') {
      const need = s.players.filter(isConn);
      if (need.length && need.every((id) => s.ready.has(id))) { clearTimer(); return beginNight(); }
    }
    if (s.phase === 'vote') return checkVotes();
    ctx.push();
  }

  // ───────── ما يشوفه كل لاعب ─────────
  function targetsFor(pid, step) {
    const al = aliveIds();
    switch (step) {
      case 'cupid': return al;
      case 'guardian': return al.filter((id) => id !== s.guardianLast);
      case 'seer': case 'raven': return al.filter((id) => id !== pid);
      case 'fox': return al;
      case 'wolves': return al.filter((id) => !isWolf(id));
      case 'witch': return al.filter((id) => id !== pid);
      case 'troublemaker': case 'wildchild': case 'mystic': case 'killer': return al.filter((id) => id !== pid);
      case 'bigwolf': return al.filter((id) => !isWolf(id));
      default: return [];
    }
  }

  function view(pid) {
    const inGame = s.players.includes(pid);
    const alive = s.alive.has(pid);
    const role = s.roles[pid] || null;
    const over = s.phase === 'over';
    const showAll = over || (inGame && !alive && s.phase !== 'setup');
    const wolfStep = s.phase === 'night' && curStep() === 'wolves';

    const v = {
      game: 'werewolf',
      phase: s.phase,
      day: s.dayNo,
      night: s.nightNo,
      names: s.names,
      config: s.config,
      cardCount: cardCount(s.config.roles),
      rolesMeta: ROLES,
      specials: SPECIAL_ORDER,
      players: s.players.map((id) => ({
        id, name: s.names[id], alive: s.alive.has(id), connected: isConn(id),
        role: showAll ? s.roles[id] || null : s.revealed[id] || null,
        ready: s.ready.has(id) || s.readyVote.has(id),
        voted: id in s.votes,
      })),
      you: {
        id: pid, isHost: room.hostId === pid, inGame, alive, role,
        lover: s.lovers && s.lovers.includes(pid) ? s.lovers.find((x) => x !== pid) : null,
        pack: role && isWolf(pid) ? s.players.filter((id) => id !== pid && isWolf(id)) : null,
        kin: role === 'sister' || role === 'brother' ? s.players.filter((id) => id !== pid && s.roles[id] === role) : null,
        judgeCan: role === 'judge' && alive && !s.judgeUsed && (s.phase === 'day' || s.phase === 'vote'),
      },
      log: s.log.slice(-80),
      notes: s.notes[pid] || [],
      remainingMs: s.deadline ? Math.max(0, s.deadline - Date.now()) : 0,
      act: null,
      acted: false,
      mayorId: s.config.roles.includes('mayor') && s.nightNo >= 1 ? s.players.find((id) => s.roles[id] === 'mayor') || null : null,
      result: over ? s.result : null,
      minPlayers: MIN_PLAYERS,
    };
    if (s.phase === 'setup') v.suggest = defaultConfig(s.players.length);

    if (s.phase === 'night' && inGame && alive) {
      const step = curStep();
      if (step && stepActors(step).includes(pid)) {
        v.acted = s.night.done.has(pid) && step !== 'wolves';
        v.act = { step, targets: targetsFor(pid, step) };
        if (step === 'guardian') v.act.last = s.guardianLast;
        if (step === 'wolves') v.act.votes = s.night.wolfVotes; // الذئاب يشوفو أصوات بعضهم
        if (step === 'wolves') v.act.mine = s.night.wolfVotes[pid] || null;
        if (step === 'infect') v.act.victim = s.night.victim;
        if (step === 'witch') {
          v.act.victim = s.night.victim;
          v.act.potions = { ...s.potions };
        }
      } else if (wolfStep && role === 'little_girl' && !s.night.lgPeeked) {
        v.act = { step: 'peek' };
      }
    }
    if (s.phase === 'hunter' && s.pending[0] === pid) {
      v.act = { step: 'hunter', targets: aliveIds().filter((id) => id !== pid) };
    }
    if (s.phase === 'hunter') v.hunterId = s.pending[0] || null;
    if (s.phase === 'vote') {
      v.myVote = s.votes[pid] || null;
      v.voteTargets = aliveIds().filter((id) => id !== pid);
      v.raven = s.ravenMark && s.alive.has(s.ravenMark) ? s.ravenMark : null;
    }
    if (s.phase === 'day') {
      v.readyCount = s.readyVote.size;
      v.needReady = Math.floor(aliveIds().length / 2) + 1;
      v.raven = s.ravenMark && s.alive.has(s.ravenMark) ? s.ravenMark : null;
    }
    return v;
  }

  // الشات: ليلاً الذئاب فقط يتكلمو بينهم، والأموات عندهم قناتهم (ما يكلموش الأحياء)
  function chatPolicy(pid) {
    const open = { send: ['all'], read: ['all'], note: '' };
    if (!s || !s.players.includes(pid)) return open;
    if (s.phase === 'setup' || s.phase === 'deal') return open;
    if (s.phase === 'over') return { send: ['all'], read: ['all', 'wolves', 'dead'], note: '' };
    const alive = s.alive.has(pid);
    if (!alive) return { send: ['dead'], read: ['all', 'wolves', 'dead'], note: '💀 أنت ميت: تتكلم مع الأموات برك' };
    const wolf = isWolf(pid);
    const medium = s.roles[pid] === 'medium';
    const read = wolf ? ['all', 'wolves'] : medium ? ['all', 'dead'] : ['all'];
    if (s.phase === 'night') {
      return wolf
        ? { send: ['wolves'], read, note: '🐺 شات الذئاب (الباقي ما يشوفوش)' }
        : medium
          ? { send: ['dead'], read, note: '👻 الوسيط: تكلم الأموات (الباقي ما يشوفوش)' }
          : { send: [], read, note: '🌙 الليل: القرية نايمة، ما تقدرش تكتب' };
    }
    return { send: ['all'], read, note: '' };
  }

  function destroy() { clearTimeout(timer); timer = null; s = null; }

  return { start: startSetup, handle, view, onPlayerRemoved, onConnectionChange, destroy, chatPolicy, ...(FAST ? { _s: () => s } : {}) };
}

module.exports = { create, MIN_PLAYERS, defaultConfig, configError };
