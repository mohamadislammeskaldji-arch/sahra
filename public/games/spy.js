// واجهة «الجاسوس» — ترسم اللي يرسله الخادم. الجاسوس ما يوصلوش المكان أبداً.
(() => {
  const S = window.Sahra;
  const { el } = S;
  let st = null, root = null, recvAt = 0, tick = null;
  let crossed = new Set();   // أماكن شطبها اللاعب (محلياً برك)
  let picking = false;       // الجاسوس يختار المكان
  let lastRound = 0;

  const send = (action, data) => S.send(action, data, (r) => { if (!r.ok) S.toast(r.error); });
  const nm = (id) => { const p = st.players.find((x) => x.id === id); return p ? p.name : '؟'; };

  function startTick() {
    if (tick) return;
    tick = setInterval(() => {
      if (!root || !st) return;
      const n = root.querySelector('[data-timer]');
      if (!n || !st.remainingMs) return;
      const left = Math.max(0, Math.ceil((st.remainingMs - (performance.now() - recvAt)) / 1000));
      n.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
      n.classList.toggle('low', left <= 30);
    }, 250);
  }

  const header = (title) => el('div', { class: 'g-head' },
    el('div', {}, st.round ? el('div', { class: 'muted small', text: `الجولة ${st.round}` }) : null, el('div', { class: 'g-cat', text: title })),
    st.remainingMs ? el('span', { class: 'chip timer', 'data-timer': '' }) : null);

  function scoreBoard() {
    const list = [...st.players].sort((a, b) => b.score - a.score);
    return el('div', { class: 'card' }, el('h2', { text: 'النقاط' }),
      el('div', { class: 'board' }, list.map((p) => el('div', { class: 'brow' + (p.id === st.you.id ? ' me' : '') },
        el('span', { class: 'dot' + (p.connected ? '' : ' off') }), el('span', { class: 'bn', text: p.name }), el('span', { class: 'sc', text: String(p.score) })))));
  }

  function viewSetup() {
    const n = st.players.length, host = st.you.isHost;
    return [header('🕵️ الجاسوس'),
      el('div', { class: 'card' },
        el('p', { class: 'muted', text: 'الكل ياخذ نفس المكان إلا واحد جاسوس ما يعرفوش. اسولو بعض أسئلة بالصوت (ولا بالشات) بدون ما تقولو المكان صراحة. الجاسوس يحاول يفهم المكان، والباقي يحاولو يكشفوه.' }),
        el('h2', { text: 'مدة الجولة' }),
        el('div', { class: 'role-chips' }, st.times.map((m) => el('button', {
          class: 'rchip' + (st.minutes === m ? ' on' : ''), type: 'button', disabled: host ? null : 'disabled', onclick: () => send('config', { minutes: m }),
        }, el('span', { text: `${m} دقائق` })))),
        host ? el('button', { class: 'btn primary big', type: 'button', disabled: n >= st.minPlayers ? null : 'disabled',
          text: n >= st.minPlayers ? 'ابدأ الجولة 🕵️' : `تحتاجو ${st.minPlayers} لاعبين على الأقل`, onclick: () => send('begin') })
          : el('p', { class: 'muted center', text: 'استنى صاحب الغرفة يبدأ…' })),
      scoreBoard()];
  }

  function roleCard() {
    return st.you.isSpy
      ? el('div', { class: 'spy-card spy' }, el('div', { class: 'spy-ico', text: '🕵️' }), el('div', { class: 'spy-t', text: 'أنت الجاسوس!' }), el('div', { class: 'muted', text: 'ما تعرفش المكان. استنتجو من أجوبة الباقي، وخبّي نفسك.' }))
      : el('div', { class: 'spy-card' }, el('div', { class: 'muted', text: 'المكان' }), el('div', { class: 'spy-loc', text: st.location }), el('div', { class: 'muted small', text: 'الجاسوس ما يعرفوش. ما تقولوش بالضبط!' }));
  }

  function locGrid(onPick) {
    return el('div', { class: 'loc-grid' }, st.locations.map((l) => el('button', {
      class: 'loc' + (!onPick && crossed.has(l) ? ' x' : ''), type: 'button',
      onclick: () => { if (onPick) return onPick(l); crossed.has(l) ? crossed.delete(l) : crossed.add(l); rerender(); },
    }, l)));
  }

  function suspects() {
    return el('div', { class: 'card' }, el('h2', { text: `شكون الجاسوس؟ (${st.votesCast} صوّتو · لازم ${st.need} على نفس الواحد)` }),
      el('div', { class: 'vote-grid' }, st.players.filter((p) => p.id !== st.you.id).map((p) => el('button', {
        class: 'vote' + (p.myVote ? ' picked' : ''), type: 'button',
        onclick: () => send('vote', { target: p.myVote ? null : p.id }),
      }, el('span', { text: p.name }), p.votes ? el('span', { class: 'chk', text: '🗳️ ' + p.votes }) : null))));
  }

  function viewPlay() {
    const out = [header('🕵️ جولة جارية'), roleCard()];
    if (st.you.isSpy) {
      out.push(picking
        ? el('div', { class: 'card' }, el('h2', { text: 'وين حنا؟ (غلطة = تخسر)' }), locGrid((l) => { picking = false; send('spyGuess', { location: l }); }),
            el('button', { class: 'btn ghost', type: 'button', text: 'رجوع', onclick: () => { picking = false; rerender(); } }))
        : el('button', { class: 'btn primary big', type: 'button', text: '🎯 عرفت المكان!', onclick: () => { picking = true; rerender(); } }));
    }
    out.push(suspects(), el('div', { class: 'card' }, el('h2', { text: 'الأماكن الممكنة' }), el('p', { class: 'muted small', text: 'اضغط على مكان باش تشطبو (عندك برك).' }), locGrid(null)), scoreBoard());
    return out;
  }

  function viewGuess() {
    const out = [header('🎯 الجاسوس انكشف!')];
    if (st.you.isSpy) out.push(el('div', { class: 'card' }, el('h2', { text: 'انكشفت! عندك فرصة أخيرة: وين حنا؟' }), locGrid((l) => send('spyGuess', { location: l }))));
    else out.push(el('div', { class: 'card sleepy' }, el('div', { class: 'moon-big', text: '🕵️' }), el('h2', { text: `${nm(st.accused)} هو الجاسوس! راه يخمّن المكان…` }), roleCard()));
    return out;
  }

  const WHY = {
    time: 'الوقت خلص وما انكشفش الجاسوس.',
    spyGuessRight: 'الجاسوس عرف المكان!',
    spyGuessWrong: 'الجاسوس خمّن المكان وغلط.',
    caught: 'القرية كشفت الجاسوس.',
    wrongAccuse: 'اتهمتو بريء، والجاسوس هرب!',
    spyLeft: 'الجاسوس خرج من اللعبة.',
  };

  function viewOver() {
    const r = st.result;
    const spyWon = r.spyWins;
    const won = st.you.isSpy ? spyWon : !spyWon;
    return [header('🏁 خلصت الجولة'),
      el('div', { class: 'banner ' + (won ? 'win' : 'lose') }, el('h2', { text: spyWon ? '🕵️ الجاسوس ربح!' : '🎉 القرية ربحت!' }), el('p', { text: WHY[r.reason] + (won ? ' أنت من الرابحين 🏆' : '') })),
      el('div', { class: 'card' }, el('p', {}, 'الجاسوس: ', el('b', { text: nm(r.spy) })), el('p', {}, 'المكان: ', el('b', { text: r.location })),
        r.guess ? el('p', { class: 'muted', text: `خمّن الجاسوس: ${r.guess}` }) : null),
      scoreBoard(),
      st.you.isHost ? el('div', { class: 'row-btns' }, el('button', { class: 'btn primary big', type: 'button', text: 'جولة جديدة 🔄', onclick: () => send('again') }), el('button', { class: 'btn ghost', type: 'button', text: 'ارجع للغرفة', onclick: () => send('end') }))
        : el('p', { class: 'muted center', text: 'استنى صاحب الغرفة…' })];
  }

  const VIEWS = { setup: viewSetup, play: viewPlay, guess: viewGuess, over: viewOver };

  function rerender() {
    if (!st || !root) return;
    root.replaceChildren(el('div', { class: 'game-root spy' }, ...[].concat(VIEWS[st.phase]()).filter(Boolean)));
    const n = root.querySelector('[data-timer]');
    if (n) { const left = Math.ceil(st.remainingMs / 1000); n.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`; }
  }

  function render(state, container) {
    root = container; st = state; recvAt = performance.now();
    if (st.round !== lastRound) { crossed = new Set(); picking = false; lastRound = st.round; }
    if (st.phase !== 'play') picking = false;
    startTick(); rerender();
  }

  function cleanup() { clearInterval(tick); tick = null; st = null; root = null; crossed = new Set(); picking = false; lastRound = 0; }
  S.games.spy = { render, cleanup };
})();
