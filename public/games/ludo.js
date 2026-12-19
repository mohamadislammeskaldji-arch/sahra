// واجهة دوداش (لودو): لوحة SVG 15×15. الخادم يرمي النرد ويتحقق من الحركات.
(() => {
  const S = window.Sahra;
  const { el } = S;
  const NS = 'http://www.w3.org/2000/svg';
  const sv = (tag, attrs = {}, ...kids) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); kids.forEach((c) => c && n.append(c)); return n; };

  const COLORS = ['#e53935', '#43a047', '#fdd835', '#1e88e5'];
  const NAMES = ['الأحمر', 'الأخضر', 'الأصفر', 'الأزرق'];
  // الحلبة (52 خانة) باتجاه عقارب الساعة، تبدا من خانة الأحمر
  const RING = [
    [1,6],[2,6],[3,6],[4,6],[5,6],[6,5],[6,4],[6,3],[6,2],[6,1],[6,0],[7,0],[8,0],
    [8,1],[8,2],[8,3],[8,4],[8,5],[9,6],[10,6],[11,6],[12,6],[13,6],[14,6],[14,7],[14,8],
    [13,8],[12,8],[11,8],[10,8],[9,8],[8,9],[8,10],[8,11],[8,12],[8,13],[8,14],[7,14],[6,14],
    [6,13],[6,12],[6,11],[6,10],[6,9],[5,8],[4,8],[3,8],[2,8],[1,8],[0,8],[0,7],[0,6],
  ];
  const COLUMN = [ // ممر الدار لكل لون (5 خانات) ثم الدار
    [[1,7],[2,7],[3,7],[4,7],[5,7]], [[7,1],[7,2],[7,3],[7,4],[7,5]],
    [[13,7],[12,7],[11,7],[10,7],[9,7]], [[7,13],[7,12],[7,11],[7,10],[7,9]],
  ];
  const BASE_ORIGIN = [[0,0],[9,0],[9,9],[0,9]];
  const BASE_SPOTS = [[1.5,1.5],[3.5,1.5],[1.5,3.5],[3.5,3.5]];
  const HOME_SPOT = [[6.2,7.5],[7.5,6.2],[8.8,7.5],[7.5,8.8]];
  const isSafe = (a) => a % 13 === 0 || a % 13 === 8;

  let st = null, root = null, recvAt = 0, tick = null, rolling = false;

  const send = (a, d) => S.send(a, d, (r) => { if (!r.ok) S.toast(r.error); });
  const me = () => st.players.find((p) => p.id === st.you.id);

  // مركز الخانة لقطعة (ملونة col) في الوضع p
  function spot(col, p, i) {
    if (p === -1) return [BASE_ORIGIN[col][0] + BASE_SPOTS[i][0], BASE_ORIGIN[col][1] + BASE_SPOTS[i][1]];
    if (p <= 50) { const c = RING[(col * 13 + p) % 52]; return [c[0] + 0.5, c[1] + 0.5]; }
    if (p <= 55) { const c = COLUMN[col][p - 51]; return [c[0] + 0.5, c[1] + 0.5]; }
    return [HOME_SPOT[col][0] + (i % 2) * 0.35 - 0.17, HOME_SPOT[col][1] + (i > 1 ? 0.35 : 0) - 0.17];
  }

  function boardSvg() {
    const svg = sv('svg', { viewBox: '0 0 15 15', class: 'ld-board' });
    svg.append(sv('rect', { x: 0, y: 0, width: 15, height: 15, rx: 0.4, fill: '#f6f1e6' }));
    BASE_ORIGIN.forEach(([x, y], c) => {
      svg.append(sv('rect', { x, y, width: 6, height: 6, fill: COLORS[c], opacity: 0.9 }));
      svg.append(sv('rect', { x: x + 1, y: y + 1, width: 4, height: 4, rx: 0.6, fill: '#fff', opacity: 0.85 }));
    });
    RING.forEach(([x, y], i) => {
      const startOf = i % 13 === 0 ? i / 13 : -1;
      svg.append(sv('rect', { x, y, width: 1, height: 1, fill: startOf >= 0 ? COLORS[startOf] : '#fff', stroke: '#9a8f7a', 'stroke-width': 0.05 }));
      if (i % 13 === 8) svg.append(sv('text', { x: x + 0.5, y: y + 0.78, 'text-anchor': 'middle', 'font-size': 0.75, fill: '#9a8f7a' }, '★'));
    });
    COLUMN.forEach((cells, c) => cells.forEach(([x, y]) => svg.append(sv('rect', { x, y, width: 1, height: 1, fill: COLORS[c], opacity: 0.75, stroke: '#9a8f7a', 'stroke-width': 0.05 }))));
    // مثلثات الدار
    [[[6,6],[9,6],[7.5,7.5]], [[9,6],[9,9],[7.5,7.5]], [[9,9],[6,9],[7.5,7.5]], [[6,9],[6,6],[7.5,7.5]]].forEach((pts, i) => {
      // الأحمر يسار، الأخضر فوق، الأصفر يمين، الأزرق تحت
      const order = [1, 2, 3, 0][i];
      svg.append(sv('polygon', { points: pts.map((p) => p.join(',')).join(' '), fill: COLORS[order], opacity: 0.85 }));
    });
    return svg;
  }

  function pieces(svg) {
    // نجمّع القطع اللي في نفس الخانة باش تتوزع شوية
    const items = [];
    st.players.forEach((pl) => (pl.pieces || []).forEach((p, i) => items.push({ pl, p, i })));
    const seen = {};
    for (const it of items) {
      const [x, y] = spot(it.pl.color, it.p, it.i);
      const key = x.toFixed(2) + ',' + y.toFixed(2);
      const n = seen[key] = (seen[key] || 0) + 1;
      const off = it.p === -1 ? 0 : (n - 1) * 0.16;
      const mine = it.pl.id === st.you.id && st.legal.includes(it.i);
      const g = sv('g', { class: 'ld-piece' + (mine ? ' can' : ''), transform: `translate(${x + off} ${y - off})` });
      g.append(sv('circle', { r: 0.36, fill: COLORS[it.pl.color], stroke: '#222', 'stroke-width': 0.08 }));
      g.append(sv('circle', { r: 0.14, fill: '#fff', opacity: 0.6 }));
      if (mine) { g.append(sv('circle', { r: 0.5, fill: 'none', stroke: '#222', 'stroke-width': 0.08, 'stroke-dasharray': '0.25 0.15' })); g.addEventListener('click', () => send('move', { piece: it.i })); }
      svg.append(g);
    }
  }

  const DICE = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];

  function controls() {
    const turnP = st.players.find((p) => p.id === st.turn);
    const my = st.turn === st.you.id;
    const bits = [];
    bits.push(el('div', { class: 'ld-turn', style: `border-color:${COLORS[turnP.color]}` },
      el('span', { class: 'ld-dot', style: `background:${COLORS[turnP.color]}` }),
      el('b', { text: my ? 'دورك!' : `دور ${turnP.name}` }),
      st.remainingMs && (st.phase === 'roll' || st.phase === 'move') ? el('span', { class: 'chip timer', 'data-timer': '' }) : null));
    bits.push(el('div', { class: 'ld-dice' + (rolling ? ' roll' : ''), text: st.dice ? DICE[st.dice] : '🎲' }));
    if (st.phase === 'roll' && my) bits.push(el('button', { class: 'btn primary big', 'data-sfx': 'dice', type: 'button', text: 'ارمي النرد 🎲', onclick: () => send('roll') }));
    else if (st.phase === 'move' && my) bits.push(el('div', { class: 'muted center', text: 'اضغط على قطعة تتحرك (الدائرة المنقطة).' }));
    else if (st.phase === 'pass') bits.push(el('div', { class: 'muted center', text: 'ما كاينش حركة ممكنة…' }));
    else bits.push(el('div', { class: 'muted center', text: my ? '' : 'استنى دورك…' }));
    return el('div', { class: 'ld-controls' }, ...bits);
  }

  function scoreStrip() {
    return el('div', { class: 'ld-players' }, st.players.map((p) => el('div', { class: 'ld-p' + (p.id === st.turn ? ' on' : '') + (p.connected ? '' : ' off'), style: `border-color:${COLORS[p.color]}` },
      el('span', { class: 'ld-dot', style: `background:${COLORS[p.color]}` }), el('span', { class: 'n', text: p.name + (p.id === st.you.id ? ' (أنت)' : '') }), el('b', { text: `🏠 ${p.home}/4` }))));
  }

  function viewSetup() {
    const n = st.players.length;
    return [el('div', { class: 'card' }, el('h2', { text: '🎲 دوداش (لودو)' }),
      el('p', { class: 'muted', text: 'من 2 إلى 4 لاعبين. ارمي النرد: بـ 6 تخرج قطعة وتزيد دور. وصّل قطعك الأربعة للدار بالرقم الصحيح بالضبط. تقدر تاكل قطع الخصوم إلا في الخانات الملونة والنجوم ★. ثلاث 6 ورا بعض = يضيع الدور.' }),
      el('div', { class: 'ld-players' }, st.players.map((p) => el('div', { class: 'ld-p' }, el('span', { class: 'n', text: p.name })))),
      n > 4 ? el('p', { class: 'muted center', text: 'الأقصى 4 لاعبين في هذه اللعبة.' }) : null,
      st.you.isHost ? el('button', { class: 'btn primary big', type: 'button', disabled: n >= 2 && n <= 4 ? null : 'disabled', text: n < 2 ? 'تحتاجو لاعبين اثنين على الأقل' : 'ابدأ 🎲', onclick: () => send('begin') })
        : el('p', { class: 'muted center', text: 'استنى صاحب الغرفة يبدأ…' }))];
  }

  function viewPlay() {
    const svg = boardSvg(); pieces(svg);
    const out = [el('div', { class: 'ld-wrap' }, svg), controls(), scoreStrip()];
    if (st.log.length) out.push(el('div', { class: 'ld-log' }, st.log.slice().reverse().map((l) => el('div', { text: l }))));
    if (st.phase === 'over') {
      const w = st.players.find((p) => p.id === st.winner);
      out.unshift(el('div', { class: 'banner ' + (st.winner === st.you.id ? 'win' : 'neutral') },
        el('h2', { text: st.winner === st.you.id ? '🏆 ربحت!' : `🏆 ${w.name} ربح!` }), el('p', { text: `${NAMES[w.color]} وصّل كل قطعو للدار.` })));
      out.splice(out.length, 0, st.you.isHost ? el('div', { class: 'row-btns' }, el('button', { class: 'btn primary big', type: 'button', text: 'لعبة جديدة 🔄', onclick: () => send('again') }), el('button', { class: 'btn ghost', type: 'button', text: 'ارجع للغرفة', onclick: () => send('end') })) : el('p', { class: 'muted center', text: 'استنى صاحب الغرفة…' }));
    }
    return out;
  }

  function startTick() {
    if (tick) return;
    tick = setInterval(() => {
      const n = root && root.querySelector('[data-timer]');
      if (!n || !st || !st.remainingMs) return;
      n.textContent = Math.max(0, Math.ceil((st.remainingMs - (performance.now() - recvAt)) / 1000)) + ' ث';
    }, 300);
  }

  function render(state, container) {
    const prevDice = st && st.dice, prevTurn = st && st.turn;
    root = container; st = state; recvAt = performance.now();
    rolling = !!st.dice && (st.dice !== prevDice || st.turn !== prevTurn) && st.phase !== 'setup';
    startTick();
    root.replaceChildren(el('div', { class: 'game-root ludo' }, ...(st.phase === 'setup' ? viewSetup() : viewPlay())));
    const n = root.querySelector('[data-timer]'); if (n) n.textContent = Math.ceil(st.remainingMs / 1000) + ' ث';
  }

  function cleanup() { clearInterval(tick); tick = null; st = null; root = null; }
  S.games.ludo = { render, cleanup };
})();
