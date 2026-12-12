// ── Startup guard — prevent redundant DOM mutations that cause flickering ────
let _initComplete = false;           // true after initState() finishes its async callback

// ── Safe message helper (module-scoped so all init functions can use it) ──────
function sendMessageSafe(tabId, message, onDone) {
  try {
    chrome.tabs.sendMessage(tabId, message, (response) => {
      const err = chrome.runtime.lastError;
      onDone && onDone(err ? null : response, err || null);
    });
  } catch (e) { onDone && onDone(null, e); }
}

document.addEventListener('DOMContentLoaded', () => {

  // ── i18n runtime — apply translations from _locales ────────────────────────
  (function applyI18n() {
    document.querySelectorAll('[data-i18n]').forEach(el => {
      const msg = chrome.i18n.getMessage(el.getAttribute('data-i18n'));
      if (msg) el.textContent = msg;
    });
    document.querySelectorAll('[data-i18n-html]').forEach(el => {
      const msg = chrome.i18n.getMessage(el.getAttribute('data-i18n-html'));
      if (msg) el.innerHTML = msg;
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
      const msg = chrome.i18n.getMessage(el.getAttribute('data-i18n-placeholder'));
      if (msg) el.placeholder = msg;
    });
    const uiLang = chrome.i18n.getUILanguage();
    if (uiLang) document.documentElement.lang = uiLang;
  })();

  // ── Element refs ────────────────────────────────────────────────────────────
  const toggles = {
    youtube:   document.getElementById('toggle-youtube'),
    instagram: document.getElementById('toggle-instagram'),
    tiktok:    document.getElementById('toggle-tiktok'),
    facebook:  document.getElementById('toggle-facebook')
  };

  const statusPills = {
    youtube:   document.getElementById('status-youtube'),
    instagram: document.getElementById('status-instagram'),
    tiktok:    document.getElementById('status-tiktok'),
    facebook:  document.getElementById('status-facebook')
  };

  const refreshNotes = {
    youtube:   document.getElementById('refresh-youtube'),
    instagram: document.getElementById('refresh-instagram'),
    tiktok:    document.getElementById('refresh-tiktok'),
    facebook:  document.getElementById('refresh-facebook')
  };

  const pipToggles = {
    youtube:   document.getElementById('toggle-pip-youtube'),
    instagram: document.getElementById('toggle-pip-instagram'),
    tiktok:    document.getElementById('toggle-pip-tiktok'),
    facebook:  document.getElementById('toggle-pip-facebook')
  };

  const pipStatusPills = {
    youtube:   document.getElementById('pip-status-youtube'),
    instagram: document.getElementById('pip-status-instagram'),
    tiktok:    document.getElementById('pip-status-tiktok'),
    facebook:  document.getElementById('pip-status-facebook')
  };

  const pipRefreshNotes = {
    youtube:   document.getElementById('pip-refresh-youtube'),
    instagram: document.getElementById('pip-refresh-instagram'),
    tiktok:    document.getElementById('pip-refresh-tiktok'),
    facebook:  document.getElementById('pip-refresh-facebook')
  };

  const pipNotice = document.getElementById('pip-notice');
  let pipNoticeTimer = null;

  // ── Navigation ──────────────────────────────────────────────────────────────
  document.querySelectorAll('.nav-item').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const page = btn.getAttribute('data-page');
      document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
      document.getElementById(`page-${page}`).classList.add('active');
    });
  });

  // ── URL detection helpers ────────────────────────────────────────────────────
  function parseUrl(raw) { try { return new URL(raw); } catch { return null; } }
  function isYouTubeShortsUrl(url)   { const u = parseUrl(url); if (!u) return false; return u.hostname.includes('youtube.com') && u.pathname.toLowerCase().startsWith('/shorts'); }
  function isInstagramReelsUrl(url)  { const u = parseUrl(url); if (!u) return false; const p = u.pathname.toLowerCase(); return u.hostname.includes('instagram.com') && (p.startsWith('/reels/') || p.startsWith('/reel/')); }
  function isTikTokVideoUrl(url)     { const u = parseUrl(url); if (!u) return false; const p = u.pathname.toLowerCase(); return u.hostname.includes('tiktok.com') && (p === '/' || p.includes('/video/') || p.startsWith('/t/')); }
  function isFacebookReelsUrl(url)   { const u = parseUrl(url); if (!u) return false; const p = u.pathname.toLowerCase(); return u.hostname.includes('facebook.com') && (p.startsWith('/reels/') || p.startsWith('/reel/')); }
  function detectPlatform(url) {
    if (isYouTubeShortsUrl(url))  return 'youtube';
    if (isInstagramReelsUrl(url)) return 'instagram';
    if (isTikTokVideoUrl(url))    return 'tiktok';
    if (isFacebookReelsUrl(url))  return 'facebook';
    return null;
  }
  function isSupportedUrlForPlatform(url, p) {
    if (p === 'youtube')   return isYouTubeShortsUrl(url);
    if (p === 'instagram') return isInstagramReelsUrl(url);
    if (p === 'tiktok')    return isTikTokVideoUrl(url);
    if (p === 'facebook')  return isFacebookReelsUrl(url);
    return false;
  }

  // ── Pill helpers ─────────────────────────────────────────────────────────────
  function updatePill(platform, enabled) {
    const pill = statusPills[platform];
    if (!pill) return;
    pill.textContent = enabled ? chrome.i18n.getMessage('status_autoscroll_enabled') : chrome.i18n.getMessage('status_autoscroll_disabled');
    pill.classList.toggle('on', !!enabled);
  }
  function updatePipPill(platform, enabled) {
    const pill = pipStatusPills[platform];
    if (!pill) return;
    pill.textContent = enabled ? chrome.i18n.getMessage('status_pip_enabled') : chrome.i18n.getMessage('status_pip_disabled');
    pill.classList.toggle('on', !!enabled);
  }

  // ── refreshSupportUI ─────────────────────────────────────────────────────────
  function refreshSupportUI() {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs[0] || {};
      const url = tab.url || '';
      const activePlatform = detectPlatform(url);
      Object.keys(toggles).forEach((platform) => {
        const pill      = statusPills[platform];
        const enabled   = !!toggles[platform].checked;
        const supported = isSupportedUrlForPlatform(url, platform);
        pill.classList.remove('on', 'supported', 'unsupported');
        if (supported) {
          pill.textContent = chrome.i18n.getMessage('status_supported_autoscroll', [enabled ? chrome.i18n.getMessage('status_autoscroll_enabled') : chrome.i18n.getMessage('status_autoscroll_disabled')]);
          pill.classList.add('supported');
          const noteEl = refreshNotes[platform];
          if (noteEl) { if (enabled) { noteEl.textContent = refreshText(platform); noteEl.classList.remove('hidden'); } else { noteEl.textContent = ''; noteEl.classList.add('hidden'); } }
          if (enabled && activePlatform === platform && tab.id) {
            sendMessageSafe(tab.id, { action: 'setEnabled', platform, enabled }, () => {});
          }
        } else {
          pill.textContent = chrome.i18n.getMessage('status_not_supported');
          pill.classList.add('unsupported');
          const noteEl = refreshNotes[platform];
          if (noteEl) { noteEl.textContent = ''; noteEl.classList.add('hidden'); }
        }
      });
    });
  }

  function refreshPiPSupportUI() {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs[0] || {};
      const url = tab.url || '';
      const activePlatform = detectPlatform(url);
      Object.keys(pipToggles).forEach((platform) => {
        const pill      = pipStatusPills[platform];
        const enabled   = !!pipToggles[platform]?.checked;
        const supported = isSupportedUrlForPlatform(url, platform);
        if (!pill) return;
        pill.classList.remove('on', 'supported', 'unsupported');
        const noteEl = pipRefreshNotes[platform];
        if (supported) {
          pill.textContent = chrome.i18n.getMessage('status_supported_pip', [enabled ? chrome.i18n.getMessage('status_pip_enabled') : chrome.i18n.getMessage('status_pip_disabled')]);
          pill.classList.add('supported');
          if (noteEl) { if (enabled) { noteEl.textContent = chrome.i18n.getMessage('pip_ready_text'); noteEl.classList.remove('hidden'); } else { noteEl.textContent = ''; noteEl.classList.add('hidden'); } }
          if (enabled && activePlatform === platform && tab.id) {
            sendMessageSafe(tab.id, { action: 'setPiPEnabled', platform, enabled }, () => {});
          }
        } else {
          pill.textContent = chrome.i18n.getMessage('status_not_supported');
          pill.classList.add('unsupported');
          if (noteEl) { noteEl.textContent = pipSupportText(platform); noteEl.classList.remove('hidden'); }
        }
      });
    });
  }

  function refreshText(platform) {
    if (platform === 'youtube')   return chrome.i18n.getMessage('refresh_youtube');
    if (platform === 'instagram') return chrome.i18n.getMessage('refresh_instagram');
    if (platform === 'tiktok')    return chrome.i18n.getMessage('refresh_tiktok');
    return chrome.i18n.getMessage('refresh_default');
  }
  function pipPlatformLabel(platform) {
    if (platform === 'youtube')   return chrome.i18n.getMessage('pip_label_youtube');
    if (platform === 'instagram') return chrome.i18n.getMessage('pip_label_instagram');
    if (platform === 'tiktok')    return chrome.i18n.getMessage('pip_label_tiktok');
    if (platform === 'facebook')  return chrome.i18n.getMessage('pip_label_facebook');
    return chrome.i18n.getMessage('pip_label_default');
  }
  function pipSupportText(platform) {
    if (platform === 'youtube')   return chrome.i18n.getMessage('pip_support_youtube');
    if (platform === 'instagram') return chrome.i18n.getMessage('pip_support_instagram');
    if (platform === 'facebook')  return chrome.i18n.getMessage('pip_support_facebook');
    return chrome.i18n.getMessage('pip_support_default');
  }

  function showPipNotice(platform) {
    if (!pipNotice) return;
    pipNotice.querySelector('.pip-notice-title').textContent = chrome.i18n.getMessage('pip_notice_enable_first');
    pipNotice.querySelector('.pip-notice-desc').textContent  = chrome.i18n.getMessage('pip_notice_desc_platform', [pipPlatformLabel(platform)]);
    pipNotice.classList.remove('hidden');
    if (pipNoticeTimer) clearTimeout(pipNoticeTimer);
    pipNoticeTimer = setTimeout(() => pipNotice.classList.add('hidden'), 2600);
  }

  function showPipMaintenanceNotice() {
    if (!pipNotice) return;
    pipNotice.querySelector('.pip-notice-title').textContent = chrome.i18n.getMessage('pip_maintenance_title');
    pipNotice.querySelector('.pip-notice-desc').textContent  = chrome.i18n.getMessage('pip_maintenance_desc');
    pipNotice.classList.remove('hidden');
    if (pipNoticeTimer) clearTimeout(pipNoticeTimer);
    pipNoticeTimer = setTimeout(() => pipNotice.classList.add('hidden'), 2800);
  }

  // ── initState ────────────────────────────────────────────────────────────────
  function initState() {
    // Preferences live on sync
    chrome.storage.sync.get(
      {
        enabled_youtube: false, enabled_instagram: false, enabled_tiktok: false, enabled_facebook: false,
        pip_youtube: false,     pip_instagram: false,     pip_tiktok: false,     pip_facebook: false
      },
      (syncData) => {
        toggles.youtube.checked   = !!syncData.enabled_youtube;
        toggles.instagram.checked = !!syncData.enabled_instagram;
        toggles.tiktok.checked    = !!syncData.enabled_tiktok;
        toggles.facebook.checked  = !!syncData.enabled_facebook;

        updatePill('youtube',   toggles.youtube.checked);
        updatePill('instagram', toggles.instagram.checked);
        updatePill('tiktok',    toggles.tiktok.checked);
        updatePill('facebook',  toggles.facebook.checked);

        pipToggles.youtube.checked   = !!syncData.pip_youtube   && toggles.youtube.checked;
        pipToggles.instagram.checked = !!syncData.pip_instagram && toggles.instagram.checked;
        pipToggles.tiktok.checked    = !!syncData.pip_tiktok    && toggles.tiktok.checked;
        pipToggles.facebook.checked  = !!syncData.pip_facebook  && toggles.facebook.checked;

        updatePipPill('youtube',   pipToggles.youtube.checked);
        updatePipPill('instagram', pipToggles.instagram.checked);
        updatePipPill('tiktok',    pipToggles.tiktok.checked);
        updatePipPill('facebook',  pipToggles.facebook.checked);

        _initComplete = true;
        refreshSupportUI();
        refreshPiPSupportUI();
      }
    );

    // ── Platform toggles ──
    Object.entries(toggles).forEach(([platform, checkbox]) => {
      checkbox.addEventListener('change', async () => {
        const key     = `enabled_${platform}`;
        const enabled = checkbox.checked;
        updatePill(platform, enabled);
        await chrome.storage.sync.set({ [key]: enabled });

        if (!enabled && pipToggles[platform]?.checked) {
          pipToggles[platform].checked = false;
          updatePipPill(platform, false);
          await chrome.storage.sync.set({ [`pip_${platform}`]: false });
        }

        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
          const tab = tabs[0];
          if (!tab || !tab.url) return;
          const activePlatform = detectPlatform(tab.url);
          if (activePlatform === platform) {
            // Auto-refresh the supported page when toggle is turned ON
            // so the content script re-initializes with the new state.
            // Small delay ensures storage write completes before reload.
            if (enabled) {
              setTimeout(() => chrome.tabs.reload(tab.id), 300);
            } else {
              sendMessageSafe(tab.id, { action: 'setEnabled', platform, enabled }, () => {});
              sendMessageSafe(tab.id, { action: 'setPiPEnabled', platform, enabled: false }, () => {});
            }
          }
          refreshSupportUI();
          refreshPiPSupportUI();
        });
      });
    });

    // ── PiP toggles ──
    Object.entries(pipToggles).forEach(([platform, checkbox]) => {
      checkbox.addEventListener('change', async () => {
        const enabled = checkbox.checked;

        // Block Instagram (maintenance)
        if (enabled && platform === 'instagram') {
          checkbox.checked = false;
          updatePipPill(platform, false);
          showPipMaintenanceNotice();
          return;
        }
        // Require base toggle
        if (enabled && !toggles[platform]?.checked) {
          checkbox.checked = false;
          updatePipPill(platform, false);
          showPipNotice(platform);
          return;
        }

        await chrome.storage.sync.set({ [`pip_${platform}`]: enabled });
        updatePipPill(platform, enabled);

        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
          const tab = tabs[0];
          if (!tab || !tab.url) return;
          if (detectPlatform(tab.url) === platform) {
            // Auto-refresh the supported page when PiP is turned ON
            // so the content script re-initializes with PiP state.
            if (enabled) {
              setTimeout(() => chrome.tabs.reload(tab.id), 300);
            } else {
              sendMessageSafe(tab.id, { action: 'setPiPEnabled', platform, enabled }, () => {});
            }
          }
          refreshPiPSupportUI();
        });
      });
    });
  }

  // ── Storage change listener (handles both sync and local areas) ────────────
  chrome.storage.onChanged.addListener((changes, area) => {
    let touched = false;

    // Sync area — platform toggles and pip toggles
    if (area === 'sync') {
      const pfMap = { enabled_youtube: 'youtube', enabled_instagram: 'instagram', enabled_tiktok: 'tiktok', enabled_facebook: 'facebook' };
      const pipMap = { pip_youtube: 'youtube', pip_instagram: 'instagram', pip_tiktok: 'tiktok', pip_facebook: 'facebook' };

      for (const [key, { newValue }] of Object.entries(changes)) {
        if (pfMap[key]) {
          const pf = pfMap[key];
          toggles[pf].checked = !!newValue; updatePill(pf, toggles[pf].checked);
          if (!toggles[pf].checked) { pipToggles[pf].checked = false; updatePipPill(pf, false); }
          touched = true;
        }
        if (pipMap[key]) {
          const pf = pipMap[key];
          pipToggles[pf].checked = !!newValue && toggles[pf].checked;
          updatePipPill(pf, pipToggles[pf].checked);
          touched = true;
        }
      }
    }

    if (touched) { refreshSupportUI(); refreshPiPSupportUI(); }
  });

  // ── Bootstrap ────────────────────────────────────────────────────────────────
  initState();
  initStats();
  initPlaybackSpeed();
  initBreakSettings();
  initShortcutSettings();
  if (typeof initSpinWheel === 'function') initSpinWheel();
}); // end DOMContentLoaded

