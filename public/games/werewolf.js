// واجهة لوغارو — ترسم اللي يرسله الخادم فقط.
(() => {
  const S = window.Sahra;
  const { el } = S;

  let st = null;
  let root = null;
  let local = fresh();
  let uiKey = '';
  let recvAt = 0;
  let tick = null;
  let lastLogLen = 0;

  function fresh() { return { showRole: false, sel: [], witch: null }; }

  const nm = (id) => (st.names && st.names[id]) || '؟';
  const meta = (id) => st.rolesMeta[id];
  const me = () => st.players.find((p) => p.id === st.you.id);

  function send(action, data) {
    S.send(action, data, (r) => { if (!r.ok) S.toast(r.error); });
  }

  // ───────── العدّاد ─────────
  function startTick() {
    if (tick) return;
    tick = setInterval(() => {
      if (!root || !st) return;
      const n = root.querySelector('[data-timer]');
      if (!n) return;
      const left = Math.max(0, Math.ceil((st.remainingMs - (performance.now() - recvAt)) / 1000));
      n.textContent = left + ' ث';
      n.classList.toggle('low', left <= 5);
    }, 250);
  }

  // ───────── أجزاء مشتركة ─────────
  const TITLES = {
    setup: '⚙️ إعداد اللعبة', deal: '🃏 وزّعنا الأدوار', night: '🌙 الليل', morning: '🌅 الصباح',
    hunter: '🏹 الصياد', day: '☀️ النهار', vote: '🗳️ التصويت', over: '🏁 خلصت اللعبة',
  };

  function header() {
    const n = st.phase === 'night' ? `الليلة ${st.night}` : st.day ? `اليوم ${st.day}` : '';
    return el('div', { class: 'g-head' },
      el('div', {},
        n ? el('div', { class: 'muted small', text: n }) : null,
        el('div', { class: 'g-cat', text: TITLES[st.phase] || '' }),
      ),
      st.remainingMs ? el('span', { class: 'chip timer', 'data-timer': '' }) : null,
    );
  }

  function deadBanner() {
    if (st.phase === 'setup' || st.phase === 'over' || st.you.alive) return null;
    return el('div', { class: 'ghost-banner', text: '👻 أنت ميت. تتفرّج وتشوف كل الأدوار، ولكن ما تتكلمش 🤐' });
  }

  function roleCard(big) {
    const role = st.you.role;
    if (!role) return null;
    const m = meta(role);
    const shown = big ? local.showRole : local.showRole;
    const toggle = () => { local.showRole = !local.showRole; rerender(); };
    if (!shown) {
      return el('button', { class: 'secret hidden' + (big ? ' big' : ''), type: 'button', onclick: toggle },
        big ? '👀 اضغط باش تشوف دورك (ما تورّيهاش لحد)' : '👁️ شوف دوري');
    }
    const kids = [
      el('div', { class: 'role-ico', text: m.icon }),
      el('div', { class: 'sec-title', text: m.name }),
      el('div', { class: 'sec-sub', text: m.desc }),
    ];
    if (st.you.kin && st.you.kin.length) kids.push(el('div', { class: 'pack love', text: (role === 'sister' ? '👭 أختك: ' : '👬 إخوتك: ') + st.you.kin.map(nm).join('، ') }));
    if (st.you.pack && st.you.pack.length) kids.push(el('div', { class: 'pack', text: '🐺 رفاقك الذئاب: ' + st.you.pack.map(nm).join('، ') }));
    if (st.you.lover) kids.push(el('div', { class: 'pack love', text: '💘 حبيبك: ' + nm(st.you.lover) }));
    return el('button', { class: 'secret shown role-' + m.team + (big ? ' big' : ''), type: 'button', onclick: toggle }, kids);
  }

  function notesBox() {
    if (!st.notes.length) return null;
    return el('div', { class: 'card notes' },
      el('h2', { text: '🗒️ معلوماتك السرية' }),
      el('ul', {}, st.notes.map((t) => el('li', { text: t }))));
  }

  function logBox() {
    if (!st.log.length) return null;
    const box = el('div', { class: 'wlog', 'data-log': '' }, st.log.map((l) => el('div', { class: 'ln ' + l.kind, text: l.text })));
    return el('div', { class: 'card' }, el('h2', { text: '📜 شنو صرا' }), box);
  }

  function playersBoard() {
    return el('div', { class: 'card' },
      el('h2', {}, 'اللاعبين ', el('span', { class: 'pill', text: `${st.players.filter((p) => p.alive).length} أحياء` })),
      el('div', { class: 'board' }, st.players.map((p) => {
        const tags = [];
        if (p.id === st.mayorId) tags.push('🎖️');
        if (st.you.lover === p.id) tags.push('💘');
        if (st.you.pack && st.you.pack.includes(p.id)) tags.push('🐺');
        if (st.you.kin && st.you.kin.includes(p.id)) tags.push('🤝');
        if (st.phase === 'vote' && p.voted) tags.push('✔️');
        if ((st.phase === 'deal' || st.phase === 'day') && p.ready) tags.push('✅');
        const r = p.role ? meta(p.role) : null;
        return el('div', { class: 'brow' + (p.id === st.you.id ? ' me' : '') + (p.alive ? '' : ' dead') },
          el('span', { class: 'dot' + (p.connected ? '' : ' off') }),
          el('span', { class: 'bn', text: p.name }),
          tags.length ? el('span', { class: 'tags', text: tags.join(' ') }) : null,
          r ? el('span', { class: 'rl', text: `${r.icon} ${r.name}` }) : null,
          !p.alive ? el('span', { class: 'rip', text: '💀' }) : null,
        );
      })));
  }

  function targetGrid(targets, { selected, onPick, disabledIds }) {
    return el('div', { class: 'vote-grid' }, targets.map((id) => {
      const picked = Array.isArray(selected) ? selected.includes(id) : selected === id;
      const dis = disabledIds && disabledIds.includes(id);
      return el('button', {
        class: 'vote' + (picked ? ' picked' : ''), type: 'button', disabled: dis ? 'disabled' : null,
        onclick: () => onPick(id),
      }, el('span', { text: nm(id) + (id === st.you.id ? ' (أنت)' : '') }), picked ? el('span', { class: 'chk', text: '✓' }) : null);
    }));
  }

  // ───────── المراحل ─────────
  function viewSetup() {
    const cfg = st.config;
    const n = st.players.length;
    const villagers = n - cfg.wolves - st.cardCount;
    const setCfg = (patch) => send('config', { wolves: cfg.wolves, roles: cfg.roles, ...patch });
    const summary = el('p', { class: 'muted center', text: `${n} لاعبين: 🐺 ${cfg.wolves} ذئاب · ✨ ${st.cardCount} شخصيات خاصة · 🧑‍🌾 ${Math.max(0, villagers)} قرويين` });

    const chips = el('div', { class: 'role-chips' }, st.specials.map((id) => {
      const m = meta(id);
      const on = cfg.roles.includes(id);
      const c = el('button', {
        class: 'rchip' + (on ? ' on' : ''), type: 'button', title: m.desc,
        disabled: st.you.isHost ? null : 'disabled',
        onclick: () => setCfg({ roles: on ? cfg.roles.filter((r) => r !== id) : cfg.roles.concat(id) }),
      }, el('span', { class: 'ri', text: m.icon }), el('span', { text: m.name }));
      return c;
    }));

    const info = el('div', { class: 'role-info' }, cfg.roles.map((id) => {
      const m = meta(id);
      return el('div', { class: 'ri-row' }, el('b', { text: `${m.icon} ${m.name}: ` }), el('span', { class: 'muted', text: m.desc }));
    }));

    if (!st.you.isHost) {
      return [header(), el('div', { class: 'card' },
        el('h2', { text: 'الشخصيات اللي اختارها صاحب الغرفة' }), summary, chips, info,
        el('p', { class: 'muted center', text: 'استنى صاحب الغرفة يوزّع الأدوار…' })), playersBoard()];
    }
    return [header(), el('div', { class: 'card' },
      el('h2', { text: 'عدد الذئاب' }),
      el('div', { class: 'stepper' },
        el('button', { class: 'btn', type: 'button', text: '−', onclick: () => setCfg({ wolves: cfg.wolves - 1 }) }),
        el('span', { class: 'sv', text: String(cfg.wolves) }),
        el('button', { class: 'btn', type: 'button', text: '+', onclick: () => setCfg({ wolves: cfg.wolves + 1 }) })),
      el('h2', { text: 'الشخصيات الخاصة' }),
      el('p', { class: 'muted small', text: 'ضغطة تزيد الشخصية ولا تنقصها. الباقي يتعبّى قرويين.' }),
      chips, summary, info,
      el('div', { class: 'row-btns' },
        el('button', { class: 'btn ghost', type: 'button', text: '✨ الإعداد المقترح', onclick: () => send('config', st.suggest) }),
        el('button', { class: 'btn primary big', type: 'button', text: 'وزّع الأدوار 🎲', onclick: () => send('deal') }))),
      playersBoard()];
  }

  function viewDeal() {
    const ready = st.players.filter((p) => p.ready).length;
    return [header(),
      el('div', { class: 'card' },
        el('p', { class: 'muted', text: 'كل واحد يشوف بطاقته بروحه. خبّي دورك على الباقي.' }),
        roleCard(true),
        me().ready
          ? el('p', { class: 'muted center', text: `استنى الباقي… (${ready}/${st.players.length})` })
          : el('button', { class: 'btn primary big', type: 'button', disabled: local.showRole ? null : 'disabled', text: 'جاهز ✅', onclick: () => send('ready') })),
      playersBoard()];
  }

  function nightAction() {
    const a = st.act;
    if (!a) return null;
    const pick = (id) => send('act', { target: id });

    switch (a.step) {
      case 'cupid':
        return el('div', { class: 'card act' },
          el('h2', { text: '💘 اختار العاشقين' }),
          el('p', { class: 'muted small', text: 'اختار لاعبين اثنين (تقدر تختار روحك).' }),
          targetGrid(a.targets, {
            selected: local.sel,
            onPick: (id) => { local.sel = local.sel.includes(id) ? local.sel.filter((x) => x !== id) : local.sel.concat(id).slice(-2); rerender(); },
          }),
          el('button', { class: 'btn primary big', type: 'button', disabled: local.sel.length === 2 ? null : 'disabled', text: 'اربطهم 💘', onclick: () => send('act', { targets: local.sel }) }));
      case 'troublemaker':
        return el('div', { class: 'card act' },
          el('h2', { text: '🃏 بدّل دور لاعبين' }),
          el('p', { class: 'muted small', text: 'اختار لاعبين اثنين (مش أنت): يتبدلو أدوارهم.' }),
          targetGrid(a.targets, {
            selected: local.sel,
            onPick: (id) => { local.sel = local.sel.includes(id) ? local.sel.filter((x) => x !== id) : local.sel.concat(id).slice(-2); rerender(); },
          }),
          el('button', { class: 'btn primary big', type: 'button', disabled: local.sel.length === 2 ? null : 'disabled', text: 'بدّل 🃏', onclick: () => send('act', { targets: local.sel }) }));
      case 'wildchild':
        return el('div', { class: 'card act' }, el('h2', { text: '🧒 اختار قدوتك' }),
          el('p', { class: 'muted small', text: 'إذا مات، تتحول لذئب.' }), targetGrid(a.targets, { onPick: pick }));
      case 'mystic':
        return el('div', { class: 'card act wolf' }, el('h2', { text: '🌫️ شكون تكشف دوره؟' }), targetGrid(a.targets, { onPick: pick }));
      case 'bigwolf':
        return el('div', { class: 'card act wolf' },
          el('h2', { text: '👹 ضحيتك الثانية' }),
          el('p', { class: 'muted small', text: 'ما دام ما مات حتى ذئب، تاكل واحد زيادة.' }),
          targetGrid(a.targets, { onPick: pick }),
          el('button', { class: 'btn ghost', type: 'button', text: 'نكتفي بضحية الذئاب', onclick: () => send('act', { skip: true }) }));
      case 'killer':
        return el('div', { class: 'card act' },
          el('h2', { text: '🔪 شكون تقتل الليلة؟' }), targetGrid(a.targets, { onPick: pick }),
          el('button', { class: 'btn ghost', type: 'button', text: 'ما نقتلش', onclick: () => send('act', { skip: true }) }));
      case 'infect':
        return el('div', { class: 'card act wolf' },
          el('h2', { text: '🧬 تحوّل الضحية لذئب؟' }),
          el('p', { class: 'muted', text: `ضحية الذئاب: ${nm(a.victim)}. مرة وحدة في اللعبة تحوّلو بدل ما يموت.` }),
          el('div', { class: 'row-btns' },
            el('button', { class: 'btn primary big', type: 'button', text: '🧬 حوّلو', onclick: () => send('act', { infect: true }) }),
            el('button', { class: 'btn ghost', type: 'button', text: 'خلّيه يموت', onclick: () => send('act', { skip: true }) })));
      case 'guardian':
        return el('div', { class: 'card act' },
          el('h2', { text: '🛡️ شكون تحمي الليلة؟' }),
          el('p', { class: 'muted small', text: a.last ? `ما تقدرش تحمي ${nm(a.last)} ثاني.` : 'تقدر تحمي حتى روحك.' }),
          targetGrid(a.targets, { onPick: pick }),
          el('button', { class: 'btn ghost', type: 'button', text: 'ما نحميش حد', onclick: () => send('act', { skip: true }) }));
      case 'seer':
        return el('div', { class: 'card act' }, el('h2', { text: '🔮 شكون تفحص؟' }), targetGrid(a.targets, { onPick: pick }));
      case 'fox':
        return el('div', { class: 'card act' },
          el('h2', { text: '🦊 اختار لاعب' }),
          el('p', { class: 'muted small', text: 'تعرف إذا كان فيه ذئب بينه وبين جيرانه الاثنين.' }),
          targetGrid(a.targets, { onPick: pick }));
      case 'raven':
        return el('div', { class: 'card act' },
          el('h2', { text: '🐦 شكون تعلّم؟' }),
          el('p', { class: 'muted small', text: 'يبدا نهاراً بـ +2 صوت ضده.' }),
          targetGrid(a.targets, { onPick: pick }),
          el('button', { class: 'btn ghost', type: 'button', text: 'ما نعلّمش حد', onclick: () => send('act', { skip: true }) }));
      case 'wolves': {
        const votes = Object.entries(a.votes || {}).map(([w, t]) => `${nm(w)} ← ${nm(t)}`);
        return el('div', { class: 'card act wolf' },
          el('h2', { text: '🐺 شكون تاكلو الليلة؟' }),
          el('p', { class: 'muted small', text: 'الذئاب يتفقو. الأغلبية تحسم، وإذا تعادلتو يختار الحظ.' }),
          targetGrid(a.targets, { selected: a.mine, onPick: pick }),
          votes.length ? el('div', { class: 'votes-line' }, votes.map((t) => el('span', { class: 'vchip', text: t }))) : null);
      }
      case 'witch': {
        const wk = [el('h2', { text: '🧙‍♀️ الساحرة' })];
        wk.push(el('p', { class: 'muted', text: a.victim ? `الذئاب هجمو على ${nm(a.victim)}.` : 'الذئاب ما هجمو على حد (ولا فشلو).' }));
        wk.push(el('p', { class: 'muted small', text: `جرعاتك: إنقاذ ${a.potions.heal ? '🧪' : '✖️'} · سم ${a.potions.poison ? '☠️' : '✖️'} (واحدة فقط في الليلة)` }));
        if (local.witch === 'poison') {
          wk.push(el('p', { text: 'شكون تسمّم؟' }));
          wk.push(targetGrid(a.targets, { onPick: (id) => send('act', { poison: id }) }));
          wk.push(el('button', { class: 'btn ghost', type: 'button', text: 'رجوع', onclick: () => { local.witch = null; rerender(); } }));
        } else {
          const btns = [];
          if (a.potions.heal && a.victim) btns.push(el('button', { class: 'btn primary big', type: 'button', text: `🧪 أنقذ ${nm(a.victim)}`, onclick: () => send('act', { heal: true }) }));
          if (a.potions.poison) btns.push(el('button', { class: 'btn big', type: 'button', text: '☠️ سمّم واحد', onclick: () => { local.witch = 'poison'; rerender(); } }));
          btns.push(el('button', { class: 'btn ghost', type: 'button', text: 'ما نديرش شي', onclick: () => send('act', { skip: true }) }));
          wk.push(el('div', { class: 'row-btns' }, btns));
        }
        return el('div', { class: 'card act' }, wk);
      }
      case 'peek':
        return el('div', { class: 'card act' },
          el('h2', { text: '👧 تتجسس؟' }),
          el('p', { class: 'muted small', text: 'تعرف واحد من الذئاب، لكن فيه احتمال يحسّو بيك ويهجمو عليك.' }),
          el('button', { class: 'btn big', type: 'button', text: '👀 تجسّس', onclick: () => send('peek') }));
      default:
        return null;
    }
  }

  function viewNight() {
    const a = nightAction();
    const out = [header(), deadBanner()];
    if (a && !st.acted) out.push(a);
    else if (st.you.alive) {
      out.push(el('div', { class: 'card sleepy' },
        el('div', { class: 'moon-big', text: st.acted ? '✅' : '🌙' }),
        el('h2', { text: st.acted ? 'تمّ، استنى…' : 'القرية نايمة' }),
        el('p', { class: 'muted', text: st.acted ? 'خدمت قدرتك. استنى الصباح.' : 'غمّض عينيك وما تتكلمش. إذا جا دورك تظهر لك الشاشة.' })));
    }
    out.push(roleCard(false), notesBox(), playersBoard(), logBox());
    return out;
  }

  function viewHunter() {
    const out = [header(), deadBanner()];
    if (st.act) {
      out.push(el('div', { class: 'card act' },
        el('h2', { text: '🏹 مت! خود واحد معاك' }),
        targetGrid(st.act.targets, { onPick: (id) => send('shoot', { target: id }) }),
        el('button', { class: 'btn ghost', type: 'button', text: 'ما نرميش', onclick: () => send('shoot', {}) })));
    } else {
      out.push(el('div', { class: 'card sleepy' }, el('div', { class: 'moon-big', text: '🏹' }),
        el('h2', { text: `${st.hunterId ? nm(st.hunterId) : 'الصياد'} راهو يختار شكون ياخذ معاه…` })));
    }
    out.push(logBox(), playersBoard());
    return out;
  }

  function viewDay() {
    const mine = me().ready;
    return [header(), deadBanner(),
      logBox(),
      el('div', { class: 'card' },
        el('h2', { text: '🗣️ ناقشو!' }),
        el('p', { class: 'muted small', text: `تكلمو مع بعض (وجها لوجه ولا بالصوت). كي تكونو جاهزين للتصويت اضغطو، الأغلبية تبدا التصويت (${st.readyCount || 0}/${st.needReady}).` }),
        st.raven ? el('p', { class: 'warn', text: `🪶 ${nm(st.raven)} معلّم من الغراب: يبدا بـ +2 صوت ضده.` }) : null,
        st.you.alive
          ? el('button', { class: 'btn ' + (mine ? '' : 'primary') + ' big', type: 'button', text: mine ? 'ألغي استعدادي ↩️' : 'جاهز نصوّت 🗳️', onclick: () => send('readyVote') })
          : null,
        st.you.judgeCan ? el('button', { class: 'btn', type: 'button', text: '⚖️ اطلب تصويت إضافي (مرة وحدة)', onclick: () => send('judge') }) : null,
        st.you.isHost ? el('button', { class: 'btn ghost', type: 'button', text: 'ابدأ التصويت الآن ⏭️', onclick: () => send('skipDiscuss') }) : null),
      roleCard(false), notesBox(), playersBoard()];
  }

  function viewVote() {
    const voted = st.players.filter((p) => p.voted).length;
    const alive = st.players.filter((p) => p.alive).length;
    const out = [header(), deadBanner()];
    if (st.you.alive) {
      out.push(el('div', { class: 'card' },
        el('h2', { text: 'شكون نعدمو؟' }),
        el('p', { class: 'muted small', text: `صوّتو (${voted}/${alive}). تقدر تبدّل قبل ما يخلص الوقت.` + (st.mayorId ? ' صوت العمدة = صوتين.' : '') }),
        st.raven ? el('p', { class: 'warn', text: `🪶 ${nm(st.raven)} عندو +2 صوت من الغراب.` }) : null,
        targetGrid(st.voteTargets, { selected: st.myVote, onPick: (id) => send('vote', { target: id }) }),
        st.you.judgeCan ? el('button', { class: 'btn', type: 'button', text: '⚖️ اطلب تصويت إضافي (مرة وحدة)', onclick: () => send('judge') }) : null,
        el('button', { class: 'btn' + (st.myVote === 'skip' ? ' picked' : ' ghost'), type: 'button', text: st.myVote === 'skip' ? 'امتنعت ✓' : 'نمتنع', onclick: () => send('vote', { skip: true }) })));
    } else out.push(el('div', { class: 'card' }, el('p', { class: 'muted center', text: `التصويت جاري… (${voted}/${alive})` })));
    out.push(logBox(), roleCard(false), notesBox(), playersBoard());
    return out;
  }

  const WIN_TEXT = {
    village: ['🎉 القرية ربحت!', 'قضو على كل الذئاب.'],
    wolves: ['🐺 الذئاب ربحو!', 'سيطرو على القرية.'],
    lovers: ['💘 العاشقين ربحو!', 'بقاو وحدهم الاثنين.'],
    tanner: ['🤡 المهرج ربح!', 'القرية أعدمتو بنفسها.'],
    angel: ['😇 الملاك ربح!', 'القرية أعدمتو في التصويت الأول.'],
    killer: ['🔪 القاتل المتسلسل ربح!', 'بقا وحدو.'],
    draw: ['⚖️ تعادل', 'ما بقا حتى واحد.'],
  };

  function viewOver() {
    const r = st.result;
    const won = r.winners.includes(st.you.id);
    const [title, sub] = WIN_TEXT[r.winner] || ['', ''];
    return [header(),
      el('div', { class: 'banner ' + (r.winner === 'draw' ? 'neutral' : won ? 'win' : 'lose') },
        el('h2', { text: title }),
        el('p', { text: sub + (r.winner === 'draw' ? '' : won ? ' أنت من الرابحين 🏆' : ' خسرت هذي المرة.') })),
      el('div', { class: 'card' },
        el('h2', { text: 'كل الأدوار' }),
        el('div', { class: 'board' }, st.players.map((p) => {
          const m = meta(p.role);
          return el('div', { class: 'brow' + (r.winners.includes(p.id) ? ' me' : '') + (p.alive ? '' : ' dead') },
            el('span', { class: 'bn', text: p.name }),
            el('span', { class: 'rl', text: `${m.icon} ${m.name}` }),
            r.winners.includes(p.id) ? el('span', { class: 'gain', text: '🏆' }) : null);
        }))),
      logBox(),
      st.you.isHost
        ? el('div', { class: 'row-btns' },
            el('button', { class: 'btn primary big', type: 'button', text: 'نلعبو مرة أخرى 🔄', onclick: () => send('again') }),
            el('button', { class: 'btn ghost', type: 'button', text: 'ارجع للغرفة', onclick: () => send('end') }))
        : el('p', { class: 'muted center', text: 'استنى صاحب الغرفة…' })];
  }

  const VIEWS = { setup: viewSetup, deal: viewDeal, night: viewNight, morning: viewNight, hunter: viewHunter, day: viewDay, vote: viewVote, over: viewOver };

  // ───────── الرسم ─────────
  function rerender() {
    if (!st || !root) return;
    root.replaceChildren(...[].concat(VIEWS[st.phase]()).filter(Boolean));
    const box = root.querySelector('[data-log]');
    if (box) box.scrollTop = box.scrollHeight;
    const n = root.querySelector('[data-timer]');
    if (n) n.textContent = Math.max(0, Math.ceil(st.remainingMs / 1000)) + ' ث';
  }

  function render(state, container) {
    root = container;
    st = state;
    recvAt = performance.now();
    const key = st.phase + ':' + st.night + ':' + st.day + ':' + (st.act ? st.act.step : '') + ':' + (st.acted ? 1 : 0);
    if (key !== uiKey) { local.sel = []; local.witch = null; uiKey = key; }
    startTick();
    rerender();
  }

  function cleanup() {
    clearInterval(tick);
    tick = null; st = null; root = null; uiKey = ''; local = fresh();
  }

  S.games.werewolf = { render, cleanup };
})();
