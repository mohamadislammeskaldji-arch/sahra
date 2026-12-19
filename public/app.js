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
    if (window.Sahra && Sahra.sound) Sahra.sound.play(/خطأ|ماشي|ما |مش|غير|لا /.test(String(msg)) ? 'error' : 'pop');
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
  const roomHooks = [];
  const _snd = window.Sahra && window.Sahra.sound;
  window.Sahra = {
    sound: _snd,
    el, toast, games: {}, socket, playerId,
    getRoom: () => room,
    onRoom: (fn) => roomHooks.push(fn), // fn(room|null): دخول الغرفة (ولو إعادة اتصال) أو الخروج منها
    send: (action, data, cb) => socket.emit('game:action', { action, data }, cb),
  };
  const fireRoom = (r) => roomHooks.forEach((fn) => { try { fn(r); } catch (e) { console.error(e); } });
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
      'data-id': g.id,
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
    fireRoom(r);
  }

  function leaveRoomLocal() {
    stopVoice();
    stopGameUI();
    room = null;
    fireRoom(null);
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
    sid: Math.random().toString(36).slice(2) + Date.now().toString(36), // معرّف هذه الجلسة (يتبدّل مع كل تحديث للصفحة)
    needsUnlock: false,
  };
  window.__voice = voice; // للتشخيص والاختبارات
  const voiceDock = $('voiceDock');
  const voiceToggle = $('voiceToggle');
  const voiceStatus = $('voiceStatus');
  const voicePlayers = $('voicePlayers');
  const voiceHint = $('voiceHint');
  const qs = new URLSearchParams(location.search);
  // ?relay=1 يجبر الصوت يمشي عبر TURN (للتشخيص)
  const forceRelay = qs.get('relay') === '1';

  const rtcConfig = {
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    iceCandidatePoolSize: 2,
    ...(forceRelay ? { iceTransportPolicy: 'relay' } : {}),
  };
  const iceInfo = { relay: false, loadedAt: 0 };
  let icePromise = null;

  // نجيبو STUN/TURN من الخادم (فيه كلمات سر مؤقتة)، ونجدّدوها كل 20 دقيقة
  function loadIce(force) {
    if (!force && icePromise && Date.now() - iceInfo.loadedAt < 20 * 60 * 1000) return icePromise;
    icePromise = fetch('/ice', { cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => {
        if (Array.isArray(j.iceServers) && j.iceServers.length) {
          rtcConfig.iceServers = j.iceServers;
          iceInfo.relay = !!j.relay;
        }
        iceInfo.loadedAt = Date.now();
        // الاتصالات الجديدة تاخذ الإعداد الجديد، والقديمة تتجدّد كلمة سرها
        for (const peer of voice.peers.values()) { try { peer.pc.setConfiguration(rtcConfig); } catch {} }
      })
      .catch(() => { iceInfo.loadedAt = Date.now() - 15 * 60 * 1000; }); // نعاود بعد 5 دقايق
    return icePromise;
  }
  setInterval(() => { if (voice.peers.size) loadIce(true); }, 20 * 60 * 1000);

  function voiceSignal(to, data) {
    socket.emit('voice:signal', { to, sid: voice.sid, ...data });
  }

  function closePeer(id) {
    const peer = voice.peers.get(id);
    if (!peer) return;
    clearTimeout(peer.slowTimer);
    clearTimeout(peer.disconnectTimer);
    try { peer.pc.close(); } catch {}
    if (peer.audio) { peer.audio.srcObject = null; peer.audio.remove(); }
    voice.peers.delete(id);
  }

  function playAudio(audio) {
    const p = audio.play();
    if (p && p.catch) p.catch(() => { voice.needsUnlock = true; renderVoicePlayers(); });
  }

  // الموبايل يمنع التشغيل التلقائي: أول لمسة في أي مكان تفتح الصوت
  function unlockAudio() {
    for (const peer of voice.peers.values()) {
      if (peer.audio.srcObject && peer.audio.paused) playAudio(peer.audio);
    }
    if (voice.needsUnlock) { voice.needsUnlock = false; renderVoicePlayers(); }
  }
  for (const ev of ['pointerdown', 'touchend', 'keydown']) document.addEventListener(ev, unlockAudio, { passive: true });

  // هل الصوت يمشي مباشرة ولا عبر TURN؟
  async function detectPath(peer) {
    try {
      const stats = await peer.pc.getStats();
      let pair = null;
      stats.forEach((r) => { if (r.type === 'transport' && r.selectedCandidatePairId) pair = stats.get(r.selectedCandidatePairId); });
      if (!pair) stats.forEach((r) => { if (r.type === 'candidate-pair' && r.state === 'succeeded' && (r.nominated || r.selected)) pair = r; });
      if (!pair) return;
      const local = stats.get(pair.localCandidateId);
      const remote = stats.get(pair.remoteCandidateId);
      const types = [local && local.candidateType, remote && remote.candidateType];
      peer.path = types.includes('relay') ? 'relay' : 'direct';
      renderVoicePlayers();
    } catch {}
  }

  function restartPeerIce(id, peer) {
    peer.retries = (peer.retries || 0) + 1;
    if (peer.retries > 3) return;
    if (peer.offerer) {
      peer.iceRestart = true;
      try { peer.pc.restartIce(); } catch { peer.pc.onnegotiationneeded && peer.pc.onnegotiationneeded(); }
    } else {
      voiceSignal(id, { restart: true });
    }
  }

  // نحط مايكنا على قناة الصوت (إذا كانت موجودة)
  function attachLocalTrack(peer) {
    if (!peer.transceiver || !voice.stream) return;
    const track = voice.stream.getAudioTracks()[0];
    if (track) peer.transceiver.sender.replaceTrack(track).catch(() => {});
  }

  function ensurePeer(id) {
    if (!id || id === playerId) return null;
    if (voice.peers.has(id)) return voice.peers.get(id);
    const pc = new RTCPeerConnection(rtcConfig);
    const offerer = playerId < id;
    // المُنشئ فقط ينشئ قناة الصوت. المجيب ياخذ القناة اللي في العرض (وإلا يبقى مايكه ما يخرجش).
    const transceiver = offerer ? pc.addTransceiver('audio', { direction: 'sendrecv' }) : null;
    const audio = document.createElement('audio');
    audio.autoplay = true;
    audio.setAttribute('playsinline', '');
    audio.dataset.playerId = id;
    audio.volume = voice.volumes.has(id) ? voice.volumes.get(id) : 1;
    document.body.append(audio);
    // طرف واحد فقط ينشئ العرض (مقارنة نصية ثابتة على كل الأجهزة، مو localeCompare)
    const peer = {
      pc, transceiver, audio, pendingCandidates: [], remoteSid: null,
      offerer, path: null, slow: false, retries: 0, iceRestart: false,
    };
    voice.peers.set(id, peer);

    pc.onicecandidate = (event) => {
      if (event.candidate) voiceSignal(id, { candidate: event.candidate });
    };
    pc.ontrack = (event) => {
      audio.srcObject = event.streams[0] || new MediaStream([event.track]);
      playAudio(audio);
      renderVoicePlayers();
    };
    pc.onnegotiationneeded = async () => {
      if (!peer.offerer || pc.signalingState !== 'stable') return;
      try {
        const offer = await pc.createOffer(peer.iceRestart ? { iceRestart: true } : undefined);
        peer.iceRestart = false;
        if (pc.signalingState !== 'stable') return;
        await pc.setLocalDescription(offer);
        voiceSignal(id, { description: pc.localDescription });
      } catch (err) {
        console.warn('Voice offer failed:', err);
      }
    };
    const onState = () => {
      renderVoicePlayers();
      const cs = pc.connectionState;
      const is = pc.iceConnectionState;
      if (cs === 'connected') {
        clearTimeout(peer.slowTimer);
        clearTimeout(peer.disconnectTimer);
        peer.slow = false;
        peer.retries = 0;
        detectPath(peer);
      } else if (cs === 'failed' || is === 'failed') {
        restartPeerIce(id, peer);
      } else if (cs === 'disconnected' || is === 'disconnected') {
        clearTimeout(peer.disconnectTimer);
        peer.disconnectTimer = setTimeout(() => {
          if (pc.connectionState === 'disconnected' || pc.iceConnectionState === 'disconnected') restartPeerIce(id, peer);
        }, 4000);
      }
    };
    pc.onconnectionstatechange = onState;
    pc.oniceconnectionstatechange = onState;
    // إذا ما اتّصلش في 12 ثانية نقولو للاعب السبب المحتمل
    peer.slowTimer = setTimeout(() => {
      if (pc.connectionState !== 'connected') { peer.slow = true; renderVoicePlayers(); }
    }, 12000);

    attachLocalTrack(peer);
    return peer;
  }

  async function handleVoiceSignal(message) {
    const { from, sid, restart, description, candidate } = message || {};
    if (!room || !room.players.some((p) => p.id === from && p.connected)) return;
    let peer = voice.peers.get(from);
    // اللاعب الآخر حدّث صفحته (جلسة جديدة): نبدّلو الاتصال القديم
    if (peer && sid && peer.remoteSid && peer.remoteSid !== sid) { closePeer(from); peer = null; }
    if (!peer) peer = ensurePeer(from);
    if (!peer) return;
    if (sid) peer.remoteSid = sid;
    try {
      if (restart) {
        if (peer.offerer) restartPeerIce(from, peer);
        return;
      }
      if (description) {
        await peer.pc.setRemoteDescription(description);
        for (const item of peer.pendingCandidates.splice(0)) {
          try { await peer.pc.addIceCandidate(item); } catch {}
        }
        if (description.type === 'offer') {
          if (!peer.transceiver) {
            const tr = peer.pc.getTransceivers().find((x) => x.mid !== null && x.receiver.track && x.receiver.track.kind === 'audio');
            if (tr) {
              tr.direction = 'sendrecv';
              peer.transceiver = tr;
              attachLocalTrack(peer);
            }
          }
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

  let syncing = false;
  let syncAgain = false;
  async function syncVoicePeers() {
    if (!room) return;
    if (syncing) { syncAgain = true; return; } // تحديث وصل أثناء الانتظار: نعاودو بعد
    syncing = true;
    try {
      do {
        syncAgain = false;
        await loadIce(); // لازم TURN يكون جاهز قبل ما ننشئو الاتصالات
        if (!room) break;
        const active = new Set(room.players.filter((p) => p.connected && p.id !== playerId).map((p) => p.id));
        for (const id of [...voice.peers.keys()]) if (!active.has(id)) closePeer(id);
        for (const id of active) ensurePeer(id);
        voiceDock.hidden = false;
        renderVoicePlayers();
      } while (syncAgain);
    } finally { syncing = false; }
  }

  function peerStatus(p, peer) {
    if (!p.connected) return 'غير متصل';
    if (!peer) return 'يتصل…';
    const cs = peer.pc.connectionState;
    if (cs === 'connected') return peer.path === 'relay' ? 'متصل صوتياً (عبر TURN)' : peer.path === 'direct' ? 'متصل صوتياً (مباشر)' : 'متصل صوتياً';
    if (cs === 'failed') return 'تعذر الاتصال';
    if (peer.slow) return 'الاتصال بطيء…';
    return 'يتصل…';
  }

  function renderVoicePlayers() {
    if (!voicePlayers || !room) return;
    const others = room.players.filter((p) => p.id !== playerId);
    let trouble = false;
    voicePlayers.replaceChildren(...others.map((p) => {
      const peer = voice.peers.get(p.id);
      if (p.connected && peer && (peer.slow || peer.pc.connectionState === 'failed')) trouble = true;
      const row = el('div', { class: 'voice-player' },
        el('span', { class: 'voice-player-name', text: p.name }),
        el('span', { class: 'voice-player-state', text: peerStatus(p, peer) }),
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

    if (voiceHint) {
      let msg = '';
      if (voice.needsUnlock) msg = '🔊 اضغط في أي مكان باش يتفعّل الصوت على تيليفونك.';
      else if (trouble && !iceInfo.relay) msg = '⚠️ الاتصال الصوتي تعثّر. بين الكمبيوتر والتيليفون (داتا الموبايل) يلزم خادم TURN، وما هوش مفعّل في هذا الموقع.';
      else if (trouble) msg = '⚠️ الاتصال الصوتي تعثّر. جرّبو تحدّثو الصفحة، وتأكدو أن شبكة التيليفون ما تحجبش WebRTC.';
      voiceHint.textContent = msg;
      voiceHint.hidden = !msg;
    }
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
      for (const peer of voice.peers.values()) {
        if (peer.transceiver) await peer.transceiver.sender.replaceTrack(voice.stream.getAudioTracks()[0]);
      }
      unlockAudio(); // ضغطة الزر لمسة حقيقية: نفتحو بيها صوت الباقي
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
    voice.needsUnlock = false;
    for (const id of [...voice.peers.keys()]) closePeer(id);
    voiceDock.hidden = true;
    voiceToggle.textContent = 'تشغيل المايك';
    voiceToggle.classList.remove('is-on', 'is-muted');
    voiceStatus.textContent = 'الميكروفون متوقف';
    voiceStatus.classList.remove('is-on', 'is-muted');
    voicePlayers.replaceChildren();
    if (voiceHint) voiceHint.hidden = true;
  }

  voiceToggle.addEventListener('click', () => {
    if (!voice.stream) startVoice();
    else toggleVoiceMute();
  });
  socket.on('voice:signal', handleVoiceSignal);
  // لو رجع الاتصال بالخادم (مثلاً الموبايل نعس ثم فاق) نعيدو بناء الاتصالات
  socket.on('connect', () => { for (const id of [...voice.peers.keys()]) closePeer(id); });

  // ───────── الأحداث من الخادم ─────────
  socket.on('catalog', (list) => { catalog = list; renderHomeCatalog(); if (room) renderRoom(); });

  socket.on('room:update', (r) => {
    if (room && room.code === r.code && Sahra.sound) {
      const a = (room.players || []).length, b = (r.players || []).length;
      if (b > a) Sahra.sound.play('join'); else if (b < a) Sahra.sound.play('leave');
      if (room.status !== 'playing' && r.status === 'playing') Sahra.sound.play('start');
    }
    room = r;
    if (currentView === 'viewGame' && r.status !== 'playing') { stopGameUI(); show('viewRoom'); }
    renderRoom();
    syncVoicePeers();
  });

  socket.on('game:state', (state) => {
    const g = window.Sahra.games[state.game];
    if (!g) return;
    if (activeGame && activeGame !== state.game) stopGameUI();
    if (Sahra.sound && state.turn !== undefined) {
      const mine = state.turn === playerId;
      if (mine && window.__wasMyTurn !== true) Sahra.sound.play('turn');
      window.__wasMyTurn = mine;
    }
    activeGame = state.game;
    if (currentView !== 'viewGame') show('viewGame');
    g.render(state, $('gameRoot'));
  });

  // أحداث فورية من اللعبة (مثلاً خطوط الرسم)
  socket.on('game:event', ({ event, payload }) => {
    const g = activeGame && window.Sahra.games[activeGame];
    if (g && g.onEvent) g.onEvent(event, payload);
  });

  socket.on('game:ended', ({ message }) => {
    window.__wasMyTurn = undefined;
    if (Sahra.sound) Sahra.sound.play('end');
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