// ═══════════════════════════════════════════════════════════════════════════════
// STATS
// ═══════════════════════════════════════════════════════════════════════════════
function initStats() {
  const ids = {
    total: document.getElementById('stats-total'),
    yt:    document.getElementById('stats-youtube'),
    ig:    document.getElementById('stats-instagram'),
    tt:    document.getElementById('stats-tiktok'),
    fb:    document.getElementById('stats-facebook')
  };

  function renderTotals(s) {
    if (ids.total) ids.total.textContent = (s.stats_total || 0);
    if (ids.yt)    ids.yt.textContent    = (s.stats_youtube || 0);
    if (ids.ig)    ids.ig.textContent    = (s.stats_instagram || 0);
    if (ids.tt)    ids.tt.textContent    = (s.stats_tiktok || 0);
    if (ids.fb)    ids.fb.textContent    = (s.stats_facebook || 0);
  }

  function load() {
    chrome.storage.local.get({
      stats_total: 0, stats_youtube: 0, stats_instagram: 0,
      stats_tiktok: 0, stats_facebook: 0, stats_daily: {}
    }, (s) => renderTotals(s));
  }

  // ── Reset stats ──
  const resetBtn  = document.getElementById('btn-reset-stats');
  const overlay   = document.getElementById('confirm-reset-overlay');
  const confirmBtn= document.getElementById('confirm-reset');
  const cancelBtn = document.getElementById('cancel-reset');

  resetBtn && resetBtn.addEventListener('click', () => {
    if (!overlay) return;
    overlay.classList.remove('fr-hidden');
    confirmBtn && confirmBtn.focus();
  });

  confirmBtn && confirmBtn.addEventListener('click', () => {
    // Stats go to local; break/speed preferences stay on sync
    chrome.storage.local.set({
      stats_total: 0, stats_youtube: 0, stats_instagram: 0,
      stats_tiktok: 0, stats_facebook: 0, stats_daily: {}
    }, () => {
      chrome.storage.sync.set({
        break_enabled: false, break_interval_min: 20, playback_speed: 1
      }, () => {
        overlay.classList.add('fr-hidden');
        load();
        const breakCheck = document.getElementById('toggle-break-enabled');
        const breakInt   = document.getElementById('break-interval');
        const speedSel   = document.getElementById('speed-select');
        if (breakCheck) breakCheck.checked = false;
        if (breakInt)   breakInt.value = '20';
        if (speedSel)   speedSel.value = '1';
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
          const tab = tabs[0]; if (!tab) return;
          sendMessageSafe(tab.id, { action: 'refreshBreakTimer' }, () => {});
          sendMessageSafe(tab.id, { action: 'setPlaybackSpeed', speed: 1 }, () => {});
        });
      });
    });
  });
  cancelBtn && cancelBtn.addEventListener('click', () => overlay.classList.add('fr-hidden'));
  overlay && overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.classList.add('fr-hidden'); });
  overlay && overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') overlay.classList.add('fr-hidden'); });

  // ── Export CSV ──
  const exportBtn = document.getElementById('btn-export');
  exportBtn && exportBtn.addEventListener('click', () => {
    chrome.storage.local.get({ stats_daily: {} }, (s) => {
      const daily = s.stats_daily || {};
      const header = 'date,youtube,instagram,tiktok,facebook,total\n';
      const lines  = Object.keys(daily).sort().map(d => {
        const r = daily[d] || {};
        return [d, r.youtube||0, r.instagram||0, r.tiktok||0, r.facebook||0, r.total||0].join(',');
      });
      const blob = new Blob([header + lines.join('\n')], { type: 'text/csv' });
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement('a');
      a.href = url; a.download = 'auto-scroll-stats.csv'; a.click();
      URL.revokeObjectURL(url);
    });
  });

  // ── Import Data ──
  const importBtn  = document.getElementById('btn-import');
  const fileInput  = document.getElementById('import-file');
  importBtn && importBtn.addEventListener('click', () => {
    fileInput && fileInput.click();
  });
  fileInput && fileInput.addEventListener('change', () => {
    const f = fileInput.files && fileInput.files[0]; if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        // Separate stats keys (→ local) from preference keys (→ sync)
        const STATS_KEYS = ['stats_total', 'stats_youtube', 'stats_instagram', 'stats_tiktok', 'stats_facebook', 'stats_daily'];
        const localData = {};
        const syncData = {};
        for (const [k, v] of Object.entries(data)) {
          if (STATS_KEYS.includes(k)) localData[k] = v;
          else syncData[k] = v;
        }
        if (Object.keys(localData).length) chrome.storage.local.set(localData);
        if (Object.keys(syncData).length) chrome.storage.sync.set(syncData);
        load();
      } catch {}
    };
    reader.readAsText(f);
  });

  load();
}

