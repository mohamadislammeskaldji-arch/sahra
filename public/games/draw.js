// واجهة «ارسم وخمّن» — الخادم هو المرجع؛ هنا نرسم فقط ونرسل الخطوط والتخمينات.
(() => {
  const S = window.Sahra;
  const { el } = S;
  const COLORS = ['#1a1a1a', '#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#8e24aa', '#6d4c41', 'eraser'];
  const SIZES = [0.006, 0.014, 0.03]; // نسبة من عرض اللوحة
  const W = 800, H = 600;

  let st = null, root = null, recvAt = 0, tick = null;
  let cv = null, ctx = null;
  let strokes = [];            // كل الخطوط المعروضة حالياً
  let canvasKey = '';          // turn:phase اللي بُنيت عليه اللوحة
  let tool = { color: COLORS[0], size: 1 };
  let cur = null;              // الخط اللي نرسمه حالياً
  let draft = '';
  let wasDrawer = false;

  const isDrawer = () => st && st.you.isDrawer && st.phase === 'drawing';
  const nm = (id) => (st.names && st.names[id]) || '؟';

  // ───────── اللوحة ─────────
  function ensureCanvas() {
    if (cv) return;
    cv = el('canvas', { class: 'dr-canvas' });
    cv.width = W; cv.height = H;
    ctx = cv.getContext('2d');
    cv.addEventListener('pointerdown', onDown);
    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerup', onUp);
    cv.addEventListener('pointercancel', onUp);
    cv.addEventListener('pointerleave', onUp);
  }

  function clearCanvas() {
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, H);
  }

  function drawSeg(s, from) {
    const p = s.pts;
    if (!p || p.length < 2) return;
    const erase = s.color === 'eraser';
    ctx.strokeStyle = erase ? '#fff' : s.color;
    ctx.fillStyle = ctx.strokeStyle;
    const lw = SIZES[s.size] ? SIZES[s.size] * W : SIZES[1] * W;
    ctx.lineWidth = erase ? lw * 2.5 : lw;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const i0 = Math.max(0, from || 0);
    if (p.length === 2 || (p.length <= 2 + i0 * 2 && i0 === 0)) {
      ctx.beginPath(); ctx.arc(p[0] * W, p[1] * H, ctx.lineWidth / 2, 0, Math.PI * 2); ctx.fill();
      return;
    }
    ctx.beginPath();
    ctx.moveTo(p[i0 * 2] * W, p[i0 * 2 + 1] * H);
    for (let i = i0 + 1; i < p.length / 2; i++) ctx.lineTo(p[i * 2] * W, p[i * 2 + 1] * H);
    ctx.stroke();
  }

  function redraw() {
    clearCanvas();
    for (const s of strokes) drawSeg(s);
  }

  // نفس الخط قد يصلنا على دفعات بنفس الـid: ندمجها
  function addStroke(s) {
    const ex = strokes.find((x) => x.id === s.id);
    if (ex) {
      const from = ex.pts.length / 2 - 1; // نكمل من آخر نقطة
      ex.pts = ex.pts.concat(s.pts);
      drawSeg(ex, Math.max(0, from));
    } else {
      const c = { id: s.id, color: s.color, size: s.size, pts: s.pts.slice() };
      strokes.push(c);
      drawSeg(c);
    }
  }

  function pos(e) {
    const r = cv.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
    return [Math.round(x * 10000) / 10000, Math.round(y * 10000) / 10000];
  }

  let flushT = null;
  function flush(final) {
    if (!cur) return;
    if (cur.pending.length >= 2) {
      const pts = cur.pending; cur.pending = [];
      // نكرر آخر نقطة من الدفعة السابقة حتى يتصل الخط
      const batch = cur.sentAny ? cur.last.concat(pts) : pts;
      cur.last = pts.slice(-2); cur.sentAny = true;
      S.send('stroke', { id: cur.id, color: cur.color, size: cur.size, pts: batch.slice(0, 200) }, (r) => { if (!r.ok && r.error) S.toast(r.error); });
    }
    if (final) { clearTimeout(flushT); flushT = null; }
  }

  function onDown(e) {
    if (!isDrawer()) return;
    e.preventDefault();
    try { cv.setPointerCapture(e.pointerId); } catch (_) {}
    const id = (S.playerId.slice(0, 6) + Date.now().toString(36) + Math.random().toString(36).slice(2, 5)).replace(/[^\w-]/g, '');
    const p = pos(e);
    cur = { id, color: tool.color, size: tool.size, pending: p.slice(), last: p.slice(), sentAny: false, total: 1 };
    const s = { id, color: cur.color, size: cur.size, pts: p.concat(p) };
    strokes.push(s); drawSeg({ ...s, pts: p });
    cur.local = s;
    cur.local.pts = p.slice();
    flushT = setTimeout(() => flush(), 60);
  }

  function onMove(e) {
    if (!cur) return;
    e.preventDefault();
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of (evs.length ? evs : [e])) {
      if (cur.total >= 3900) break; // حد الخادم 8000 رقم
      const p = pos(ev);
      const l = cur.local.pts;
      const lx = l[l.length - 2], ly = l[l.length - 1];
      if (Math.abs(lx - p[0]) < 0.002 && Math.abs(ly - p[1]) < 0.002) continue;
      l.push(p[0], p[1]);
      cur.pending.push(p[0], p[1]);
      cur.total++;
      ctx.beginPath();
      ctx.strokeStyle = cur.color === 'eraser' ? '#fff' : cur.color;
      const lw = SIZES[cur.size] * W;
      ctx.lineWidth = cur.color === 'eraser' ? lw * 2.5 : lw;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.moveTo(lx * W, ly * H); ctx.lineTo(p[0] * W, p[1] * H); ctx.stroke();
    }
    if (cur.pending.length >= 60) flush();
    else if (!flushT) flushT = setTimeout(() => { flushT = null; flush(); }, 60);
  }

  function onUp() {
    if (!cur) return;
    // نقطة وحيدة (نقرة): نضمن نقطتين لتقبلها الخوادم
    if (!cur.sentAny && cur.pending.length === 2) cur.pending.push(cur.pending[0], cur.pending[1]);
    flush(true);
    cur = null;
  }

  // ───────── العدّاد ─────────
  function startTick() {
    if (tick) return;
    tick = setInterval(() => {
      if (!root || !st) return;
      const n = root.querySelector('[data-timer]');
      if (!n || !st.remainingMs) return;
      const left = Math.max(0, Math.ceil((st.remainingMs - (performance.now() - recvAt)) / 1000));
      n.textContent = left + ' ث';
      n.classList.toggle('low', left <= 10);
    }, 250);
  }

  // ───────── أجزاء الواجهة ─────────
  function send(action, data, cb) {
    S.send(action, data, (r) => { if (!r.ok) S.toast(r.error); if (cb) cb(r); });
  }

  function timer() {
    return st.remainingMs ? el('span', { class: 'chip timer', 'data-timer': '' }) : null;
  }

  function header() {
    let mid;
    if (st.phase === 'drawing') {
      if (st.you.isDrawer) mid = el('span', {}, 'ارسم: ', el('b', { class: 'dr-word', text: st.word }));
      else if (st.mask) mid = el('span', { class: 'dr-mask', dir: 'ltr', text: st.mask.map((c) => (c === '_' ? '＿' : c)).join(' ') });
    }
    return el('div', { class: 'g-head dr-head' },
      el('div', {},
        el('div', { class: 'muted small', text: `الدور ${st.turn} / ${st.totalTurns}` }),
        el('div', { class: 'g-cat' }, mid || (st.phase === 'choose' ? `${nm(st.drawerId)} يختار كلمة…` : '')),
      ),
      timer(),
    );
  }

  function tools() {
    const colors = el('div', { class: 'dr-colors' }, COLORS.map((c) => el('button', {
      class: 'dr-color' + (c === 'eraser' ? ' eraser' : '') + (tool.color === c ? ' on' : ''),
      style: c === 'eraser' ? '' : `background:${c}`,
      'aria-label': c === 'eraser' ? 'ممحاة' : 'لون',
      text: c === 'eraser' ? '🧽' : '',
      onclick: () => { tool.color = c; paintTools(); },
    })));
    const sizes = el('div', { class: 'dr-sizes' }, SIZES.map((_, i) => el('button', {
      class: 'dr-size' + (tool.size === i ? ' on' : ''),
      'aria-label': 'حجم',
      onclick: () => { tool.size = i; paintTools(); },
    }, el('i', { style: `width:${6 + i * 6}px;height:${6 + i * 6}px` }))));
    return el('div', { class: 'dr-tools', 'data-tools': '' },
      colors, sizes,
      el('button', { class: 'btn small', text: '↩️ تراجع', onclick: () => { send('undo', {}, (r) => { if (r.ok) { strokes.pop(); redraw(); } }); } }),
      el('button', { class: 'btn small', text: '🗑️ مسح', onclick: () => { send('clear', {}, (r) => { if (r.ok) { strokes = []; redraw(); } }); } }),
    );
  }

  // تحديث حالة الأزرار بدون إعادة بناء
  function paintTools() {
    const t = root && root.querySelector('[data-tools]');
    if (!t) return;
    const fresh = tools();
    t.replaceWith(fresh);
  }

  function board() {
    const wrap = el('div', { class: 'dr-board' + (isDrawer() ? ' can' : '') }, cv);
    if (st.phase === 'choose') {
      const ov = el('div', { class: 'dr-overlay' });
      if (st.you.isDrawer && st.options) {
        ov.append(el('h3', { text: 'اختار كلمة ترسمها' }),
          el('div', { class: 'dr-opts' }, st.options.map((w, i) => el('button', {
            class: 'btn primary', text: w, onclick: () => send('pick', { index: i }),
          }))));
      } else ov.append(el('div', { class: 'dr-wait', text: `🎨 ${nm(st.drawerId)} راه يختار الكلمة…` }));
      wrap.append(ov);
    }
    if (st.phase === 'roundEnd' && st.result) {
      const r = st.result;
      const gains = Object.entries(r.gain || {}).filter(([, g]) => g > 0).sort((a, b) => b[1] - a[1]);
      wrap.append(el('div', { class: 'dr-overlay' },
        el('div', { class: 'muted', text: r.cancelled ? 'الرسّام خرج' : 'الكلمة كانت' }),
        el('div', { class: 'dr-bigword', text: r.word }),
        el('div', { class: 'dr-gains' }, gains.length
          ? gains.map(([id, g]) => el('div', {}, `${nm(id)} `, el('b', { text: '+' + g })))
          : el('div', { class: 'muted', text: 'ما حد خمّن 😅' })),
      ));
    }
    return wrap;
  }

  function guessBox() {
    if (st.phase !== 'drawing') return null;
    if (st.you.isDrawer) return el('div', { class: 'muted small center', text: 'ارسم! الباقي يخمّنو.' });
    if (!st.you.inGame) return el('div', { class: 'muted small center', text: 'تتفرّج هذه الجولة' });
    if (st.you.solved) return el('div', { class: 'dr-solved', text: '✅ لقيتها! استنى الباقي…' });
    const inp = el('input', {
      class: 'gin', type: 'text', maxlength: '40', placeholder: 'اكتب تخمينك…', autocomplete: 'off', enterkeyhint: 'send',
      value: draft,
      oninput: (e) => { draft = e.target.value; },
    });
    const go = (e) => {
      if (e) e.preventDefault();
      const t = draft.trim();
      if (!t) return;
      draft = ''; inp.value = '';
      send('guess', { text: t });
      inp.focus();
    };
    return el('form', { class: 'dr-guess', onsubmit: go }, inp, el('button', { class: 'btn primary', type: 'submit', text: 'خمّن' }));
  }

  function feed() {
    const g = (st.guesses || []).slice(-8);
    return el('div', { class: 'dr-feed', 'data-feed': '' }, g.map((x) => (x.correct
      ? el('div', { class: 'ok' }, `🎉 ${nm(x.pid)} لقاها!`)
      : el('div', {}, el('b', { text: nm(x.pid) + ': ' }), x.text))));
  }

  function players() {
    const list = [...st.players].sort((a, b) => b.score - a.score);
    return el('div', { class: 'dr-players' }, list.map((p) => el('div', {
      class: 'dr-p' + (p.isDrawer ? ' drawer' : '') + (p.solved ? ' solved' : '') + (p.connected ? '' : ' off'),
    }, el('span', { class: 'n', text: (p.isDrawer ? '✏️ ' : p.solved ? '✅ ' : '') + p.name + (p.id === st.you.id ? ' (أنت)' : '') }),
      el('b', { text: p.score }))));
  }

  function over() {
    const list = [...st.players].sort((a, b) => b.score - a.score);
    const medals = ['🥇', '🥈', '🥉'];
    return el('div', { class: 'card narrow center' },
      el('h2', { text: '🏆 النتيجة النهائية' }),
      el('div', { class: 'dr-final' }, list.map((p, i) => el('div', { class: i === 0 ? 'win' : '' },
        el('span', { text: `${medals[i] || i + 1 + '.'} ${p.name}` }), el('b', { text: p.score })))),
      st.you.isHost
        ? el('div', { class: 'row-btns' },
          el('button', { class: 'btn primary', text: 'جولة جديدة 🔁', onclick: () => send('again') }),
          el('button', { class: 'btn ghost', text: 'رجوع للقاعة', onclick: () => send('end') }))
        : el('div', { class: 'muted small', text: 'استنى المضيف…' }),
    );
  }

  // ───────── العرض ─────────
  function render(state, container) {
    const prevKey = canvasKey;
    st = state; root = container; recvAt = performance.now();
    ensureCanvas();
    startTick();

    const key = st.turn + ':' + (st.phase === 'choose' ? 'c' : 'd');
    if (st.phase === 'over') {
      root.replaceChildren(el('div', { class: 'game-root dr' }, players(), over()));
      canvasKey = ''; return;
    }
    // نعيد بناء اللوحة عند أول عرض أو تغيّر الدور؛ وإلا الأحداث الفورية تتكفل
    if (key !== prevKey) {
      strokes = (st.strokes || []).map((s) => ({ id: s.id, color: s.color, size: s.size, pts: s.pts.slice() }));
      redraw();
      canvasKey = key; cur = null;
    } else if (!isDrawer() && st.strokes && st.strokes.length !== strokes.length) {
      // إعادة اتصال أو فقدان حدث: نزامن مع الخادم
      strokes = st.strokes.map((s) => ({ id: s.id, color: s.color, size: s.size, pts: s.pts.slice() }));
      redraw();
    }
    if (st.phase === 'drawing' && st.you.isDrawer && !wasDrawer) draft = '';
    wasDrawer = st.you.isDrawer;

    // لا نعيد بناء الشاشة والرسّام يرسم أو الكاتب يكتب: نبدّل أجزاء فقط
    const active = document.activeElement;
    const typing = active && active.classList && active.classList.contains('gin');
    root.replaceChildren(el('div', { class: 'game-root dr' },
      header(), board(),
      isDrawer() ? tools() : null,
      guessBox(), feed(), players()));
    if (typing) { const i = root.querySelector('input.gin'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
    const n = root.querySelector('[data-timer]');
    if (n) n.textContent = Math.max(0, Math.ceil(st.remainingMs / 1000)) + ' ث';
    const f = root.querySelector('[data-feed]'); if (f) f.scrollTop = f.scrollHeight;
  }

  function onEvent(event, p) {
    if (!cv) return;
    if (event === 'stroke') addStroke(p);
    else if (event === 'undo') { strokes.pop(); redraw(); }
    else if (event === 'clear') { strokes = []; redraw(); }
  }

  function cleanup() {
    clearInterval(tick); tick = null;
    st = null; root = null; cv = null; ctx = null; strokes = []; canvasKey = ''; cur = null; draft = ''; wasDrawer = false;
  }

  S.games.draw = { render, cleanup, onEvent };
})();
