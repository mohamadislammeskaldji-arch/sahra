// مؤثرات صوتية مولَّدة مباشرة في المتصفح (WebAudio) — بلا ملفات صوت
(function () {
  let ctx = null, master = null;
  let on = true;
  try { on = localStorage.getItem('sahra.sound') !== '0'; } catch (e) {}
  let last = {};

  function ac() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.5;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  // نغمة وحدة: تردد، بداية (ثا)، مدة، نوع الموجة، شدة
  function tone(f, t0, dur, type, vol, slideTo) {
    const c = ac(); if (!c) return;
    const o = c.createOscillator(), g = c.createGain();
    const t = c.currentTime + t0;
    o.type = type || 'sine';
    o.frequency.setValueAtTime(f, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol || 0.2, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master);
    o.start(t); o.stop(t + dur + 0.05);
  }
  function noise(t0, dur, vol, hp) {
    const c = ac(); if (!c) return;
    const n = Math.floor(c.sampleRate * dur), buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const s = c.createBufferSource(); s.buffer = buf;
    const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp || 1500;
    const g = c.createGain(); g.gain.value = vol || 0.15;
    s.connect(f); f.connect(g); g.connect(master);
    s.start(c.currentTime + t0);
  }

  const FX = {
    click:  () => tone(520, 0, 0.06, 'triangle', 0.12),
    tap:    () => tone(380, 0, 0.05, 'sine', 0.10),
    pop:    () => tone(300, 0, 0.12, 'sine', 0.2, 700),
    join:   () => { tone(523, 0, 0.12, 'sine', 0.18); tone(784, 0.09, 0.18, 'sine', 0.18); },
    leave:  () => { tone(523, 0, 0.12, 'sine', 0.16); tone(330, 0.09, 0.2, 'sine', 0.16); },
    msg:    () => { tone(880, 0, 0.08, 'sine', 0.13); tone(1175, 0.07, 0.1, 'sine', 0.1); },
    turn:   () => { tone(659, 0, 0.12, 'triangle', 0.2); tone(988, 0.11, 0.22, 'triangle', 0.2); },
    start:  () => { [392, 494, 587, 784].forEach((f, i) => tone(f, i * 0.09, 0.22, 'triangle', 0.18)); },
    end:    () => { [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.12, 0.35, 'sine', 0.2)); },
    error:  () => { tone(220, 0, 0.16, 'sawtooth', 0.12); tone(165, 0.12, 0.2, 'sawtooth', 0.12); },
    ok:     () => { tone(660, 0, 0.1, 'sine', 0.16); tone(880, 0.08, 0.14, 'sine', 0.16); },
    tick:   () => tone(1000, 0, 0.03, 'square', 0.06),
    card:   () => noise(0, 0.09, 0.18, 2500),
    dice:   () => { for (let i = 0; i < 6; i++) { tone(300 + Math.random() * 400, i * 0.06, 0.04, 'square', 0.07); noise(i * 0.06, 0.04, 0.08, 3000); } },
    win:    () => { [523, 659, 784, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.1, 0.25, 'triangle', 0.2)); },
  };

  function play(name) {
    if (!on || !FX[name]) return;
    const now = Date.now();
    if (last[name] && now - last[name] < 60) return; // لا تكرر بسرعة
    last[name] = now;
    try { FX[name](); } catch (e) {}
  }

  function setOn(v) {
    on = !!v;
    try { localStorage.setItem('sahra.sound', on ? '1' : '0'); } catch (e) {}
    const b = document.getElementById('dockSound');
    if (b) {
      b.querySelector('.di').textContent = on ? '🔊' : '🔇';
      b.querySelector('.dl').textContent = on ? 'المؤثرات' : 'صامت';
    }
    if (on) play('ok');
  }

  window.Sahra = window.Sahra || {};
  window.Sahra.sound = { play, setOn, isOn: () => on };

  // صوت تلقائي لكل الأزرار (يقدر زر يعطّلو بـ data-nosound أو يحدد صوتو بـ data-sfx)
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button, .game, .chip, [role="button"], .opt, .card-btn');
    if (!b || b.disabled || b.closest('[data-nosound]') || b.id === 'dockSound') return;
    const sfx = b.dataset && b.dataset.sfx;
    play(sfx || (b.classList.contains('primary') ? 'click' : 'tap'));
  }, true);

  document.addEventListener('DOMContentLoaded', () => {
    const b = document.getElementById('dockSound');
    if (b) {
      b.addEventListener('click', () => setOn(!on));
      setOn(on); // يحدّث الأيقونة
      if (on) last.ok = 0;
    }
  });
})();