// ═══════════════════════════════════════════════════════════════════════════════
// PLAYBACK SPEED
// ═══════════════════════════════════════════════════════════════════════════════
function initPlaybackSpeed() {
  const sel = document.getElementById('speed-select');
  if (!sel) return;

  chrome.storage.sync.get({ playback_speed: 1 }, (s) => {
    sel.value = String(s.playback_speed || 1);
  });

  sel.addEventListener('change', () => {
    const speed = parseFloat(sel.value) || 1;
    chrome.storage.sync.set({ playback_speed: speed });
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs[0]; if (!tab) return;
      sendMessageSafe(tab.id, { action: 'setPlaybackSpeed', speed }, () => {});
    });
  });
}

// ═══════════════════════════════════════════════════════════════════════════════
// BREAK SETTINGS — free for all users
// ═══════════════════════════════════════════════════════════════════════════════
function initBreakSettings() {
  const enabledEl  = document.getElementById('toggle-break-enabled');
  const intervalEl = document.getElementById('break-interval');
  if (!enabledEl || !intervalEl) return;

  // Track last-known values to avoid redundant storage writes during init
  let _lastBreakEnabled  = null;
  let _lastBreakInterval = null;

  chrome.storage.sync.get({ break_enabled: false, break_interval_min: 20 }, (s) => {
    _lastBreakEnabled  = !!s.break_enabled;
    _lastBreakInterval = s.break_interval_min || 20;
    enabledEl.checked = _lastBreakEnabled;
    intervalEl.value  = String(_lastBreakInterval);
  });

  enabledEl.addEventListener('change', () => {
    const newVal = enabledEl.checked;
    // Skip write if value hasn't actually changed (prevents cascading storage events)
    if (newVal === _lastBreakEnabled) return;
    _lastBreakEnabled = newVal;
    chrome.storage.sync.set({ break_enabled: newVal }, () => {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const tab = tabs[0]; if (!tab) return;
        sendMessageSafe(tab.id, { action: 'refreshBreakTimer' }, () => {});
      });
    });
  });

  intervalEl.addEventListener('change', () => {
    let v = parseInt(intervalEl.value, 10);
    if (!Number.isFinite(v)) v = 20;
    v = Math.max(5, Math.min(120, v));
    intervalEl.value = String(v);
    // Skip write if value hasn't actually changed (prevents cascading storage events)
    if (v === _lastBreakInterval) return;
    _lastBreakInterval = v;
    chrome.storage.sync.set({ break_interval_min: v }, () => {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const tab = tabs[0]; if (!tab) return;
        sendMessageSafe(tab.id, { action: 'refreshBreakTimer' }, () => {});
      });
    });
  });
}

