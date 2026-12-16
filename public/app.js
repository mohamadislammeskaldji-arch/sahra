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
    syncVoicePeers();
  }

  function leaveRoomLocal() {
    stopVoice();
    stopGameUI();
    room = null;
    store.del('sahra.room');
    history.replaceState(null, '', location.pathname);
    show('viewHome');
  }


  // ───────────── صوت الغرفة عبر WebRTC ─────────────
  const voice = {
    enabled: false,
    stream: null,
    peers: new Map(),
    volumes: new Map(),
  };
  const voiceDock = $('voiceDock');
  const voiceToggle = $('voiceToggle');
  const voiceStatus = $('voiceStatus');
  const voicePlayers = $('voicePlayers');
  const rtcConfig = {
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
  };

  function voiceSignal(to, data) {
    socket.emit('voice:signal', { to, ...data });
  }

  function closePeer(id) {
    const peer = voice.peers.get(id);
    if (!peer) return;
    try { peer.pc.close(); } catch {}
    if (peer.audio) peer.audio.remove();
    voice.peers.delete(id);
  }

  function ensurePeer(id) {
    if (!id || id === playerId || voice.peers.has(id)) return voice.peers.get(id);
    const pc = new RTCPeerConnection(rtcConfig);
    const transceiver = pc.addTransceiver('audio', { direction: 'sendrecv' });
    const audio = document.createElement('audio');
    audio.autoplay = true;
    audio.playsInline = true;
    audio.dataset.playerId = id;
    audio.volume = voice.volumes.has(id) ? voice.volumes.get(id) : 1;
    document.body.append(audio);
    const peer = { pc, transceiver, audio, pendingCandidates: [] };
    voice.peers.set(id, peer);

    pc.onicecandidate = (event) => {
      if (event.candidate) voiceSignal(id, { candidate: event.candidate });
    };
    pc.ontrack = (event) => {
      audio.srcObject = event.streams[0] || new MediaStream([event.track]);
      audio.play().catch(() => {});
      renderVoicePlayers();
    };
    pc.onconnectionstatechange = () => {
      renderVoicePlayers();
      if (pc.connectionState === 'failed') {
        try { pc.restartIce(); } catch {}
      }
    };

    if (voice.stream) {
      const track = voice.stream.getAudioTracks()[0];
      if (track) transceiver.sender.replaceTrack(track).catch(() => {});
    }

    // طرف واحد فقط ينشئ العرض لتفادي إنشاء اتصالين بين نفس اللاعبين.
    if (playerId.localeCompare(id) < 0) {
      pc.createOffer()
        .then((offer) => pc.setLocalDescription(offer))
        .then(() => voiceSignal(id, { description: pc.localDescription }))
        .catch((err) => console.warn('Voice offer failed:', err));
    }
    return peer;
  }

  async function handleVoiceSignal(message) {
    const { from, description, candidate } = message || {};
    if (!room || !room.players.some((p) => p.id === from && p.connected)) return;
    const peer = ensurePeer(from);
    if (!peer) return;
    try {
      if (description) {
        await peer.pc.setRemoteDescription(description);
        for (const item of peer.pendingCandidates.splice(0)) {
          try { await peer.pc.addIceCandidate(item); } catch {}
        }
        if (description.type === 'offer') {
          const answer = await peer.pc.createAnswer();
          await peer.pc.setLocalDescription(answer);
          voiceSignal(from, { description: peer.pc.localDescription });
        }
      }
      if (candidate) {
        if (peer.pc.remoteDescription) await peer.pc.addIceCandidate(candidate);
        else peer.pendingCandidates.push(candidate);
      }
    } catch (err) {
      console.warn('Voice signaling failed:', err);
    }
  }

  function syncVoicePeers() {
    if (!room) return;
    const active = new Set(room.players.filter((p) => p.connected && p.id !== playerId).map((p) => p.id));
    for (const id of [...voice.peers.keys()]) if (!active.has(id)) closePeer(id);
    for (const id of active) ensurePeer(id);
    voiceDock.hidden = false;
    renderVoicePlayers();
  }

  function renderVoicePlayers() {
    if (!voicePlayers || !room) return;
    const others = room.players.filter((p) => p.id !== playerId);
    voicePlayers.replaceChildren(...others.map((p) => {
      const peer = voice.peers.get(p.id);
      const state = peer ? peer.pc.connectionState : 'connecting';
      const status = !p.connected ? 'غير متصل' :
        state === 'connected' ? 'متصل صوتياً' :
        state === 'failed' ? 'تعذر الاتصال' : 'يتصل…';
      const row = el('div', { class: 'voice-player' },
        el('span', { class: 'voice-player-name', text: p.name }),
        el('span', { class: 'voice-player-state', text: status }),
      );
      if (peer) {
        const volume = el('input', {
          class: 'voice-volume', type: 'range', min: '0', max: '1', step: '0.05',
          value: String(voice.volumes.has(p.id) ? voice.volumes.get(p.id) : 1),
          'aria-label': `صوت ${p.name}`,
        });
        volume.addEventListener('input', () => {
          const value = Number(volume.value);
          voice.volumes.set(p.id, value);
          peer.audio.volume = value;
        });
        row.append(volume);
      }
      return row;
    }));
  }

  async function startVoice() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      toast('الصوت يحتاج HTTPS أو localhost ومتصفح يدعم WebRTC.');
      return;
    }
    try {
      voice.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      voice.enabled = true;
      for (const [id, peer] of voice.peers) {
        const track = voice.stream.getAudioTracks()[0];
        await peer.transceiver.sender.replaceTrack(track);
      }
      voiceToggle.textContent = 'كتم المايك';
      voiceToggle.classList.add('is-on');
      voiceToggle.classList.remove('is-muted');
      voiceStatus.textContent = 'الميكروفون يعمل';
      voiceStatus.classList.add('is-on');
      voiceStatus.classList.remove('is-muted');
      renderVoicePlayers();
    } catch (err) {
      toast(err.name === 'NotAllowedError'
        ? 'لازم تسمح للموقع باستعمال الميكروفون.'
        : 'ما قدرناش نشغلو الميكروفون.');
    }
  }

  function toggleVoiceMute() {
    if (!voice.stream) return;
    voice.enabled = !voice.enabled;
    voice.stream.getAudioTracks().forEach((track) => { track.enabled = voice.enabled; });
    voiceToggle.textContent = voice.enabled ? 'كتم المايك' : 'فك كتم المايك';
    voiceToggle.classList.toggle('is-on', voice.enabled);
    voiceToggle.classList.toggle('is-muted', !voice.enabled);
    voiceStatus.textContent = voice.enabled ? 'الميكروفون يعمل' : 'الميكروفون مكتوم';
    voiceStatus.classList.toggle('is-on', voice.enabled);
    voiceStatus.classList.toggle('is-muted', !voice.enabled);
  }

  function stopVoice() {
    if (voice.stream) voice.stream.getTracks().forEach((track) => track.stop());
    voice.stream = null;
    voice.enabled = false;
    for (const id of [...voice.peers.keys()]) closePeer(id);
    voiceDock.hidden = true;
    voiceToggle.textContent = 'تشغيل المايك';
    voiceToggle.classList.remove('is-on', 'is-muted');
    voiceStatus.textContent = 'الميكروفون متوقف';
    voiceStatus.classList.remove('is-on', 'is-muted');
    voicePlayers.replaceChildren();
  }

  voiceToggle.addEventListener('click', () => {
    if (!voice.stream) startVoice();
    else toggleVoiceMute();
  });
  socket.on('voice:signal', handleVoiceSignal);

  // ───────── الأحداث من الخادم ─────────
  socket.on('catalog', (list) => { catalog = list; renderHomeCatalog(); if (room) renderRoom(); });

  socket.on('room:update', (r) => {
    room = r;
    if (currentView === 'viewGame' && r.status !== 'playing') { stopGameUI(); show('viewRoom'); }
    renderRoom();
    syncVoicePeers();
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
  socket.on('disconnect', () => {
    for (const id of [...voice.peers.keys()]) closePeer(id);
  });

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
