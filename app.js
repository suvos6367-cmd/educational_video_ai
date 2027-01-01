/* ============================================================
   Happy New Year 2027 — interactive magic for Sraddha ♥
   ============================================================ */

(() => {
  'use strict';

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const rand = (min, max) => Math.random() * (max - min) + min;
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

  /* ---------- Starfield ---------- */
  const starsEl = document.getElementById('stars');
  const STAR_COUNT = reducedMotion ? 45 : 110;
  for (let i = 0; i < STAR_COUNT; i++) {
    const s = document.createElement('span');
    s.className = 'star' + (Math.random() < 0.14 ? ' star--big' : '');
    s.style.left = `${rand(0, 100)}%`;
    s.style.top = `${rand(0, 92)}%`;
    s.style.setProperty('--dur', `${rand(1.8, 5.2)}s`);
    s.style.setProperty('--delay', `${rand(-5, 0)}s`);
    s.style.opacity = rand(0.25, 0.9).toFixed(2);
    starsEl.appendChild(s);
  }

  /* ---------- Fireworks canvas ---------- */
  const canvas = document.getElementById('sky');
  const ctx = canvas.getContext('2d');
  let W = 0, H = 0, dpr = 1;
  const rockets = [];
  const particles = [];
  const FIREWORK_COLORS = [
    '#ffd89b', '#ff9ec2', '#ffb3c9', '#fff3d6', '#e4a6ff',
    '#ff8fb3', '#ffe0a8', '#ffc4dd', '#ffffff', '#ffad9b'
  ];

  function resizeCanvas() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);

  function launchRocket(targetX, targetY, count = 1) {
    for (let i = 0; i < count; i++) {
      const tx = targetX == null ? rand(W * 0.12, W * 0.88) : targetX + rand(-55, 55);
      const ty = targetY == null ? rand(H * 0.14, H * 0.52) : targetY + rand(-40, 40);
      const startX = rand(W * 0.15, W * 0.85);
      const flight = rand(42, 65);
      rockets.push({
        x: startX,
        y: H + 10,
        tx, ty,
        vx: (tx - startX) / flight,
        vy: -rand(7.5, 11),
        trail: [],
        color: pick(FIREWORK_COLORS)
      });
    }
  }

  function explode(x, y, color) {
    const n = reducedMotion ? 28 : rand(46, 72);
    for (let i = 0; i < n; i++) {
      const angle = (Math.PI * 2 * i) / n + rand(-0.08, 0.08);
      const speed = rand(1.3, 4.6);
      particles.push({
        x, y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 1,
        decay: rand(0.009, 0.019),
        size: rand(1.1, 2.7),
        color: Math.random() < 0.25 ? '#ffffff' : color
      });
    }
    // A second ring of glitter in a complementary colour
    const accent = pick(FIREWORK_COLORS);
    for (let i = 0; i < 16; i++) {
      const angle = rand(0, Math.PI * 2);
      const speed = rand(0.5, 2.1);
      particles.push({
        x, y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 1,
        decay: rand(0.012, 0.022),
        size: rand(0.9, 1.8),
        color: accent
      });
    }
    if (particles.length > 900) particles.splice(0, particles.length - 900);
  }

  function animateSky() {
    ctx.clearRect(0, 0, W, H);

    for (let i = rockets.length - 1; i >= 0; i--) {
      const r = rockets[i];
      r.trail.push({ x: r.x, y: r.y });
      if (r.trail.length > 9) r.trail.shift();
      r.x += r.vx;
      r.y += r.vy;
      r.vy += 0.12;

      r.trail.forEach((p, idx) => {
        ctx.beginPath();
        ctx.fillStyle = r.color;
        ctx.globalAlpha = (idx / r.trail.length) * 0.6;
        ctx.arc(p.x, p.y, 1.6, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.fillStyle = '#fff8e8';
      ctx.arc(r.x, r.y, 2.2, 0, Math.PI * 2);
      ctx.fill();

      if (r.y <= r.ty || r.vy >= -0.5) {
        explode(r.x, r.y, r.color);
        rockets.splice(i, 1);
      }
    }

    ctx.globalCompositeOperation = 'lighter';
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.vx *= 0.985;
      p.vy = p.vy * 0.985 + 0.055;
      p.life -= p.decay;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * p.life, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    requestAnimationFrame(animateSky);
  }
  animateSky();

  if (!reducedMotion) {
    // Gentle welcome burst, then an occasional firework in the distance
    setTimeout(() => launchRocket(null, null, 3), 700);
    setInterval(() => {
      if (!document.hidden && Math.random() < 0.7) launchRocket(null, null, 1);
    }, 2100);
  }

  /* ---------- Love balloons ---------- */
  const backLayer = document.getElementById('balloonsBack');
  const frontLayer = document.getElementById('balloonsFront');
  const fxLayer = document.getElementById('fxLayer');
  const popsCountEl = document.getElementById('popsCount');

  const BALLOON_COLORS = [
    '#ff9abb', '#ffb3c6', '#ffc09f', '#f58fb8', '#e07bab',
    '#ffa6c1', '#f7a8d0', '#ffd1a9', '#da8fc9', '#ff879f'
  ];
  const LABELS = [
    { text: '♥', kind: 'heart' },
    { text: 'LOVE', kind: 'word' },
    { text: '2027', kind: 'word' },
    { text: 'Sraddha', kind: 'script' },
    { text: '♥', kind: 'heart' },
    { text: 'Forever', kind: 'word' },
    { text: 'Us', kind: 'script' },
    { text: '♥', kind: 'heart' },
    { text: 'Always', kind: 'word' },
    { text: 'My love', kind: 'script' },
    { text: 'You & Me', kind: 'word' }
  ];
  const LOVE_NOTES = [
    'Every single day with you is my favourite day.',
    'You are already my favourite part of 2027. ♥',
    'I choose you — today, tomorrow, and always.',
    'Your smile is my favourite place in the world.',
    'Forever isn’t nearly long enough with you, Sraddha.',
    'You make my world softer, warmer, and brighter.',
    'Here’s to a thousand more little moments together.',
    'I love you more than last year, and less than next year.',
    'My heart has your name written all over it.',
    'Thank you for being exactly who you are.',
    'No matter what 2027 brings, I’ll be right beside you.',
    'You are my favourite hello and my hardest goodbye.',
    'Just a reminder: you are so deeply loved. ♥',
    'If I could bottle how you make me feel, I’d fill the whole sky.'
  ];

  let poppedCount = 0;
  let liveBalloons = 0;
  const MAX_BALLOONS = 32;

  function spawnBalloon(options = {}) {
    if (liveBalloons >= MAX_BALLOONS + 12) return;

    const wrap = document.createElement('div');
    wrap.className = 'balloon-wrap';

    const front = options.front != null ? options.front : Math.random() < 0.22;
    const edgeX = () => (Math.random() < 0.5 ? rand(0, 14) : rand(86, 97));
    const width = options.width || (front ? rand(40, 58) : rand(44, 78));
    const duration = options.duration || rand(18, 30);
    const x = options.x != null ? options.x : front ? edgeX() : rand(1, 95);
    const delay = options.instant ? 0 : options.delay != null ? options.delay : -rand(0, duration * 0.85);
    const color = options.color || pick(BALLOON_COLORS);
    const label = options.label || pick(LABELS);

    wrap.style.setProperty('--x', `${x}%`);
    wrap.style.setProperty('--w', `${width}px`);
    wrap.style.setProperty('--dur', `${duration}s`);
    wrap.style.setProperty('--delay', `${delay}s`);
    wrap.style.setProperty('--drift', `${rand(-70, 70)}px`);
    wrap.style.setProperty('--sway', `${rand(2.6, 4.6)}s`);
    wrap.style.setProperty('--sway-delay', `${rand(-4, 0)}s`);
    wrap.style.setProperty('--string', `${rand(65, 125)}px`);
    wrap.style.setProperty('--color', color);

    const balloon = document.createElement('div');
    balloon.className = 'balloon';
    balloon.setAttribute('role', 'button');
    balloon.setAttribute('tabindex', '0');
    balloon.setAttribute('aria-label', `Pop a love balloon: ${label.text}`);

    const text = document.createElement('span');
    text.className = 'balloon__label' + (label.kind === 'heart' ? ' balloon__label--heart' : label.kind === 'word' ? ' balloon__label--word' : '');
    text.textContent = label.text;
    balloon.appendChild(text);

    const string = document.createElement('span');
    string.className = 'balloon__string';
    balloon.appendChild(string);

    wrap.appendChild(balloon);
    (front ? frontLayer : backLayer).appendChild(wrap);
    liveBalloons++;

    const pop = (ev) => {
      if (wrap.classList.contains('balloon-wrap--pop')) return;
      if (ev) ev.stopPropagation();
      const rect = balloon.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;

      wrap.classList.add('balloon-wrap--pop');
      liveBalloons = Math.max(0, liveBalloons - 1);
      spawnHearts(cx, cy, color);
      showLoveToast(cx, cy);
      playPop();

      poppedCount++;
      popsCountEl.textContent = poppedCount;

      setTimeout(() => wrap.remove(), 180);
    };

    balloon.addEventListener('click', pop);
    balloon.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pop(e); }
    });

    return { wrap, pop };
  }

  function spawnHearts(x, y, color) {
    const glyphs = ['♥', '♡', '✨', '♥', '💗'];
    const count = reducedMotion ? 5 : 14;
    for (let i = 0; i < count; i++) {
      const el = document.createElement('span');
      el.className = 'pop-heart';
      el.textContent = pick(glyphs);
      const angle = rand(0, Math.PI * 2);
      const dist = rand(35, 115);
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      el.style.setProperty('--tx', `${Math.cos(angle) * dist}px`);
      el.style.setProperty('--ty', `${Math.sin(angle) * dist - 25}px`);
      el.style.setProperty('--rot', `${rand(-90, 90)}deg`);
      el.style.setProperty('--s', `${rand(11, 22)}px`);
      el.style.setProperty('--c', Math.random() < 0.65 ? color : '#ffe1a8');
      fxLayer.appendChild(el);
      setTimeout(() => el.remove(), 1000);
    }
  }

  function showLoveToast(x, y) {
    const toast = document.createElement('div');
    toast.className = 'love-toast';
    toast.textContent = pick(LOVE_NOTES);
    const left = Math.max(165, Math.min(window.innerWidth - 165, x));
    const top = Math.max(110, Math.min(window.innerHeight - 130, y));
    toast.style.left = `${left}px`;
    toast.style.top = `${top}px`;
    fxLayer.appendChild(toast);
    setTimeout(() => toast.remove(), 3300);
  }

  function balloonShower(amount = 10) {
    for (let i = 0; i < amount; i++) {
      setTimeout(() => {
        const front = Math.random() < 0.35;
        spawnBalloon({
          x: front ? (Math.random() < 0.5 ? rand(0, 14) : rand(86, 97)) : rand(3, 94),
          instant: true,
          width: front ? rand(40, 56) : rand(46, 78),
          duration: rand(16, 24),
          front
        });
      }, i * 110);
    }
  }

  // Fill the sky right away, staggered across the full screen
  for (let i = 0; i < 26; i++) spawnBalloon();

  // Keep the sky lovingly full
  setInterval(() => {
    if (liveBalloons < MAX_BALLOONS && !document.hidden) spawnBalloon({ instant: true });
  }, 950);

  /* ---------- Music box (Web Audio, opt-in) ---------- */
  let audioCtx = null;
  let musicPlaying = false;
  let musicTimer = null;
  let noteIndex = 0;
  const musicBtn = document.getElementById('musicBtn');

  // Gentle music-box arpeggio: Fmaj7 - C/E - Dm7 - Bbmaj7
  const MELODY = [
    349.23, 440.00, 523.25, 659.25, 523.25, 440.00,
    329.63, 392.00, 523.25, 659.25, 523.25, 392.00,
    293.66, 440.00, 523.25, 698.46, 523.25, 440.00,
    293.66, 349.23, 466.16, 587.33, 466.16, 349.23
  ];

  function ensureAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      audioCtx = new AC();
    }
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }

  function playNote(freq, duration = 0.75, volume = 0.045) {
    const ac = ensureAudio();
    if (!ac) return;
    const now = ac.currentTime;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(now);
    osc.stop(now + duration + 0.05);

    // Soft bell overtone
    const overtone = ac.createOscillator();
    const ogain = ac.createGain();
    overtone.type = 'triangle';
    overtone.frequency.setValueAtTime(freq * 2, now);
    ogain.gain.setValueAtTime(0.0001, now);
    ogain.gain.exponentialRampToValueAtTime(volume * 0.22, now + 0.015);
    ogain.gain.exponentialRampToValueAtTime(0.0001, now + duration * 0.55);
    overtone.connect(ogain);
    ogain.connect(ac.destination);
    overtone.start(now);
    overtone.stop(now + duration * 0.6);
  }

  function playPop() {
    if (!musicPlaying) return;
    const ac = ensureAudio();
    if (!ac) return;
    const now = ac.currentTime;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(180, now + 0.08);
    gain.gain.setValueAtTime(0.05, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  function toggleMusic() {
    musicPlaying = !musicPlaying;
    musicBtn.classList.toggle('is-on', musicPlaying);
    musicBtn.setAttribute('aria-label', musicPlaying ? 'Pause gentle music' : 'Play gentle music');
    musicBtn.querySelector('.icon-btn__glyph').textContent = musicPlaying ? '♫' : '♪';
    if (musicPlaying) {
      ensureAudio();
      const tick = () => {
        if (!musicPlaying) return;
        playNote(MELODY[noteIndex % MELODY.length]);
        noteIndex++;
        musicTimer = setTimeout(tick, 330);
      };
      tick();
    } else {
      clearTimeout(musicTimer);
    }
  }
  musicBtn.addEventListener('click', toggleMusic);

  /* ---------- Love letter ---------- */
  const envelope = document.getElementById('envelope');
  const letterCard = document.getElementById('letterCard');
  const closeLetterBtn = document.getElementById('closeLetterBtn');
  const openLetterBtn = document.getElementById('openLetterBtn');

  function openLetter() {
    if (envelope.classList.contains('is-open')) return;
    envelope.classList.add('is-open');
    letterCard.classList.add('is-open');
    letterCard.setAttribute('aria-hidden', 'false');
    launchRocket(null, null, 4);
    balloonShower(8);
    setTimeout(() => {
      letterCard.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center' });
    }, 320);
  }

  function closeLetter() {
    envelope.classList.remove('is-open');
    letterCard.classList.remove('is-open');
    letterCard.setAttribute('aria-hidden', 'true');
    envelope.focus();
  }

  envelope.addEventListener('click', openLetter);
  envelope.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openLetter(); }
  });
  openLetterBtn.addEventListener('click', openLetter);
  closeLetterBtn.addEventListener('click', closeLetter);

  /* ---------- Buttons ---------- */
  document.getElementById('releaseBtn').addEventListener('click', () => {
    balloonShower(9);
    launchRocket(null, null, 2);
  });
  document.getElementById('balloonBtn').addEventListener('click', () => {
    balloonShower(9);
    launchRocket(null, null, 2);
  });
  document.getElementById('showerBtn').addEventListener('click', () => {
    balloonShower(14);
    launchRocket(null, null, 3);
    const toast = document.createElement('div');
    toast.className = 'love-toast';
    toast.textContent = 'A whole sky full of love, just for you, Sraddha ♥';
    toast.style.left = '50%';
    toast.style.top = '45%';
    fxLayer.appendChild(toast);
    setTimeout(() => toast.remove(), 3300);
  });
  document.getElementById('fireworksBtn').addEventListener('click', () => {
    launchRocket(window.innerWidth * 0.5, window.innerHeight * 0.3, 5);
    const toast = document.createElement('div');
    toast.className = 'love-toast';
    toast.textContent = 'Make a wish, my love… I already made mine: you. ✨';
    toast.style.left = '50%';
    toast.style.top = '45%';
    fxLayer.appendChild(toast);
    setTimeout(() => toast.remove(), 3300);
  });
  document.getElementById('replayBtn').addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
    balloonShower(12);
    setTimeout(() => launchRocket(null, null, 5), 350);
    setTimeout(() => launchRocket(null, null, 4), 1100);
  });

  /* ---------- Scroll reveals ---------- */
  const reveals = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window && !reducedMotion) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.15 });
    reveals.forEach((el) => io.observe(el));
  } else {
    reveals.forEach((el) => el.classList.add('is-visible'));
  }
})();
