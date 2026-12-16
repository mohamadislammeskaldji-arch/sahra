(() => {
  const $ = (id) => document.getElementById(id);
  const socket = io();

  // ───────── هوية اللاعب (محفوظة في المتصفح، بلا حساب) ─────────
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
    del(k) { try { localStorage.removeItem(k); } catch {} },
  };
  function uid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return 'p-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  }
  let playerId = store.get('sahra.pid');
  if (!playerId) { playerId = uid(); store.set('sahra.pid', playerId); }
  let name = store.get('sahra.name') || '';

  let catalog = [];
  let room = null;

  // ───────── أدوات ─────────
  function el(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid != null) n.append(kid);
    return n;
  }

  let toastTimer;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
  }

  let currentView = null;
  function show(view) {
    currentView = view;
    for (const v of ['viewName', 'viewHome', 'viewRoom', 'viewGame']) $(v).hidden = v !== view;
    $('me').hidden = view === 'viewName';
    $('meName').textContent = name;
  }

  // مدخل للألعاب (كل لعبة في public/games/<id>.js تسجّل روحها هنا)
  let activeGame = null;
  window.Sahra = {
    el, toast, games: {},
    send: (action, data, cb) => socket.emit('game:action', { action, data }, cb),
  };
  function stopGameUI() {
    if (activeGame && window.Sahra.games[activeGame]) window.Sahra.games[activeGame].cleanup();
    activeGame = null;
    $('gameRoot').replaceChildren();
  }

  const isHost = () => room && room.hostId === playerId;
  const gameById = (id) => catalog.find((g) => g.id === id);

  // ───────── الكتالوج ─────────
  function gameCard(g, { interactive, selected, locked }) {
    const badge = g.soon ? el('span', { class: 'badge soon', text: 'قريباً' })
      : !g.ready ? el('span', { class: 'badge', text: 'قيد التصميم' }) : null;
    const meta = el('div', { class: 'meta', text: `${g.min}–${g.max} لاعبين` });
    const card = el(interactive ? 'button' : 'div', {
      class: 'game' + (selected ? ' selected' : '') + (locked ? ' locked' : ''),
      ...(interactive ? { type: 'button' } : {}),
    },
      badge,
      el('span', { class: 'ico', text: g.icon, 'aria-hidden': 'true' }),
      el('h3', { text: g.name }),
      el('p', { text: g.desc }),
      meta,
    );
    return card;
  }

  function renderHomeCatalog() {
    const box = $('catalogHome');
    box.replaceChildren(...catalog.map((g) => gameCard(g, {})));
  }

  function renderRoomCatalog() {
    const box = $('catalogRoom');
    const host = isHost();
    box.replaceChildren(...catalog.map((g) => {
      const card = gameCard(g, { interactive: true, selected: room.game === g.id, locked: !host });
      if (host) card.addEventListener('click', () => {
        socket.emit('room:selectGame', { game: room.game === g.id ? null : g.id }, (r) => {
          if (!r.ok) toast(r.error);
        });
      });
      return card;
    }));
  }

  // ───────── الغرفة ─────────
  function renderRoom() {
    if (!room) return;
    $('roomCode').textContent = room.code;
    $('playerCount').textContent = room.players.length;

    $('players').replaceChildren(...room.players.map((p) => {
      const li = el('li', { class: 'player' + (p.connected ? '' : ' off') },
        el('span', { class: 'dot', title: p.connected ? 'متصل' : 'انقطع النت' }),
        el('span', { class: 'nm', text: p.name }),
        p.id === playerId ? el('span', { class: 'you', text: '(أنت)' }) : null,
        p.id === room.hostId ? el('span', { class: 'tag', text: '👑 صاحب الغرفة' }) : null,
      );
      if (isHost() && p.id !== playerId) {
        li.append(el('button', {
          class: 'kick', type: 'button', text: 'اطرد',
          onclick: () => socket.emit('room:kick', { playerId: p.id }, (r) => !r.ok && toast(r.error)),
        }));
      }
      return li;
    }));

    const g = gameById(room.game);
    $('gameHint').textContent = isHost()
      ? 'اختار اللعبة، ولما الكل يكون موجود ابدا.'
      : g ? 'صاحب الغرفة اختار اللعبة، استنى يبدا.' : 'صاحب الغرفة راهو يختار اللعبة…';
    renderRoomCatalog();

    const start = $('startBtn');
    start.hidden = !isHost();
    start.disabled = !g;
    start.textContent = g ? `ابدأ ${g.name}` : 'اختار لعبة الأول';
    $('startErr').textContent = '';
  }

  function enterRoom(r) {
    room = r;
    store.set('sahra.room', r.code);
    history.replaceState(null, '', '?room=' + r.code);
    show('viewRoom');
    renderRoom();
  }

  function leaveRoomLocal() {
    stopGameUI();
    room = null;
    store.del('sahra.room');
    history.replaceState(null, '', location.pathname);
    show('viewHome');
  }

  // ───────── الأحداث من الخادم ─────────
  socket.on('catalog', (list) => { catalog = list; renderHomeCatalog(); if (room) renderRoom(); });

  socket.on('room:update', (r) => {
    room = r;
    if (currentView === 'viewGame' && r.status !== 'playing') { stopGameUI(); show('viewRoom'); }
    renderRoom();
  });

  socket.on('game:state', (state) => {
    const g = window.Sahra.games[state.game];
    if (!g) return;
    if (activeGame && activeGame !== state.game) stopGameUI();
    activeGame = state.game;
    if (currentView !== 'viewGame') show('viewGame');
    g.render(state, $('gameRoot'));
  });

  socket.on('game:ended', ({ message }) => {
    stopGameUI();
    if (room) { show('viewRoom'); renderRoom(); }
    toast(message);
  });

  socket.on('room:kicked', () => {
    leaveRoomLocal();
    toast('صاحب الغرفة طردك.');
  });

  // إعادة الاتصال التلقائي (تحديث الصفحة أو انقطاع النت)
  socket.on('connect', () => {
    const urlCode = new URLSearchParams(location.search).get('room');
    const code = (room && room.code) || urlCode || store.get('sahra.room');
    if (!name || !code) return;
    socket.emit('room:join', { code, name, playerId }, (r) => {
      if (r.ok) return enterRoom(r.room);
      store.del('sahra.room');
      if (room) leaveRoomLocal();
      else history.replaceState(null, '', location.pathname);
      toast(r.error);
    });
  });

  // ───────── الواجهة ─────────
  $('nameForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('nameInput').value.replace(/\s+/g, ' ').trim();
    if (v.length < 2 || v.length > 16) { $('nameErr').textContent = 'الاسم لازم يكون بين 2 و 16 حرف.'; return; }
    $('nameErr').textContent = '';
    name = v;
    store.set('sahra.name', name);
    const urlCode = new URLSearchParams(location.search).get('room');
    if (urlCode) {
      socket.emit('room:join', { code: urlCode, name, playerId }, (r) => {
        if (r.ok) enterRoom(r.room); else { toast(r.error); show('viewHome'); }
      });
    } else show('viewHome');
  });

  $('changeName').addEventListener('click', () => {
    if (room) { toast('اخرج من الغرفة الأول باش تبدّل اسمك.'); return; }
    $('nameInput').value = name;
    show('viewName');
    $('nameInput').focus();
  });

  $('createBtn').addEventListener('click', () => {
    $('homeErr').textContent = '';
    socket.emit('room:create', { name, playerId }, (r) => {
      if (r.ok) enterRoom(r.room); else $('homeErr').textContent = r.error;
    });
  });

  $('joinForm').addEventListener('submit', (e) => {
    e.preventDefault();
    $('homeErr').textContent = '';
    const code = $('codeInput').value.trim().toUpperCase();
    socket.emit('room:join', { code, name, playerId }, (r) => {
      if (r.ok) enterRoom(r.room); else $('homeErr').textContent = r.error;
    });
  });
  $('codeInput').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });

  $('copyLink').addEventListener('click', async () => {
    const url = `${location.origin}/?room=${room.code}`;
    try { await navigator.clipboard.writeText(url); toast('تنسخ الرابط، ابعثو للصحاب 👌'); }
    catch { toast(url); }
  });

  $('leaveBtn').addEventListener('click', () => {
    socket.emit('room:leave', {}, () => leaveRoomLocal());
  });

  $('startBtn').addEventListener('click', () => {
    socket.emit('room:start', {}, (r) => { if (!r.ok) $('startErr').textContent = r.error; });
  });

  // ───────── البداية ─────────
  if (name) {
    $('nameInput').value = name;
    show('viewHome');
  } else {
    show('viewName');
    $('nameInput').focus();
  }
})();