// ═══════════════════════════════════════════════════════════════════════════════
// SHORTCUT KEYS — free feature, configurable key bindings
// ═══════════════════════════════════════════════════════════════════════════════
function initShortcutSettings() {
  const DEFAULT_SHORTCUTS = {
    playPause: { key: ' ',          shiftKey: false, ctrlKey: false, altKey: false },
    prevVideo: { key: 'ArrowLeft',  shiftKey: true,  ctrlKey: false, altKey: false },
    nextVideo: { key: 'ArrowRight', shiftKey: true,  ctrlKey: false, altKey: false }
  };

  const toggleEl   = document.getElementById('toggle-shortcuts-enabled');
  const resetAllBtn = document.getElementById('btn-reset-all-shortcuts');
  const recorders  = {
    playPause: document.getElementById('rec-playPause'),
    prevVideo: document.getElementById('rec-prevVideo'),
    nextVideo: document.getElementById('rec-nextVideo')
  };

  let currentBindings = JSON.parse(JSON.stringify(DEFAULT_SHORTCUTS));
  let activeRecorder  = null; // action name currently recording, or null

  // ── Pretty key label ─────────────────────────────────────────────────────
  function keyLabel(key) {
    const map = {
      ' ': 'Space', 'ArrowLeft': '\u2190', 'ArrowRight': '\u2192',
      'ArrowUp': '\u2191', 'ArrowDown': '\u2193', 'Escape': 'Esc',
      'Backspace': '\u232b', 'Delete': 'Del', 'Enter': '\u23ce',
      'Tab': 'Tab', 'CapsLock': 'Caps'
    };
    return map[key] || (key.length === 1 ? key.toUpperCase() : key);
  }

  // ── Render binding into a recorder button ────────────────────────────────
  function renderRecorder(action) {
    const btn = recorders[action];
    if (!btn) return;
    const b = currentBindings[action];
    const parts = [];
    if (b.ctrlKey)  parts.push('<span class="key-tag">Ctrl</span>');
    if (b.altKey)   parts.push('<span class="key-tag">Alt</span>');
    if (b.shiftKey) parts.push('<span class="key-tag">Shift</span>');
    parts.push(`<span class="key-tag">${keyLabel(b.key)}</span>`);
    btn.innerHTML = parts.join('<span class="key-plus">+</span>');
  }

  function renderAll() {
    for (const action of Object.keys(recorders)) renderRecorder(action);
  }

  // ── Save to storage + push to content script ────────────────────────────
  function saveBindings() {
    const data = {
      shortcuts_enabled:  toggleEl ? toggleEl.checked : true,
      shortcut_bindings:  currentBindings
    };
    chrome.storage.sync.set(data);
    // Push to active tab
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs[0];
      if (!tab) return;
      sendMessageSafe(tab.id, { action: 'setShortcuts', enabled: data.shortcuts_enabled, bindings: data.shortcut_bindings }, () => {});
    });
  }

  // ── Stop recording mode ─────────────────────────────────────────────────
  function stopRecording() {
    if (activeRecorder && recorders[activeRecorder]) {
      recorders[activeRecorder].classList.remove('recording');
    }
    activeRecorder = null;
    document.removeEventListener('keydown', onRecordKey, true);
  }

  // ── Key capture handler ─────────────────────────────────────────────────
  function onRecordKey(e) {
    e.preventDefault();
    e.stopPropagation();

    // Ignore modifier-only presses
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;

    // Escape cancels recording
    if (e.key === 'Escape') { stopRecording(); return; }

    if (!activeRecorder) return;

    currentBindings[activeRecorder] = {
      key:      e.key,
      shiftKey: e.shiftKey,
      ctrlKey:  e.ctrlKey,
      altKey:   e.altKey
    };

    renderRecorder(activeRecorder);
    saveBindings();
    stopRecording();
  }

  // ── Recorder click handlers ─────────────────────────────────────────────
  Object.entries(recorders).forEach(([action, btn]) => {
    if (!btn) return;
    btn.addEventListener('click', () => {
      // If already recording this one, cancel
      if (activeRecorder === action) { stopRecording(); return; }
      // Stop any other recording
      stopRecording();
      activeRecorder = action;
      btn.classList.add('recording');
      btn.innerHTML = `<span class="key-tag" style="color:var(--accent);font-style:italic;">${chrome.i18n.getMessage('shortcut_press_key')}</span>`;
      document.addEventListener('keydown', onRecordKey, true);
    });
  });

  // ── Per-shortcut reset buttons ──────────────────────────────────────────
  document.querySelectorAll('.shortcut-reset-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const action = btn.getAttribute('data-action');
      if (!action || !DEFAULT_SHORTCUTS[action]) return;
      currentBindings[action] = JSON.parse(JSON.stringify(DEFAULT_SHORTCUTS[action]));
      renderRecorder(action);
      saveBindings();
    });
  });

  // ── Reset all button ───────────────────────────────────────────────────
  resetAllBtn && resetAllBtn.addEventListener('click', () => {
    currentBindings = JSON.parse(JSON.stringify(DEFAULT_SHORTCUTS));
    renderAll();
    saveBindings();
  });

  // ── Enable toggle ──────────────────────────────────────────────────────
  toggleEl && toggleEl.addEventListener('change', () => {
    saveBindings();
  });

  // ── Open Chrome's extension keyboard shortcuts page ────────────────────
  const chromeShortcutsBtn = document.getElementById('btn-open-chrome-shortcuts');
  chromeShortcutsBtn && chromeShortcutsBtn.addEventListener('click', () => {
    chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
  });

  // ── Load initial state from storage ────────────────────────────────────
  chrome.storage.sync.get({ shortcuts_enabled: true, shortcut_bindings: null }, (s) => {
    if (toggleEl) toggleEl.checked = s.shortcuts_enabled !== false;
    if (s.shortcut_bindings) {
      // Merge stored bindings (in case new actions are added in future versions)
      for (const action of Object.keys(DEFAULT_SHORTCUTS)) {
        if (s.shortcut_bindings[action]) currentBindings[action] = s.shortcut_bindings[action];
      }
    }
    renderAll();
  });

  // ── Listen for external storage changes (e.g. other popup instance) ────
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    if (changes.shortcuts_enabled && toggleEl) {
      toggleEl.checked = changes.shortcuts_enabled.newValue !== false;
    }
    if (changes.shortcut_bindings && changes.shortcut_bindings.newValue) {
      const nb = changes.shortcut_bindings.newValue;
      for (const action of Object.keys(DEFAULT_SHORTCUTS)) {
        if (nb[action]) currentBindings[action] = nb[action];
      }
      renderAll();
    }
  });

  // ── Render Chrome Extension Commands (PiP shortcuts) dynamically ─────────
  if (chrome.commands) {
    chrome.commands.getAll((cmds) => {
      const map = {
        'shortcut-play-pause': 'pip-keys-play-pause',
        'shortcut-prev-video': 'pip-keys-prev-video',
        'shortcut-next-video': 'pip-keys-next-video'
      };
      
      cmds.forEach(cmd => {
        const containerId = map[cmd.name];
        if (!containerId) return;
        const container = document.getElementById(containerId);
        if (!container) return;

        if (cmd.shortcut) {
          // If shortcut is set, turn "Alt+Shift+P" into beautiful tag spans
          const parts = cmd.shortcut.split('+');
          container.innerHTML = parts.map((p, i) => {
            let html = `<span class="key-tag">${p}</span>`;
            if (i < parts.length - 1) html += `<span class="key-plus">+</span>`;
            return html;
          }).join('');
        } else {
          // If "Not set" in Chrome, show the inline customize button
          container.innerHTML = `<button class="pip-inline-customize-btn">${chrome.i18n.getMessage('shortcut_customize_btn')}</button>`;
        }
      });
    });

    // Delegate click for dynamically created Customize buttons
    document.addEventListener('click', (e) => {
      if (e.target.closest('.pip-inline-customize-btn')) {
        chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
      }
    });
  }
}
