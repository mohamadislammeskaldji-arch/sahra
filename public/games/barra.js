// واجهة «برا السالفة» — ترسم اللي يرسله الخادم، وما تحسب شي بروحها.
(() => {
  const S = window.Sahra;
  const { el } = S;

  let st = null;          // آخر حالة من الخادم
  let root = null;
  let local = fresh(0);   // حالة محلية بحتة: كشف البطاقة، النص المكتوب...
  let uiKey = '';
  let recvAt = 0;
  let tick = null;

  function fresh(round) { return { round, revealed: false, secret: false, draft: '', busy: false }; }

  const nm = (id) => (st.names && st.names[id]) || '؟';
  const me = () => st.players.find((p) => p.id === st.you.id);

  function send(action, data) {
    local.busy = true;
    S.send(action, data, (r) => {
      local.busy = false;
      if (!r.ok) S.toast(r.error);
    });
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

  function timerChip() {
    if (!st.remainingMs) return null;
    return el('span', { class: 'chip timer', 'data-timer': '' });
  }

  // ───────── أجزاء مشتركة ─────────
  function header() {
    return el('div', { class: 'g-head' },
      el('div', {},
        el('div', { class: 'muted small', text: `الجولة ${st.round}` }),
        el('div', { class: 'g-cat' }, 'الموضوع: ', el('b', { text: st.category })),
      ),
      timerChip(),
    );
  }

  function secretCard(big) {
    const isOut = st.you.isOutsider;
    const shown = big ? local.revealed : local.secret;
    const toggle = () => {
      if (big) local.revealed = !local.revealed; else local.secret = !local.secret;
      rerender();
    };
    if (!shown) {
      return el('button', { class: 'secret hidden' + (big ? ' big' : ''), type: 'button', onclick: toggle },
        big ? '👀 اضغط باش تشوف دورك (ما تورّيهاش لحد)' : '👁️ شوف دوري');
    }
    return el('button', { class: 'secret shown' + (isOut ? ' out' : '') + (big ? ' big' : ''), type: 'button', onclick: toggle },
      isOut
        ? [el('div', { class: 'sec-title', text: '🕵️ أنت برا السالفة!' }),
           el('div', { class: 'sec-sub', text: 'ما تعرفش الكلمة. حاول تفهمها من تلميحاتهم وماتفضحش روحك.' })]
        : [el('div', { class: 'sec-sub', text: 'الكلمة السرية' }),
           el('div', { class: 'sec-title', text: st.you.word })],
    );
  }

  function cluesList() {
    if (!st.clues.length) return null;
    return el('div', { class: 'clues' }, st.clues.map((c) =>
      el('div', { class: 'clue' + (c.text == null ? ' skipped' : '') },
        el('span', { class: 'who', text: nm(c.playerId) }),
        el('span', { class: 'txt', text: c.text == null ? '⏭️ فات دوره' : c.text }),
      )));
  }

  function board(gain) {
    const list = st.players.slice().sort((a, b) => b.score - a.score);
    return el('div', { class: 'board' }, list.map((p) => {
      const g = gain && gain[p.id];
      return el('div', { class: 'brow' + (p.id === st.you.id ? ' me' : '') },
        el('span', { class: 'dot' + (p.connected ? '' : ' off') }),
        el('span', { class: 'bn', text: p.name }),
        g ? el('span', { class: 'gain', text: '+' + g }) : null,
        el('span', { class: 'sc', text: String(p.score) }),
      );
    }));
  }

  function textForm({ placeholder, button, onSend, max }) {
    const input = el('input', {
      class: 'gin', type: 'text', maxlength: String(max), placeholder, autocomplete: 'off',
    });
    input.value = local.draft;
    input.addEventListener('input', () => { local.draft = input.value; });
    const go = () => {
      const v = input.value.trim();
      if (!v || local.busy) return;
      onSend(v);
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
    return el('div', { class: 'gform' }, input, el('button', { class: 'btn primary', type: 'button', text: button, onclick: go }));
  }

  // ───────── المراحل ─────────
  function viewReveal() {
    const ready = st.players.filter((p) => p.ready).length;
    return [
      header(),
      el('div', { class: 'card' },
        el('p', { class: 'muted', text: 'كل واحد يشوف بطاقته بروحه. واحد فيكم «برا السالفة» وما يعرفش الكلمة.' }),
        secretCard(true),
        me().ready
          ? el('p', { class: 'muted center', text: `استنى الباقي… (${ready}/${st.players.length})` })
          : el('button', {
              class: 'btn primary big', type: 'button', disabled: local.revealed ? null : 'disabled',
              text: 'جاهز ✅', onclick: () => send('ready'),
            }),
      ),
      el('div', { class: 'card' }, el('h2', { text: 'اللاعبين' }), board()),
    ];
  }

  function viewClues() {
    const t = st.turn;
    const mine = t.playerId === st.you.id;
    return [
      header(),
      el('div', { class: 'card' },
        el('div', { class: 'turn' + (mine ? ' mine' : '') },
          mine ? '🎤 دورك! عطي تلميح' : [`🎤 دور `, el('b', { text: nm(t.playerId) })]),
        mine
          ? [el('p', { class: 'muted small', text: 'كلمة ولا جملة قصيرة تفهّم صحابك بلا ما تقول الكلمة نفسها.' }),
             textForm({ placeholder: 'تلميحك…', button: 'ابعث', max: 24, onSend: (v) => send('clue', { text: v }) })]
          : el('p', { class: 'muted small', text: 'استنى دورك، وركّز في تلميحاتهم.' }),
        cluesList(),
      ),
      el('div', { class: 'card' }, secretCard(false)),
    ];
  }

  function viewVote() {
    const voted = st.players.filter((p) => p.voted).length;
    const others = st.players.filter((p) => p.id !== st.you.id);
    return [
      header(),
      el('div', { class: 'card' },
        el('h2', { text: 'شكون برا السالفة؟' }),
        el('p', { class: 'muted small', text: `ناقشو وصوّتو. تقدر تبدّل صوتك قبل ما يخلص الوقت. (صوّتو ${voted}/${st.players.length})` }),
        el('div', { class: 'vote-grid' }, others.map((p) =>
          el('button', {
            class: 'vote' + (st.myVote === p.id ? ' picked' : ''), type: 'button',
            onclick: () => send('vote', { target: p.id }),
          }, el('span', { text: p.name }), st.myVote === p.id ? el('span', { class: 'chk', text: '✓' }) : null))),
        cluesList(),
      ),
      el('div', { class: 'card' }, secretCard(false)),
    ];
  }

  function viewGuess() {
    const outsider = st.you.isOutsider;
    return [
      header(),
      el('div', { class: 'card' },
        el('h2', { text: outsider ? 'قبضو عليك! 😅' : `قبضنا على ${nm(st.outsiderId)}!` }),
        outsider
          ? [el('p', { class: 'muted', text: `الموضوع «${st.category}». إذا خمّنت الكلمة صح تربح رغم كل شي.` }),
             textForm({ placeholder: 'شنو الكلمة؟', button: 'خمّن', max: 40, onSend: (v) => send('guess', { text: v }) })]
          : el('p', { class: 'muted', text: 'راهو يحاول يخمّن الكلمة. إذا خمّنها يسرق الجولة، استنى…' }),
        cluesList(),
      ),
    ];
  }

  function viewResult() {
    const r = st.result;
    const rows = [];
    if (r.cancelled) {
      rows.push(el('div', { class: 'banner neutral' }, el('h2', { text: 'الجولة ملغية' }), el('p', { text: r.message })));
    } else {
      const outsiderWon = r.winner === 'outsider';
      const iWon = st.you.isOutsider ? outsiderWon : !outsiderWon;
      let why;
      if (!r.caught) why = 'ما قبضوش عليه (صوّتو غلط ولا تعادلو).';
      else if (r.guessCorrect) why = `قبضو عليه لكن خمّن الكلمة (${r.guess}).`;
      else why = r.guess ? `قبضو عليه وخمّن غلط (${r.guess}).` : 'قبضو عليه وما خمّنش في الوقت.';
      rows.push(el('div', { class: 'banner ' + (iWon ? 'win' : 'lose') },
        el('h2', { text: iWon ? '🎉 ربحت الجولة!' : '😬 خسرت الجولة' }),
        el('p', { text: (outsiderWon ? 'برا السالفة ربح. ' : 'الجماعة ربحو. ') + why })));
      rows.push(el('div', { class: 'card reveal' },
        el('div', {}, el('span', { class: 'muted', text: 'برا السالفة كان: ' }), el('b', { text: nm(st.outsiderId) })),
        el('div', {}, el('span', { class: 'muted', text: 'الكلمة: ' }), el('b', { class: 'accent', text: st.you.word }), el('span', { class: 'muted', text: `  (${st.category})` })),
        r.votes.length
          ? el('div', { class: 'votes-line' }, r.votes.map((v) =>
              el('span', { class: 'vchip' + (v.target === st.outsiderId ? ' hit' : ''), text: `${nm(v.voter)} ← ${nm(v.target)}` })))
          : null,
      ));
    }
    rows.push(el('div', { class: 'card' }, el('h2', { text: 'النقاط' }), board(r.gain)));
    rows.push(st.you.isHost
      ? el('div', { class: 'row-btns' },
          el('button', { class: 'btn primary big', type: 'button', text: 'جولة جديدة 🔄', onclick: () => send('next') }),
          el('button', { class: 'btn ghost', type: 'button', text: 'ارجع للغرفة', onclick: () => send('end') }))
      : el('p', { class: 'muted center', text: 'استنى صاحب الغرفة يبدأ جولة جديدة…' }));
    return rows;
  }

  const VIEWS = { reveal: viewReveal, clues: viewClues, vote: viewVote, guess: viewGuess, result: viewResult };

  // ───────── الرسم ─────────
  function rerender() {
    if (!st || !root) return;
    const active = document.activeElement;
    const hadFocus = active && root.contains(active) && active.classList.contains('gin');
    root.replaceChildren(...[].concat(VIEWS[st.phase]()).filter(Boolean));
    if (hadFocus) {
      const inp = root.querySelector('input.gin');
      if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    }
    const n = root.querySelector('[data-timer]');
    if (n) n.textContent = Math.max(0, Math.ceil(st.remainingMs / 1000)) + ' ث';
  }

  function render(state, container) {
    root = container;
    st = state;
    recvAt = performance.now();
    if (local.round !== st.round) local = fresh(st.round);
    const key = st.phase + ':' + (st.turn ? st.turn.index : '');
    if (key !== uiKey) { local.draft = ''; uiKey = key; }
    startTick();
    rerender();
  }

  function cleanup() {
    clearInterval(tick);
    tick = null; st = null; root = null; uiKey = ''; local = fresh(0);
  }

  S.games.barra = { render, cleanup };
})();
