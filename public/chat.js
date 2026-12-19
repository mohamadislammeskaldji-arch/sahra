// الشات + شريط الأزرار السفلي (مايك / قائمة الصوت / شات). يناسب الهاتف: ورقة سفلية تتأقلم مع لوحة المفاتيح.
(() => {
  const S = window.Sahra;
  const $ = (id) => document.getElementById(id);
  const { el, socket } = S;

  const bar = $('dockBar');
  const sheet = $('chatSheet');
  const list = $('chatList');
  const form = $('chatForm');
  const input = $('chatInput');
  const note = $('chatNote');
  const voiceDock = $('voiceDock');
  const btnMic = $('dockMic');
  const btnVoice = $('dockVoice');
  const btnChat = $('dockChat');
  const badge = btnChat.querySelector('.dock-badge');
  const dot = btnVoice.querySelector('.dock-dot');

  const CH = { wolves: '🐺 الذئاب', dead: '💀 الأموات' };
  let msgs = [];
  const seen = new Set();
  let policy = { send: ['all'], read: ['all'], note: '' };
  let readKey = 'all';
  let unread = 0;
  let sending = false;

  const isChatOpen = () => !sheet.hidden;
  const isVoiceOpen = () => voiceDock.classList.contains('open');

  // ───────── فتح/غلق الأوراق (واحدة في المرة) ─────────
  function openChat() {
    voiceDock.classList.remove('open');
    sheet.hidden = false;
    unread = 0; renderBadge();
    layout();
    scrollDown(true);
    setTimeout(() => { if (!input.disabled && matchMedia('(min-width: 721px)').matches) input.focus(); }, 50);
    btnChat.classList.add('active'); btnVoice.classList.remove('active');
  }
  function closeChat() {
    sheet.hidden = true;
    document.body.classList.remove('kb-open');
    sheet.style.removeProperty('bottom'); sheet.style.removeProperty('height');
    btnChat.classList.remove('active');
    input.blur();
  }
  function openVoice() {
    closeChat();
    voiceDock.classList.add('open');
    btnVoice.classList.add('active');
  }
  function closeVoice() { voiceDock.classList.remove('open'); btnVoice.classList.remove('active'); }

  btnChat.addEventListener('click', () => (isChatOpen() ? closeChat() : openChat()));
  btnVoice.addEventListener('click', () => (isVoiceOpen() ? closeVoice() : openVoice()));
  $('chatClose').addEventListener('click', closeChat);
  $('voiceClose').addEventListener('click', closeVoice);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeChat(); closeVoice(); } });

  // ───────── زر المايك السريع (يعكس حالة لوحة الصوت) ─────────
  const voiceToggle = $('voiceToggle');
  const voiceHint = $('voiceHint');
  btnMic.addEventListener('click', () => voiceToggle.click());
  function syncMic() {
    const on = voiceToggle.classList.contains('is-on');
    const muted = voiceToggle.classList.contains('is-muted');
    btnMic.classList.toggle('on', on);
    btnMic.classList.toggle('muted', muted);
    btnMic.querySelector('.di').textContent = muted ? '🔇' : '🎙️';
    btnMic.querySelector('.dl').textContent = on ? 'مفتوح' : muted ? 'مكتوم' : 'شغّل المايك';
    btnMic.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  function syncDot() { dot.hidden = voiceHint.hidden; }
  new MutationObserver(syncMic).observe(voiceToggle, { attributes: true, attributeFilter: ['class'] });
  new MutationObserver(syncDot).observe(voiceHint, { attributes: true, attributeFilter: ['hidden'] });
  syncMic(); syncDot();

  // ───────── لوحة المفاتيح على الهاتف ─────────
  // نستعمل visualViewport باش الورقة تبقى فوق الكيبورد وحقل الكتابة ظاهر.
  // الكيبورد نعتبروه ظاهر فقط إذا نقص الارتفاع المرئي بوضوح عن أكبر ارتفاع شفناه (يخدم مع آيفون وأندرويد).
  let baseH = Math.max(window.innerHeight, (window.visualViewport || {}).height || 0);
  function layout() {
    if (!isChatOpen()) return;
    const vv = window.visualViewport;
    const small = matchMedia('(max-width: 720px)').matches;
    const focused = document.activeElement === input;
    if (vv && !focused) baseH = Math.max(window.innerHeight, vv.height);
    const keyboardUp = small && focused && vv && vv.height < baseH - 120;
    if (keyboardUp) {
      const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      document.body.classList.add('kb-open');
      sheet.style.bottom = kb + 'px';
      sheet.style.height = Math.max(180, Math.min(vv.height - 10, 420)) + 'px';
    } else {
      document.body.classList.remove('kb-open');
      sheet.style.removeProperty('bottom');
      sheet.style.removeProperty('height');
    }
    scrollDown();
  }
  if (window.visualViewport) {
    visualViewport.addEventListener('resize', layout);
    visualViewport.addEventListener('scroll', layout);
  }
  window.addEventListener('orientationchange', () => { baseH = 0; setTimeout(() => { baseH = Math.max(window.innerHeight, (window.visualViewport || {}).height || 0); layout(); }, 300); });
  input.addEventListener('focus', () => setTimeout(layout, 50));
  input.addEventListener('blur', () => setTimeout(layout, 50));

  // ───────── الرسائل ─────────
  function badgeText() { return unread > 99 ? '99+' : String(unread); }
  function renderBadge() {
    badge.hidden = unread === 0;
    badge.textContent = badgeText();
  }

  function atBottom() { return list.scrollHeight - list.scrollTop - list.clientHeight < 80; }
  function scrollDown(force) { if (force || atBottom()) list.scrollTop = list.scrollHeight; }

  function bubble(m) {
    const mine = m.pid === S.playerId;
    return el('div', { class: 'cm' + (mine ? ' mine' : '') + (m.channel !== 'all' ? ' ch-' + m.channel : ''), 'data-id': String(m.id) },
      el('div', { class: 'cm-meta' },
        el('span', { class: 'cm-name', text: mine ? 'أنت' : m.name }),
        m.channel !== 'all' ? el('span', { class: 'cm-ch', text: CH[m.channel] || m.channel }) : null),
      el('div', { class: 'cm-text', text: m.text }));
  }

  function renderAll() {
    list.replaceChildren(...(msgs.length ? msgs.map(bubble) : [el('p', { class: 'chat-empty', text: 'ما كاين حتى رسالة. ابدا أنت 👋' })]));
    scrollDown(true);
  }

  function addMessage(m, fromHistory) {
    if (seen.has(m.id)) return;
    seen.add(m.id);
    msgs.push(m);
    msgs.sort((a, b) => a.id - b.id);
    if (msgs.length > 200) msgs.splice(0, msgs.length - 200);
    if (fromHistory) return;
    const stick = atBottom() || m.pid === S.playerId;
    if (list.querySelector('.chat-empty')) list.replaceChildren();
    list.append(bubble(m));
    if (stick) list.scrollTop = list.scrollHeight;
    if (m.pid !== S.playerId && !isChatOpen()) { unread += 1; renderBadge(); }
  }

  function applyPolicy() {
    const canSend = policy.send.length > 0;
    input.disabled = !canSend;
    input.placeholder = canSend ? 'اكتب رسالة…' : 'ما تقدرش تكتب دابا';
    form.querySelector('button').disabled = !canSend;
    note.textContent = policy.note || '';
    note.hidden = !policy.note;
    sheet.classList.toggle('locked', !canSend);
    const key = policy.read.join(',');
    if (key !== readKey) { readKey = key; syncHistory(); } // صار عندك صلاحية تقرأ قناة جديدة (مثلاً مت): نجيبو سجلها
  }

  function syncHistory() {
    socket.emit('chat:sync', {}, (r) => {
      if (!r || !r.ok) return;
      for (const m of r.history) addMessage(m, true);
      renderAll();
    });
  }

  socket.on('chat:policy', (p) => { policy = p; applyPolicy(); });
  socket.on('chat:message', (m) => { addMessage(m, false); if (window.Sahra && Sahra.sound) Sahra.sound.play('msg'); });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || sending || input.disabled) return;
    sending = true;
    socket.emit('chat:send', { text }, (r) => {
      sending = false;
      if (r && r.ok) { input.value = ''; }
      else S.toast((r && r.error) || 'ما تبعثتش الرسالة.');
      if (document.activeElement !== input) input.focus({ preventScroll: true });
    });
  });

  // ───────── الدخول للغرفة / الخروج ─────────
  S.onRoom((room) => {
    if (room) {
      bar.hidden = false;
      document.body.classList.add('has-dock');
      syncHistory();
    } else {
      bar.hidden = true;
      document.body.classList.remove('has-dock', 'kb-open');
      closeChat(); closeVoice();
      msgs = []; seen.clear(); unread = 0; renderBadge();
      policy = { send: ['all'], read: ['all'], note: '' }; readKey = 'all';
      list.replaceChildren(); input.value = ''; applyPolicy();
    }
  });
  applyPolicy();
})();
