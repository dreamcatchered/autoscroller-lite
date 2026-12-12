
function initSpinWheel() {
  // ── Constants ───────────────────────────────────────────────────────────────
  const DEFAULT_ENTRIES = [
    chrome.i18n.getMessage('spinwheel_default_1') || 'TikTok',
    chrome.i18n.getMessage('spinwheel_default_2') || 'Instagram Reel',
    chrome.i18n.getMessage('spinwheel_default_3') || 'Facebook Reels',
    chrome.i18n.getMessage('spinwheel_default_4') || 'YouTube Shorts',
    chrome.i18n.getMessage('spinwheel_default_5') || 'Read Quick Guide',
    chrome.i18n.getMessage('spinwheel_default_6') || 'Break'
  ];

  const SEGMENT_COLORS = [
    '#171C24', '#0E7A62', '#B4531A', '#39465A',
    '#4C5663', '#2F5D50', '#8A4A20', '#5A6472',
    '#0A5B49', '#6B7684', '#7A3B2E', '#1D232C'
  ];

  const INK_LIGHT  = '#F4F6F8';
  const DISPLAY_FN = '"Bahnschrift SemiBold Condensed","Bahnschrift Condensed","DIN Condensed","Liberation Sans Narrow","Arial Narrow",sans-serif';

  const SPIN_DURATIONS = [
    { label: chrome.i18n.getMessage('spinwheel_duration_quick') || 'Quick',  ms: 2000 },
    { label: chrome.i18n.getMessage('spinwheel_duration_normal') || 'Normal', ms: 4000 },
    { label: chrome.i18n.getMessage('spinwheel_duration_long') || 'Long',   ms: 6000 },
    { label: chrome.i18n.getMessage('spinwheel_duration_epic') || 'Epic',   ms: 9000 }
  ];

  // ── DOM refs ────────────────────────────────────────────────────────────────
  const canvas         = document.getElementById('wheel-canvas');
  const spinBtn        = document.getElementById('wheel-spin-btn');
  const entriesInput   = document.getElementById('wheel-entries-input');
  const addEntryBtn    = document.getElementById('wheel-add-entry');
  const entriesList    = document.getElementById('wheel-entries-list');
  const winnerOverlay  = document.getElementById('wheel-winner-overlay');
  const winnerText     = document.getElementById('wheel-winner-text');
  const winnerDismiss  = document.getElementById('wheel-winner-dismiss');
  const soundToggle    = document.getElementById('wheel-sound-toggle');
  const durationSlider = document.getElementById('wheel-duration-slider');
  const durationLabel  = document.getElementById('wheel-duration-label');
  const historyList    = document.getElementById('wheel-history-list');
  const clearHistoryBtn= document.getElementById('wheel-clear-history');
  const resetEntriesBtn= document.getElementById('wheel-reset-entries');
  const confettiCanvas = document.getElementById('wheel-confetti-canvas');

  if (!canvas || !spinBtn) return;

  const ctx  = canvas.getContext('2d');
  const cctx = confettiCanvas ? confettiCanvas.getContext('2d') : null;

  // ── State ───────────────────────────────────────────────────────────────────
  let entries      = [...DEFAULT_ENTRIES];
  let rotation     = 0;   // current angle in radians
  let isSpinning   = false;
  let soundEnabled = true;
  let durationIdx  = 1;   // 0=Quick, 1=Normal, 2=Long, 3=Epic
  let history      = [];
  let audioCtx     = null;
  let lastTickSegment = -1;

  // ── Audio (Web Audio API) ───────────────────────────────────────────────────
  function getAudioCtx() {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    return audioCtx;
  }

  function playTick() {
    if (!soundEnabled) return;
    try {
      const ac = getAudioCtx();
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'sine';
      osc.frequency.value = 800 + Math.random() * 400;
      gain.gain.value = 0.06;
      gain.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.06);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(ac.currentTime);
      osc.stop(ac.currentTime + 0.06);
    } catch (_) {}
  }

  function playWinSound() {
    if (!soundEnabled) return;
    try {
      const ac = getAudioCtx();
      const notes = [523.25, 659.25, 783.99, 1046.50];
      notes.forEach((freq, i) => {
        const osc = ac.createOscillator();
        const gain = ac.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.value = 0.12;
        gain.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.2 + i * 0.12 + 0.3);
        osc.connect(gain);
        gain.connect(ac.destination);
        osc.start(ac.currentTime + i * 0.12);
        osc.stop(ac.currentTime + i * 0.12 + 0.3);
      });
    } catch (_) {}
  }

  // ── Canvas sizing ───────────────────────────────────────────────────────────
  function sizeCanvas() {
    const size = 310;
    canvas.width  = size * 2; // retina
    canvas.height = size * 2;
    canvas.style.width  = '100%';
    canvas.style.height = '100%';
    ctx.scale(2, 2);
    
    if (confettiCanvas) {
      confettiCanvas.width  = size * 2;
      confettiCanvas.height = size * 2;
      confettiCanvas.style.width  = '100%';
      confettiCanvas.style.height = '100%';
    }
    drawWheel();
  }

  // ── Draw wheel ──────────────────────────────────────────────────────────────
  function drawWheel() {
    const w = canvas.width / 2;
    const h = canvas.height / 2;
    const cx = w / 2;
    const cy = h / 2;
    const r  = Math.min(cx, cy) - 4;

    ctx.clearRect(0, 0, w, h);

    if (entries.length === 0) {
      ctx.fillStyle = '#F4F6F8';
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#CFD5DD';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#7B8695';
      ctx.font = '600 13px ' + DISPLAY_FN;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(chrome.i18n.getMessage('spinwheel_canvas_empty') || 'Add entries to spin!', cx, cy);
      return;
    }

    const segAngle = (Math.PI * 2) / entries.length;

    // Draw segments
    entries.forEach((entry, i) => {
      const startAngle = rotation + i * segAngle;
      const endAngle   = startAngle + segAngle;

      // Segment fill
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, r, startAngle, endAngle);
      ctx.closePath();
      ctx.fillStyle = SEGMENT_COLORS[i % SEGMENT_COLORS.length];
      ctx.fill();

      // Segment divider
      ctx.strokeStyle = 'rgba(231,233,237,0.22)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Text
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(startAngle + segAngle / 2);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = INK_LIGHT;
      ctx.font = '600 13px ' + DISPLAY_FN;

      const maxTextWidth = r * 0.55;
      let text = entry;
      if (ctx.measureText(text).width > maxTextWidth) {
        while (ctx.measureText(text + '…').width > maxTextWidth && text.length > 1) {
          text = text.slice(0, -1);
        }
        text += '…';
      }

      ctx.fillText(text, r - 14, 0);
      ctx.restore();
    });

    // Center hub
    const centerR = r * 0.22;
    ctx.beginPath();
    ctx.arc(cx, cy, centerR + 3, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(231,233,237,0.18)';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, centerR, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = '#CFD5DD';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Pointer (top, pointing down)
    const pSize = 22;
    ctx.beginPath();
    ctx.moveTo(cx, cy - r + 8);
    ctx.lineTo(cx - pSize * 0.6, cy - r - pSize + 8);
    ctx.lineTo(cx + pSize * 0.6, cy - r - pSize + 8);
    ctx.closePath();
    ctx.fillStyle = '#1D232C';
    ctx.fill();
    ctx.strokeStyle = INK_LIGHT;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Pointer pivot dot
    ctx.beginPath();
    ctx.arc(cx, cy - r - pSize * 0.4 + 8, 3, 0, Math.PI * 2);
    ctx.fillStyle = '#0E7A62';
    ctx.fill();
  }

  // ── Determine winner ────────────────────────────────────────────────────────
  function getWinnerIndex() {
    if (entries.length === 0) return -1;
    const segAngle = (Math.PI * 2) / entries.length;
    // The pointer is at the top (angle = -π/2 or 3π/2)
    // Normalize rotation to find which segment is at the top
    const pointerAngle = (Math.PI * 2) - ((rotation + Math.PI / 2) % (Math.PI * 2));
    let normalized = ((pointerAngle % (Math.PI * 2)) + (Math.PI * 2)) % (Math.PI * 2);
    const idx = Math.floor(normalized / segAngle);
    return idx % entries.length;
  }

  // ── Current segment index for tick ──────────────────────────────────────────
  function getCurrentSegment() {
    if (entries.length === 0) return -1;
    const segAngle = (Math.PI * 2) / entries.length;
    const pointerAngle = (Math.PI * 2) - ((rotation + Math.PI / 2) % (Math.PI * 2));
    let normalized = ((pointerAngle % (Math.PI * 2)) + (Math.PI * 2)) % (Math.PI * 2);
    return Math.floor(normalized / segAngle) % entries.length;
  }

  // ── Spin animation ─────────────────────────────────────────────────────────
  function spin() {
    if (isSpinning || entries.length < 2) return;
    isSpinning = true;
    spinBtn.classList.add('spinning');
    lastTickSegment = -1;

    const duration = SPIN_DURATIONS[durationIdx].ms;
    const totalRotation = Math.PI * 2 * (5 + Math.random() * 5); // 5-10 full rotations
    const startRotation = rotation;
    const startTime = performance.now();

    function easeOutCubic(t) {
      return 1 - Math.pow(1 - t, 3);
    }

    function animate(now) {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / duration, 1);
      const eased = easeOutCubic(progress);

      rotation = startRotation + totalRotation * eased;
      drawWheel();

      // Tick sound on segment change
      const currentSeg = getCurrentSegment();
      if (currentSeg !== lastTickSegment) {
        lastTickSegment = currentSeg;
        playTick();
      }

      if (progress < 1) {
        requestAnimationFrame(animate);
      } else {
        isSpinning = false;
        spinBtn.classList.remove('spinning');
        const winIdx = getWinnerIndex();
        if (winIdx >= 0) {
          const winner = entries[winIdx];
          showWinner(winner);
          addToHistory(winner);
          playWinSound();
          if (cctx) fireConfetti();
        }
      }
    }

    requestAnimationFrame(animate);
  }

  // ── Winner overlay ──────────────────────────────────────────────────────────
  function showWinner(name) {
    if (!winnerOverlay || !winnerText) return;
    winnerText.textContent = name;
    winnerOverlay.classList.remove('hidden');
    winnerOverlay.classList.add('show');
  }

  function hideWinner() {
    if (!winnerOverlay) return;
    winnerOverlay.classList.remove('show');
    setTimeout(() => winnerOverlay.classList.add('hidden'), 300);
  }

  winnerDismiss && winnerDismiss.addEventListener('click', hideWinner);
  winnerOverlay && winnerOverlay.addEventListener('click', (e) => {
    if (e.target === winnerOverlay) hideWinner();
  });

  // ── Confetti ────────────────────────────────────────────────────────────────
  function fireConfetti() {
    if (!cctx || !confettiCanvas) return;
    const W = confettiCanvas.width;
    const H = confettiCanvas.height;
    const particles = [];
    const colors = SEGMENT_COLORS.slice(0, 8);

    for (let i = 0; i < 80; i++) {
      particles.push({
        x: W / 2 + (Math.random() - 0.5) * W * 0.3,
        y: H * 0.4,
        vx: (Math.random() - 0.5) * 12,
        vy: -Math.random() * 16 - 4,
        size: Math.random() * 6 + 3,
        color: colors[Math.floor(Math.random() * colors.length)],
        rotation: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 0.3,
        gravity: 0.25 + Math.random() * 0.15,
        life: 1
      });
    }

    let frame = 0;
    function animateConfetti() {
      cctx.clearRect(0, 0, W, H);
      let alive = false;

      particles.forEach(p => {
        if (p.life <= 0) return;
        alive = true;
        p.x += p.vx;
        p.y += p.vy;
        p.vy += p.gravity;
        p.rotation += p.rotSpeed;
        p.life -= 0.012;
        p.vx *= 0.99;

        cctx.save();
        cctx.translate(p.x, p.y);
        cctx.rotate(p.rotation);
        cctx.globalAlpha = Math.max(0, p.life);
        cctx.fillStyle = p.color;
        cctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
        cctx.restore();
      });

      frame++;
      if (alive && frame < 180) {
        requestAnimationFrame(animateConfetti);
      } else {
        cctx.clearRect(0, 0, W, H);
      }
    }

    requestAnimationFrame(animateConfetti);
  }

  // ── Entries management ──────────────────────────────────────────────────────
  function renderEntries() {
    if (!entriesList) return;
    entriesList.innerHTML = '';

    entries.forEach((entry, i) => {
      const li = document.createElement('li');
      li.className = 'wheel-entry-item';

      const dot = document.createElement('span');
      dot.className = 'wheel-entry-dot';
      dot.style.background = SEGMENT_COLORS[i % SEGMENT_COLORS.length];

      const label = document.createElement('span');
      label.className = 'wheel-entry-label';
      label.textContent = entry;

      const removeBtn = document.createElement('button');
      removeBtn.className = 'wheel-entry-remove';
      removeBtn.textContent = '×';
      removeBtn.title = chrome.i18n.getMessage('spinwheel_remove_entry_title') || 'Remove entry';
      removeBtn.addEventListener('click', () => {
        entries.splice(i, 1);
        renderEntries();
        drawWheel();
        saveState();
      });

      li.appendChild(dot);
      li.appendChild(label);
      li.appendChild(removeBtn);
      entriesList.appendChild(li);
    });
  }

  function addEntry() {
    if (!entriesInput) return;
    const text = entriesInput.value.trim();
    if (!text) return;
    if (entries.length >= 16) return; // limit
    entries.push(text);
    entriesInput.value = '';
    renderEntries();
    drawWheel();
    saveState();
  }

  addEntryBtn && addEntryBtn.addEventListener('click', addEntry);
  entriesInput && entriesInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addEntry();
  });

  resetEntriesBtn && resetEntriesBtn.addEventListener('click', () => {
    entries = [...DEFAULT_ENTRIES];
    renderEntries();
    drawWheel();
    saveState();
  });

  // ── History ─────────────────────────────────────────────────────────────────
  function renderHistory() {
    if (!historyList) return;
    historyList.innerHTML = '';
    if (history.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'wheel-history-empty';
      empty.textContent = chrome.i18n.getMessage('spinwheel_history_empty') || 'No spins yet';
      historyList.appendChild(empty);
      return;
    }
    history.slice().reverse().forEach((item, i) => {
      const li = document.createElement('li');
      li.className = 'wheel-history-item';
      const num = document.createElement('span');
      num.className = 'wheel-history-num';
      num.textContent = `#${history.length - i}`;
      const name = document.createElement('span');
      name.className = 'wheel-history-name';
      name.textContent = item;
      li.appendChild(num);
      li.appendChild(name);
      historyList.appendChild(li);
    });
  }

  function addToHistory(winner) {
    history.push(winner);
    if (history.length > 20) history.shift();
    renderHistory();
    saveState();
  }

  clearHistoryBtn && clearHistoryBtn.addEventListener('click', () => {
    history = [];
    renderHistory();
    saveState();
  });

  // ── Duration slider ─────────────────────────────────────────────────────────
  function updateDurationLabel() {
    if (durationLabel) {
      durationLabel.textContent = SPIN_DURATIONS[durationIdx].label;
    }
  }

  durationSlider && durationSlider.addEventListener('input', () => {
    durationIdx = parseInt(durationSlider.value, 10);
    updateDurationLabel();
    saveState();
  });

  // ── Sound toggle ────────────────────────────────────────────────────────────
  soundToggle && soundToggle.addEventListener('change', () => {
    soundEnabled = soundToggle.checked;
    saveState();
  });

  // ── Spin button ─────────────────────────────────────────────────────────────
  spinBtn.addEventListener('click', spin);

  // ── Persistence ─────────────────────────────────────────────────────────────
  function saveState() {
    chrome.storage.local.set({
      wheel_entries:   entries,
      wheel_sound:     soundEnabled,
      wheel_duration:  durationIdx,
      wheel_history:   history
    });
  }

  function loadState() {
    chrome.storage.local.get({
      wheel_entries:   null,
      wheel_sound:     true,
      wheel_duration:  1,
      wheel_history:   []
    }, (s) => {
      if (s.wheel_entries && Array.isArray(s.wheel_entries)) {
        entries = s.wheel_entries;
      }
      soundEnabled = !!s.wheel_sound;
      durationIdx = typeof s.wheel_duration === 'number' ? s.wheel_duration : 1;
      history = Array.isArray(s.wheel_history) ? s.wheel_history : [];

      if (soundToggle) soundToggle.checked = soundEnabled;
      if (durationSlider) durationSlider.value = durationIdx;
      updateDurationLabel();
      renderEntries();
      renderHistory();
      sizeCanvas();
    });
  }

  // ── Init ────────────────────────────────────────────────────────────────────
  loadState();

  // Resize handler
  window.addEventListener('resize', () => {
    if (!isSpinning) sizeCanvas();
  });
}
