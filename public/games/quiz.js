// واجهة «تحدي الأسئلة» — ترسم اللي يرسله الخادم، وما تحسب شي بروحها.
(() => {
  const S = window.Sahra;
  const { el } = S;

  let st = null;
  let root = null;
  let local = fresh(0);
  let recvAt = 0;
  let tick = null;

  const LETTERS = ['أ', 'ب', 'ج', 'د'];
  const MEDALS = ['🥇', '🥈', '🥉'];

  function fresh(qNo) { return { qNo, picked: null, busy: false }; }

  const me = () => st.players.find((p) => p.id === st.you.id);

  function send(action, data, cb) {
    S.send(action, data, (r) => {
      if (!r.ok) S.toast(r.error);
      if (cb) cb(r);
    });
  }

  // ───────── العدّاد ─────────
  function startTick() {
    if (tick) return;
    tick = setInterval(() => {
      if (!root || !st) return;
      const n = root.querySelector('[data-timer]');
      if (!n) return;
      const msLeft = Math.max(0, st.remainingMs - (performance.now() - recvAt));
      n.textContent = Math.ceil(msLeft / 1000) + ' ث';
      n.classList.toggle('low', msLeft <= 5000 && st.phase === 'question');
      const bar = root.querySelector('[data-bar]');
      if (bar && st.phase === 'question') {
        const total = st.remainingMs + (st.qMs || 0) || 1;
        bar.style.width = Math.max(0, Math.min(100, (msLeft / (st.qTotalMs || total)) * 100)) + '%';
      }
    }, 120);
  }

  function timerChip() {
    if (!st.remainingMs) return null;
    return el('span', { class: 'chip timer', 'data-timer': '' });
  }

  function header(title, sub) {
    return el('div', { class: 'g-head' },
      el('div', {},
        sub ? el('div', { class: 'muted small', text: sub }) : null,
        el('div', { class: 'g-cat', text: title }),
      ),
      timerChip(),
    );
  }

  const isTeams = () => !!st.teams;
  const TCLS = ['t0', 't1'];

  // شريط نتيجة الفرق (وضع الفرق فقط)
  function teamStrip(gains) {
    if (!isTeams()) return null;
    const add = [0, 0];
    (gains || []).forEach((g) => { const p = st.players.find((x) => x.id === g.id); if (p && p.team != null) add[p.team] += g.gain || 0; });
    const lead = st.teams[0].score === st.teams[1].score ? -1 : (st.teams[0].score > st.teams[1].score ? 0 : 1);
    return el('div', { class: 'tstrip' }, st.teams.map((t) => el('div', { class: `tbox ${TCLS[t.id]}` + (lead === t.id ? ' lead' : '') },
      el('div', { class: 'tn', text: t.name }),
      el('div', { class: 'ts', text: String(t.score) }),
      add[t.id] ? el('div', { class: 'tg', text: '+' + add[t.id] }) : null)));
  }

  // ───────── الترتيب ─────────
  function board(gains) {
    const g = {};
    (gains || []).forEach((x) => { g[x.id] = x; });
    return el('div', { class: 'board' }, st.players.map((p) => {
      const gi = g[p.id];
      return el('div', { class: 'brow' + (p.id === st.you.id ? ' me' : '') + (p.team != null ? ' ' + TCLS[p.team] : '') },
        el('span', { class: 'qrank', text: MEDALS[p.rank - 1] || String(p.rank) }),
        el('span', { class: 'dot' + (p.connected ? '' : ' off') }),
        el('span', { class: 'bn', text: p.name }),
        p.streak >= 3 ? el('span', { class: 'streak', title: 'سلسلة إجابات صحيحة', text: '🔥' + p.streak }) : null,
        gi && gi.gain ? el('span', { class: 'gain', text: '+' + gi.gain }) : null,
        el('span', { class: 'sc', text: String(p.score) }),
      );
    }));
  }

  // ───────── المراحل ─────────
  function viewSetup() {
    const host = st.you.isHost;
    const n = st.players.length;
    const body = [
      el('h2', { text: 'الأسلوب' }),
      el('div', { class: 'role-chips qcounts' }, [['solo', '👤 فردي'], ['teams', '👥 فريقين']].map(([m, label]) =>
        el('button', {
          class: 'rchip' + (st.config.mode === m ? ' on' : ''), type: 'button',
          disabled: host ? null : 'disabled',
          onclick: () => send('mode', { mode: m }),
        }, el('span', { text: label })))),
      el('h2', { text: 'الفئات' }),
      catChips(host),
      el('h2', { text: 'كم سؤال تحبو؟' }),
      el('div', { class: 'role-chips qcounts' }, st.counts.map((c) =>
        el('button', {
          class: 'rchip' + (st.config.count === c ? ' on' : ''), type: 'button',
          disabled: host ? null : 'disabled',
          onclick: () => send('config', { count: c }),
        }, el('span', { text: `${c} أسئلة` })))),
      el('p', { class: 'muted small', text: 'كل سؤال 4 خيارات و15 ثانية. كل ما كنت أسرع، تاخذ نقاط أكثر (من 500 حتى 1000)، وكل إجابة صحيحة بعد 3 ورا بعض تزيدك +100 🔥' }),
    ];
    const sizes = isTeams() ? st.teams.map((t) => t.size) : [1, 1];
    const teamsOk = !isTeams() || (sizes[0] > 0 && sizes[1] > 0);
    if (host) {
      body.push(el('button', {
        class: 'btn primary big', type: 'button',
        disabled: n >= st.minPlayers && teamsOk ? null : 'disabled',
        text: n < st.minPlayers ? `تحتاجو ${st.minPlayers} لاعبين على الأقل` : (!teamsOk ? 'لازم لاعب في كل فريق' : 'ابدأ التحدي ⚡'),
        onclick: () => send('begin'),
      }));
    } else {
      body.push(el('p', { class: 'muted center', text: 'استنى صاحب الغرفة يبدأ التحدي…' }));
    }
    return [
      header('⚡ تحدي الأسئلة', `${n} لاعبين`),
      el('div', { class: 'card' }, body),
      isTeams() ? teamPicker() : el('div', { class: 'card' }, el('h2', { text: 'اللاعبين' }), board()),
    ];
  }

  function catChips(host) {
    const sel = st.config.cats;
    const all = !sel.length;
    const toggle = (name) => {
      if (all) return send('cats', { cats: [name] }); // من «الكل»: نبدأو بفئة وحدة
      const cur = sel.slice();
      const i = cur.indexOf(name);
      if (i >= 0) { if (cur.length === 1) return S.toast('لازم فئة وحدة على الأقل'); cur.splice(i, 1); } else cur.push(name);
      send('cats', { cats: cur });
    };
    return el('div', { class: 'role-chips qcats' },
      el('button', { class: 'rchip' + (all ? ' on' : ''), type: 'button', disabled: host ? null : 'disabled', onclick: () => send('cats', { cats: [] }) }, el('span', { text: '🎲 الكل' })),
      st.allCats.map((c) => el('button', {
        class: 'rchip' + (!all && sel.includes(c.name) ? ' on' : ''), type: 'button', disabled: host ? null : 'disabled',
        onclick: () => toggle(c.name),
      }, el('span', { text: c.name }))));
  }

  function teamPicker() {
    const mineT = me() ? me().team : null;
    const cols = st.teams.map((t) => el('div', { class: `tcol ${TCLS[t.id]}` },
      el('h3', { text: `${t.name} (${t.size})` }),
      el('div', { class: 'tmembers' }, st.players.filter((p) => p.team === t.id).map((p) =>
        el('div', { class: 'tm' + (p.id === st.you.id ? ' me' : ''), text: p.name }))),
      mineT === t.id
        ? el('div', { class: 'muted small center', text: 'أنت هنا ✓' })
        : el('button', { class: 'btn small', type: 'button', text: 'انضم لهذا الفريق', onclick: () => send('team', { team: t.id }) })));
    return el('div', { class: 'card' },
      el('h2', { text: 'الفرق' }),
      el('div', { class: 'tcols' }, cols),
      st.you.isHost ? el('button', { class: 'btn ghost small', type: 'button', text: '🔀 توزيع عشوائي', onclick: () => send('shuffle') }) : null,
      el('p', { class: 'muted small', text: 'كل واحد يقدر يبدّل فريقه. نقاط الفريق = مجموع نقاط أعضائه.' }));
  }

  function optionsList(mode) {
    const q = st.q;
    const rv = st.reveal;
    const mine = mode === 'reveal' ? st.myAnswer : (local.picked != null ? local.picked : st.myAnswer);
    const total = rv ? Math.max(1, rv.counts.reduce((a, b) => a + b, 0)) : 1;
    return el('div', { class: 'qopts' }, q.options.map((text, i) => {
      let cls = 'qopt';
      if (mode === 'reveal') {
        if (i === rv.correctIdx) cls += ' correct';
        else if (i === mine) cls += ' wrong';
        else cls += ' dim';
      } else if (mine === i) cls += ' picked';
      const locked = mode === 'reveal' || mine != null;
      const kids = [
        el('span', { class: 'qlet', text: LETTERS[i] }),
        el('span', { class: 'qtxt', text }),
      ];
      if (mode === 'reveal') {
        kids.push(el('span', { class: 'qcnt', text: String(rv.counts[i]) }));
        kids.push(el('span', { class: 'qfill', style: `width:${Math.round((rv.counts[i] / total) * 100)}%` }));
      } else if (mine === i) kids.push(el('span', { class: 'chk', text: '✓' }));
      return el('button', {
        class: cls, type: 'button', disabled: locked ? 'disabled' : null,
        onclick: () => {
          if (locked || local.busy) return;
          local.picked = i; local.busy = true; rerender();
          send('answer', { idx: i }, (r) => { local.busy = false; if (!r.ok) { local.picked = null; rerender(); } });
        },
      }, kids);
    }));
  }

  function viewQuestion() {
    const answered = st.myAnswer != null || local.picked != null;
    return [
      header(`السؤال ${st.qNo} من ${st.total}`, st.q.cat),
      teamStrip(),
      el('div', { class: 'qtimer' }, el('div', { class: 'qtimer-bar', 'data-bar': '' })),
      el('div', { class: 'card qcard' }, el('div', { class: 'qtext', text: st.q.text })),
      optionsList('question'),
      el('p', { class: 'muted center small', text: answered
        ? `سجّلنا جوابك ✅ استنى الباقي… (${st.answeredCount}/${st.needCount})`
        : `جاوبو ${st.answeredCount}/${st.needCount}` }),
      el('div', { class: 'card' }, el('h2', { text: 'الترتيب' }), board()),
    ];
  }

  function viewReveal() {
    const rv = st.reveal;
    const m = rv.mine;
    let banner;
    if (!m || !m.answered) {
      banner = el('div', { class: 'banner neutral' }, el('h2', { text: '⏰ ما جاوبتش' }), el('p', { text: 'فاتك الوقت، 0 نقطة.' }));
    } else if (m.correct) {
      banner = el('div', { class: 'banner win' },
        el('h2', { text: `✅ صح! +${m.gain}` }),
        el('p', { text: m.bonus ? `${m.base} + ${m.bonus} مكافأة سلسلة 🔥 (${m.streak} ورا بعض)` : `${m.base} نقطة` + (m.streak >= 2 ? ` · سلسلة ${m.streak}` : '') }));
    } else {
      banner = el('div', { class: 'banner lose' }, el('h2', { text: '❌ غلط' }), el('p', { text: 'الجواب الصحيح بالأخضر.' }));
    }
    const rightCount = rv.gains.filter((g) => g.correct).length;
    return [
      header(`السؤال ${st.qNo} من ${st.total}`, st.q.cat),
      teamStrip(rv.gains),
      el('div', { class: 'card qcard' }, el('div', { class: 'qtext', text: st.q.text })),
      optionsList('reveal'),
      banner,
      el('p', { class: 'muted center small', text: `${rightCount} من ${rv.gains.length} جاوبو صح` }),
      el('div', { class: 'card' }, el('h2', { text: 'الترتيب' }), board(rv.gains)),
      el('p', { class: 'muted center small', text: rv.last ? 'هذا كان آخر سؤال… النتيجة النهائية قدّام!' : 'السؤال الجاي يجي بعد شوية…' }),
    ];
  }

  function viewOver() {
    const top = st.players.slice(0, 3);
    const order = top.length === 3 ? [top[1], top[0], top[2]] : top; // الأول في الوسط
    const podium = el('div', { class: 'podium' }, order.map((p) => {
      const place = p.rank;
      return el('div', { class: 'pod p' + Math.min(3, place) + (p.id === st.you.id ? ' me' : '') },
        el('div', { class: 'pmedal', text: MEDALS[Math.min(3, place) - 1] }),
        el('div', { class: 'pname', text: p.name }),
        el('div', { class: 'pscore', text: String(p.score) }),
        el('div', { class: 'pstep' }),
      );
    }));
    const myRank = me() ? me().rank : null;
    let banner;
    if (isTeams()) {
      const [a, b] = st.teams;
      const tie = a.score === b.score;
      const w = a.score > b.score ? a : b;
      const myT = me() ? me().team : null;
      banner = el('div', { class: 'banner ' + (!tie && myT === w.id ? 'win' : 'neutral') },
        el('h2', { text: tie ? '🤝 تعادل!' : `🏆 فاز ${w.name}` }),
        el('p', { text: `${a.name} ${a.score} — ${b.score} ${b.name}` }));
    } else {
      banner = el('div', { class: 'banner ' + (myRank === 1 ? 'win' : 'neutral') },
        el('h2', { text: myRank === 1 ? '🏆 ربحت التحدي!' : `ترتيبك: ${myRank}` }),
        el('p', { text: `${st.players[0].name} هو بطل السهرة بـ ${st.players[0].score} نقطة` }));
    }
    return [
      header('🏁 خلص التحدي'),
      banner,
      teamStrip(),
      el('div', { class: 'card' }, el('h2', { text: isTeams() ? 'أحسن لاعبين' : 'المنصة' }), podium),
      el('div', { class: 'card' }, el('h2', { text: 'الترتيب النهائي' }), board()),
      st.you.isHost
        ? el('div', { class: 'row-btns' },
            el('button', { class: 'btn primary big', type: 'button', text: 'نعاودو بأسئلة جديدة 🔄', onclick: () => send('again') }),
            el('button', { class: 'btn ghost', type: 'button', text: 'ارجع للغرفة', onclick: () => send('end') }))
        : el('p', { class: 'muted center', text: 'استنى صاحب الغرفة…' }),
    ];
  }

  const VIEWS = { setup: viewSetup, question: viewQuestion, reveal: viewReveal, over: viewOver };

  // ───────── الرسم ─────────
  function rerender() {
    if (!st || !root) return;
    root.replaceChildren(...[].concat(VIEWS[st.phase]()).filter(Boolean));
    const n = root.querySelector('[data-timer]');
    if (n) n.textContent = Math.max(0, Math.ceil(st.remainingMs / 1000)) + ' ث';
  }

  function render(state, container) {
    root = container;
    st = state;
    recvAt = performance.now();
    if (st.phase === 'question') st.qTotalMs = st.remainingMs; // أول رسم للسؤال: كامل المدة
    if (local.qNo !== st.qNo) local = fresh(st.qNo);
    if (st.myAnswer != null) local.picked = st.myAnswer;
    startTick();
    rerender();
  }

  function cleanup() {
    clearInterval(tick);
    tick = null; st = null; root = null; local = fresh(0);
  }

  S.games.quiz = { render, cleanup };
})();
