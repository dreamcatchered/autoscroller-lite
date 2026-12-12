(function () {
  class ReelsAutoScroller {
    constructor() {
      this.platform = this.detectPlatform();
      this.enabledState = { instagram: false, tiktok: false, youtube: false, facebook: false };
      this.pipEnabledState = { instagram: false, tiktok: false, youtube: false, facebook: false };
      this.videoOverlays = new Map();
      this.pipStyleInjected = false;
      this.pendingPiPTransfer = false;
      this.tiktokPiPSyncIntervalId = null;
      this.tiktokPiPRequestInFlight = false;
      this.tiktokMediaSessionReady = false;
      this.tiktokPiPBlockedUntil = 0;
      this.ignoreLeavePiPUntil = 0;
      this.tiktokPiPReattachTimer = null;
      this.youtubeShortsPiPSyncIntervalId = null;
      this.youtubeShortsPiPRequestInFlight = false;
      this.youtubeShortsMediaSessionReady = false;
      this.youtubeShortsPiPBlockedUntil = 0;
      this.instagramPiPBlockedUntil = 0;
      this.facebookPiPBlockedUntil = 0;
      this.facebookPiPSyncIntervalId = null;
      this.facebookPiPRequestInFlight = false;
      this.facebookMediaSessionReady = false;
      this.currentVideo = null;
      this.scrollCooldownMs = 1200;
      this.scanThrottleMs = 1000;
      this.mutationDebounceMs = 700;
      this.lastScrollAt = 0;
      this.lastScanAt = 0;
      this.lastTimeUpdateCheck = 0;
      this.lastFocusLossAt = 0;
      this.wasPlayingBeforeBlur = false;
      this.cachedScrollableContainers = [];
      this.lastPathname = '';
      this.isScrolling = false;
      this.scrollTimeout = null;
      this.mutationTimer = null;
      this.instagramPollTimer = null;
      this.facebookPollTimer = null;
      this.playbackRate = 1.0;
      this.breakEnabled = false;
      this.breakIntervalMin = 20;
      this.breakTimer = null;
      this.breakActive = false;
      this.observer = null;
      // Shortcut keys state
      this.shortcutsEnabled = true;
      this.shortcutBindings = {
        playPause: { key: ' ', shiftKey: false, ctrlKey: false, altKey: false },
        prevVideo: { key: 'ArrowLeft', shiftKey: true, ctrlKey: false, altKey: false },
        nextVideo: { key: 'ArrowRight', shiftKey: true, ctrlKey: false, altKey: false }
      };
      this.boundHandlers = {
        onEnded: this.onEnded.bind(this),
        onTimeUpdate: this.onTimeUpdate.bind(this),
        onRateChange: this.onRateChange.bind(this),
        onPause: this.onPause.bind(this),
        onLeavePiP: this.onLeavePiP.bind(this)
      };
      this.init();
    }

    detectPlatform() {
      const host = location.hostname;
      if (host.includes('instagram.com')) return 'instagram';
      if (host.includes('tiktok.com')) return 'tiktok';
      if (host.includes('youtube.com')) return 'youtube';
      if (host.includes('facebook.com')) return 'facebook';
      return null;
    }

    isInstagramReelsPath(pathname) {
      const p = (pathname || '').toLowerCase();
      return p.startsWith('/reels/') || p.startsWith('/reel/');
    }

    isFacebookReelsPath(pathname) {
      const p = (pathname || '').toLowerCase();
      return p.startsWith('/reels/') || p.startsWith('/reel/');
    }

    isTikTokVideoPath(pathname) {
      const p = (pathname || '').toLowerCase();
      return p === '/' || p.includes('/video/') || p.startsWith('/t/');
    }

    applyVisibilityOverrides() {
      try {
        Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true });
        Object.defineProperty(document, 'hidden', { get: () => false, configurable: true });
        Object.defineProperty(document, 'hasFocus', { value: () => true, configurable: true });
        const markFocusLoss = () => {
          this.lastFocusLossAt = Date.now();
          this.wasPlayingBeforeBlur = !!(this.currentVideo && !this.currentVideo.paused);
        };
        document.addEventListener('visibilitychange', (e) => { markFocusLoss(); e.stopImmediatePropagation(); }, true);
        window.addEventListener('blur', (e) => { markFocusLoss(); e.stopImmediatePropagation(); }, true);
        setInterval(() => { window.dispatchEvent(new Event('mousemove')); }, 10000);
      } catch (e) { }
    }

    async init() {
      // Preferences live on sync; stats live on local
      const SYNC_KEYS = [
        'enabled_instagram', 'enabled_tiktok', 'enabled_youtube', 'enabled_facebook',
        'pip_instagram', 'pip_tiktok', 'pip_youtube', 'pip_facebook',
        'playback_speed', 'break_enabled', 'break_interval_min',
        'shortcuts_enabled', 'shortcut_bindings'
      ];

      const s = await new Promise((r) => chrome.storage.sync.get(SYNC_KEYS, (v) => r(v || {})));

      const {
        enabled_instagram = false, enabled_tiktok = false,
        enabled_youtube = false, enabled_facebook = false,
        pip_instagram = false, pip_tiktok = false,
        pip_youtube = false, pip_facebook = false,
        playback_speed = 1, break_enabled = false,
        break_interval_min = 20,
        shortcuts_enabled = true, shortcut_bindings = null
      } = s;

      this.enabledState = {
        instagram: !!enabled_instagram,
        tiktok: !!enabled_tiktok,
        youtube: !!enabled_youtube,
        facebook: !!enabled_facebook
      };
      this.pipEnabledState = {
        instagram: !!pip_instagram,
        tiktok: !!pip_tiktok,
        youtube: !!pip_youtube,
        facebook: !!pip_facebook
      };

      // Instagram PiP currently disabled
      if (this.pipEnabledState.instagram) {
        this.pipEnabledState.instagram = false;
        try { chrome.storage.sync.set({ pip_instagram: false }); } catch { }
      }

      this.playbackRate = typeof playback_speed === 'number' ? playback_speed : 1;
      // Break reminders available for all users
      this.breakEnabled = !!break_enabled;
      this.breakIntervalMin = Number(break_interval_min) || 20;

      this.applyVisibilityOverrides();
      this.setupMessaging();
      this.setupStorageListener();
      this.observeDom();
      this.findAndWatchVideo();
      this.handlePiPChange();
      this.manageBreakTimer();
      if (this.platform === 'instagram') this.startInstagramPolling();
      if (this.platform === 'facebook') this.startFacebookPolling();
      // Shortcut keys
      this.shortcutsEnabled = shortcuts_enabled !== false;
      if (shortcut_bindings) {
        for (const action of Object.keys(this.shortcutBindings)) {
          if (shortcut_bindings[action]) this.shortcutBindings[action] = shortcut_bindings[action];
        }
      }
      this.setupShortcutListener();
    }

    manageBreakTimer() {
      if (document.getElementById('reels-break-overlay')) return;
      const shouldRun = this.breakEnabled && this.isEnabledForThisPage();
      if (shouldRun) {
        if (!this.breakTimer) this.scheduleBreakTimer();
      } else {
        if (this.breakTimer) { clearTimeout(this.breakTimer); this.breakTimer = null; }
      }
    }

    setupMessaging() {
      chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
        if (msg?.action === 'setEnabled' && msg.platform && typeof msg.enabled === 'boolean') {
          this.enabledState[msg.platform] = msg.enabled;
          if (!this.isEnabledForThisPage()) this.unwatchVideo();
          else this.findAndWatchVideo();
          this.handlePiPChange();
          sendResponse?.({ ok: true, enabled: msg.enabled });
        } else if (msg?.action === 'setPiPEnabled' && msg.platform && typeof msg.enabled === 'boolean') {
          this.pipEnabledState[msg.platform] = msg.enabled;
          if (this.platform === msg.platform) this.handlePiPChange();
          sendResponse?.({ ok: true, enabled: msg.enabled });
        } else if (msg?.action === 'getStatus') {
          sendResponse?.({ platform: this.platform, enabled: this.isEnabledForThisPage() });
        } else if (msg?.action === 'setPlaybackSpeed' && typeof msg.speed === 'number') {
          this.playbackRate = Math.max(0.25, Math.min(4, msg.speed));
          if (this.currentVideo) this.currentVideo.playbackRate = this.playbackRate;
          chrome.storage.sync.set({ playback_speed: this.playbackRate });
          sendResponse?.({ ok: true, speed: this.playbackRate });
        } else if (msg?.action === 'refreshBreakTimer') {
          if (this.breakEnabled && this.isEnabledForThisPage()) this.scheduleBreakTimer();
          sendResponse?.({ ok: true });
        } else if (msg?.action === 'setShortcuts') {
          if (typeof msg.enabled === 'boolean') this.shortcutsEnabled = msg.enabled;
          if (msg.bindings) {
            for (const action of Object.keys(this.shortcutBindings)) {
              if (msg.bindings[action]) this.shortcutBindings[action] = msg.bindings[action];
            }
          }
          sendResponse?.({ ok: true });
          // ── Global chrome.commands relay from background.js (works cross-tab for PiP) ──
        } else if (msg?.action === 'shortcutPlayPause') {
          // Only act if this tab owns the PiP video OR is the active platform page
          if (document.pictureInPictureElement || this.currentVideo) {
            this.shortcutPlayPause();
          }
          sendResponse?.({ ok: true });
        } else if (msg?.action === 'shortcutNextVideo') {
          if (document.pictureInPictureElement || this.currentVideo) {
            this.shortcutNextVideo();
          }
          sendResponse?.({ ok: true });
        } else if (msg?.action === 'shortcutPrevVideo') {
          if (document.pictureInPictureElement || this.currentVideo) {
            this.shortcutPrevVideo();
          }
          sendResponse?.({ ok: true });
        }
      });
    }

    setupStorageListener() {
      chrome.storage.onChanged.addListener((changes, area) => {
        let enabledChanged = false;
        let pipChanged = false;

        // Sync area — preferences (toggles, pip, speed, break, shortcuts)
        if (area === 'sync') {
          for (const key of Object.keys(changes)) {
            const { newValue } = changes[key];
            if (key === 'enabled_instagram') { this.enabledState.instagram = !!newValue; enabledChanged = true; }
            if (key === 'enabled_tiktok') { this.enabledState.tiktok = !!newValue; enabledChanged = true; }
            if (key === 'enabled_youtube') { this.enabledState.youtube = !!newValue; enabledChanged = true; }
            if (key === 'enabled_facebook') { this.enabledState.facebook = !!newValue; enabledChanged = true; }
            if (key === 'pip_instagram') { this.pipEnabledState.instagram = !!newValue; pipChanged = true; }
            if (key === 'pip_tiktok') { this.pipEnabledState.tiktok = !!newValue; pipChanged = true; }
            if (key === 'pip_youtube') { this.pipEnabledState.youtube = !!newValue; pipChanged = true; }
            if (key === 'pip_facebook') { this.pipEnabledState.facebook = !!newValue; pipChanged = true; }
            if (key === 'playback_speed') {
              this.playbackRate = typeof newValue === 'number' ? newValue : 1;
            }
            if (key === 'break_enabled') this.breakEnabled = !!newValue;
            if (key === 'break_interval_min') this.breakIntervalMin = Number(newValue) || this.breakIntervalMin;
            if (key === 'shortcuts_enabled') this.shortcutsEnabled = newValue !== false;
            if (key === 'shortcut_bindings' && newValue) {
              for (const action of Object.keys(this.shortcutBindings)) {
                if (newValue[action]) this.shortcutBindings[action] = newValue[action];
              }
            }
          }
        }

        if (area === 'sync') {
          if (!this.isEnabledForThisPage()) {
            this.unwatchVideo();
            this.manageBreakTimer();
          } else {
            this.findAndWatchVideo();
            this.manageBreakTimer();
          }
          if (enabledChanged || pipChanged) this.handlePiPChange();
        }
      });
    }

    onLeavePiP() {
      if (this.platform !== 'tiktok') return;
      if (!this.pipEnabledState.tiktok) return;
      if (Date.now() < this.ignoreLeavePiPUntil) return;
      if (this.tiktokPiPReattachTimer) clearTimeout(this.tiktokPiPReattachTimer);
      this.tiktokPiPReattachTimer = setTimeout(() => {
        this.tiktokPiPReattachTimer = null;
        if (!this.isPiPEnabledForThisPage() || this.platform !== 'tiktok') return;
        this.findAndWatchVideo();
        this.tryTikTokPiP();
      }, 900);
    }

    isEnabledForThisPage() {
      if (!this.platform) return false;
      const path = location.pathname.toLowerCase();
      if (this.platform === 'instagram') return this.enabledState.instagram && this.isInstagramReelsPath(path);
      if (this.platform === 'tiktok') return this.enabledState.tiktok && this.isTikTokVideoPath(path);
      if (this.platform === 'youtube') return this.enabledState.youtube && path.startsWith('/shorts');
      if (this.platform === 'facebook') return this.enabledState.facebook && this.isFacebookReelsPath(path);
      return false;
    }

    isPiPEnabledForThisPage() {
      if (!this.platform) return false;
      if (this.platform === 'instagram') return false;
      const pipEnabled = this.pipEnabledState[this.platform];
      return !!pipEnabled && this.isEnabledForThisPage();
    }

    isYouTubeShortsPage() {
      return this.platform === 'youtube' && location.pathname.toLowerCase().startsWith('/shorts');
    }

    observeDom() {
      this.observer = new MutationObserver((records) => {
        if (this.isPiPEnabledForThisPage()) {
          for (const record of records) {
            for (const node of record.addedNodes) {
              if (node.nodeType !== 1) continue;
              if (node.tagName === 'VIDEO') this.injectOverlay(node);
              else if (node.querySelectorAll) node.querySelectorAll('video').forEach((v) => this.injectOverlay(v));
            }
          }
        }
        this.scheduleScan();
      });
      this.observer.observe(document.documentElement, { childList: true, subtree: true });

      const eventOptions = { capture: true, passive: true };
      document.addEventListener('scroll', () => this.scheduleScan(), eventOptions);
      document.addEventListener('play', () => this.scheduleScan(), true);
      document.addEventListener('loadedmetadata', () => this.scheduleScan(), true);
      document.addEventListener('leavepictureinpicture', this.boundHandlers.onLeavePiP, true);
      window.addEventListener('popstate', () => this.scheduleScan());
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && this.breakEnabled && this.isEnabledForThisPage()) {
          this.scheduleBreakTimer();
        }
      });
    }

    scheduleScan() {
      if (this.mutationTimer) clearTimeout(this.mutationTimer);
      this.mutationTimer = setTimeout(() => {
        this.mutationTimer = null;
        if (!this.isEnabledForThisPage()) return;
        const now = Date.now();
        if (now - this.lastScanAt < this.scanThrottleMs) return;
        this.lastScanAt = now;
        this.findAndWatchVideo();
        this.manageBreakTimer();
      }, this.mutationDebounceMs);
    }

    findAndWatchVideo() {
      if (!this.isEnabledForThisPage()) return;
      if (this.currentVideo && this.isElementVisible(this.currentVideo)) return;
      const candidate = this.findPlayingVideo() || this.findVisibleVideo();
      if (!candidate) return;
      if (this.currentVideo && this.currentVideo !== candidate) {
        this.currentVideo.removeEventListener('ended', this.boundHandlers.onEnded);
        this.currentVideo.removeEventListener('timeupdate', this.boundHandlers.onTimeUpdate);
        this.currentVideo.removeEventListener('ratechange', this.boundHandlers.onRateChange);
        this.currentVideo.removeEventListener('pause', this.boundHandlers.onPause);
      }
      this.currentVideo = candidate;
      this.currentVideo.playbackRate = this.playbackRate || 1.0;
      this.currentVideo.addEventListener('ended', this.boundHandlers.onEnded);
      this.currentVideo.addEventListener('timeupdate', this.boundHandlers.onTimeUpdate);
      this.currentVideo.addEventListener('ratechange', this.boundHandlers.onRateChange);
      this.currentVideo.addEventListener('pause', this.boundHandlers.onPause);
      if (this.pendingPiPTransfer && this.isPiPEnabledForThisPage()) {
        this.pendingPiPTransfer = false;
        this.requestPiPForVideo(this.currentVideo);
      }
    }

    findPlayingVideo() {
      const videos = Array.from(document.querySelectorAll('video'));
      return videos.find(v => !v.paused && v.currentTime > 0 && this.isElementVisible(v)) || null;
    }

    findVisibleVideo() {
      const videos = Array.from(document.querySelectorAll('video')).filter(v => v.duration > 0);
      const viewportCenter = window.innerHeight / 2;
      let best = null, bestScore = Infinity;
      for (const v of videos) {
        const r = v.getBoundingClientRect();
        const center = r.top + r.height / 2;
        const dist = Math.abs(center - viewportCenter);
        if (this.isElementVisible(v) && dist < bestScore) { best = v; bestScore = dist; }
      }
      return best || null;
    }

    isElementVisible(el) {
      const r = el.getBoundingClientRect();
      const windowHeight = (window.innerHeight || document.documentElement.clientHeight);
      const center = r.top + r.height / 2;
      return center > 0 && center < windowHeight && r.width > 0 && r.height > 0;
    }

    onEnded() { this.toNext(); }

    onRateChange(e) {
      if (!this.isEnabledForThisPage()) return;
      const v = e.target;
      const targetRate = this.playbackRate;
      if (Math.abs(v.playbackRate - targetRate) > 0.01) v.playbackRate = targetRate;
    }

    onPause(e) {
      if (!this.isEnabledForThisPage()) return;
      if (this.platform !== 'facebook') return;
      const v = e.target;
      if (!v || v !== this.currentVideo) return;
      if (!this.wasPlayingBeforeBlur) return;
      const sinceFocusLoss = Date.now() - this.lastFocusLossAt;
      if (sinceFocusLoss > 1600) return;
      this.wasPlayingBeforeBlur = false;
      v.play().catch(() => { });
    }

    onTimeUpdate(e) {
      const v = e.target;
      if (!this.isEnabledForThisPage() || this.isScrolling) return;
      if (!v.duration || v.duration === Infinity) return;
      const now = Date.now();
      if (Math.abs(v.playbackRate - this.playbackRate) > 0.01) v.playbackRate = this.playbackRate;
      if (now - this.lastTimeUpdateCheck < 250) return;
      this.lastTimeUpdateCheck = now;
      const remaining = v.duration - v.currentTime;
      if (remaining <= 0.85 && remaining > 0) {
        if (this.scrollTimeout) clearTimeout(this.scrollTimeout);
        this.scrollTimeout = setTimeout(() => this.toNext(), remaining * 1000);
      }
    }

    // ── toNext — single entry point for advancing to the next video ─────────────
    async toNext() {
      if (!this.isEnabledForThisPage()) return;
      const now = Date.now();
      if (this.isScrolling || now - this.lastScrollAt < this.scrollCooldownMs) return;

      // Set the guard BEFORE any await to prevent a race condition.
      // Instagram/Facebook poll every 250-300ms: without this, multiple concurrent
      // calls all pass the isScrolling check, resulting in multiple rapid scrolls
      // firing simultaneously.
      this.isScrolling = true;
      this.lastScrollAt = now;

      this.pendingPiPTransfer = this.isPiPEnabledForThisPage() && document.pictureInPictureElement === this.currentVideo;
      if (this.scrollTimeout) { clearTimeout(this.scrollTimeout); this.scrollTimeout = null; }

      this.incrementScrollStats();
      try {
        if (this.platform === 'instagram') this.scrollInstagram();
        else if (this.platform === 'tiktok') this.scrollTikTok();
        else if (this.platform === 'youtube') this.scrollYouTube();
        else if (this.platform === 'facebook') {
          this.scrollFacebook();
          setTimeout(() => { if (this.isPiPEnabledForThisPage()) this.tryFacebookPiP(); }, 1000);
        }
      } finally {
        setTimeout(() => {
          this.isScrolling = false;
          this.findAndWatchVideo();
        }, 900);
      }
    }

    handlePiPChange() {
      if (!this.isPiPEnabledForThisPage()) {
        this.updatePiPOverlays(false);
        this.stopTikTokPiPSync();
        this.stopYouTubeShortsPiPSync();
        this.stopFacebookPiPSync();
        if (this.tiktokPiPReattachTimer) { clearTimeout(this.tiktokPiPReattachTimer); this.tiktokPiPReattachTimer = null; }
        this.teardownTikTokMediaSession();
        this.teardownYouTubeShortsMediaSession();
        this.teardownFacebookMediaSession();
        if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => { });
        return;
      }
      this.ensurePiPStyles();
      this.processPiPOverlays();
      this.updatePiPOverlays(true);
      if (this.platform === 'tiktok') { this.startTikTokPiPSync(); this.tryTikTokPiP(); }
      else if (this.isYouTubeShortsPage()) { this.startYouTubeShortsPiPSync(); this.tryYouTubeShortsPiP(); }
      else if (this.platform === 'facebook') { this.startFacebookPiPSync(); this.tryFacebookPiP(); }
    }

    ensurePiPStyles() {
      if (this.pipStyleInjected) return;
      const style = document.createElement('style');
      style.id = 'reels-pip-style';
      style.textContent = `
        .auto-pip-overlay { position: absolute; top: 10px; right: 4px; z-index: 9999; display: flex; gap: 8px; pointer-events: none; }
        .auto-pip-button { pointer-events: auto; background: rgba(0, 0, 0, 0.5); border: 1px solid rgba(255, 255, 255, 0.3); border-radius: 50%; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; cursor: pointer; transition: background 0.2s, border-color 0.2s; padding: 0; margin: 0; }
        .auto-pip-button:hover { background: rgba(0, 0, 0, 0.8); border-color: rgba(255, 255, 255, 0.65); }
        .auto-pip-button svg { width: 20px; height: 20px; fill: white; }
        .auto-pip-button.active { background: #0E7A62; border-color: #0A5B49; }
      `;
      document.head.appendChild(style);
      this.pipStyleInjected = true;
    }

    processPiPOverlays() {
      if (!this.isPiPEnabledForThisPage()) return;
      document.querySelectorAll('video').forEach((video) => this.injectOverlay(video));
    }

    updatePiPOverlays(show) {
      const shouldShow = show && this.platform !== 'tiktok';
      this.videoOverlays.forEach((overlay) => { overlay.style.display = shouldShow ? 'flex' : 'none'; });
    }

    injectOverlay(video) {
      if (!video || this.videoOverlays.has(video)) return;
      if (!this.isPiPEnabledForThisPage()) return;
      if (this.platform === 'tiktok') return;
      const parent = video.parentElement;
      if (!parent) return;
      if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
      const overlay = document.createElement('div');
      overlay.className = 'auto-pip-overlay';
      overlay.style.display = this.isPiPEnabledForThisPage() ? 'flex' : 'none';
      const pipBtn = document.createElement('button');
      pipBtn.className = 'auto-pip-button';
      pipBtn.title = 'Toggle Picture-in-Picture';
      pipBtn.innerHTML = `<svg viewBox="0 0 24 24"><path d="M19 7h-8v6h8V7zm2-4H3c-1.1 0-2 .9-2 2v14c0 1.1.9 1.98 2 1.98h18c1.1 0 2-.88 2-1.98V5c0-1.1-.9-2-2-2zm0 16.01H3V4.98h18v14.03z"/></svg>`;
      pipBtn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); this.togglePiP(video); });
      video.addEventListener('enterpictureinpicture', () => pipBtn.classList.add('active'));
      video.addEventListener('leavepictureinpicture', () => pipBtn.classList.remove('active'));
      overlay.appendChild(pipBtn);
      parent.appendChild(overlay);
      this.videoOverlays.set(video, overlay);
    }

    async togglePiP(video) {
      if (!this.isPiPEnabledForThisPage()) return;
      try {
        if (document.pictureInPictureElement === video) { await document.exitPictureInPicture(); return; }
        if (!document.pictureInPictureEnabled) return;
        if (typeof video.requestPictureInPicture !== 'function') return;
        if (video.hasAttribute('disablePictureInPicture')) video.removeAttribute('disablePictureInPicture');
        if (video.readyState < 2) await new Promise((resolve) => video.addEventListener('canplay', resolve, { once: true }));
        if (this.platform === 'tiktok') this.ignoreLeavePiPUntil = Date.now() + 1500;
        await video.requestPictureInPicture();
        // Reclaim keyboard focus from the PiP window so shortcuts keep working
        setTimeout(() => window.focus(), 100);
      } catch (error) { }
    }

    async requestPiPForVideo(video) {
      if (!this.isPiPEnabledForThisPage()) return;
      if (!video) return;
      if (!document.pictureInPictureEnabled) return;
      if (document.pictureInPictureElement === video) return;
      if (typeof video.requestPictureInPicture !== 'function') return;
      if (this.platform === 'tiktok' && Date.now() < this.tiktokPiPBlockedUntil) return;
      if (this.platform === 'instagram' && Date.now() < this.instagramPiPBlockedUntil) return;
      if (this.platform === 'facebook' && Date.now() < this.facebookPiPBlockedUntil) return;
      try {
        if (video.hasAttribute('disablePictureInPicture')) video.removeAttribute('disablePictureInPicture');
        if (video.readyState < 2) await new Promise((resolve) => video.addEventListener('canplay', resolve, { once: true }));
        if (this.platform === 'tiktok') this.ignoreLeavePiPUntil = Date.now() + 1500;
        await video.requestPictureInPicture();
        // Reclaim keyboard focus from the PiP window so shortcuts keep working
        setTimeout(() => window.focus(), 100);
      } catch (error) {
        if (error?.name === 'NotAllowedError') {
          if (this.platform === 'tiktok') this.tiktokPiPBlockedUntil = Date.now() + 3000;
          else if (this.platform === 'instagram') this.instagramPiPBlockedUntil = Date.now() + 3000;
          else if (this.platform === 'facebook') this.facebookPiPBlockedUntil = Date.now() + 3000;
        }
      }
    }

    startTikTokPiPSync() {
      if (this.tiktokPiPSyncIntervalId) return;
      this.tiktokPiPSyncIntervalId = setInterval(() => {
        if (!this.isPiPEnabledForThisPage() || this.platform !== 'tiktok') return;
        const video = this.findTikTokCenterVideo();
        if (!video) return;
        if (document.pictureInPictureElement && document.pictureInPictureElement !== video) this.tryTikTokPiP();
      }, 1000);
    }

    stopTikTokPiPSync() {
      if (!this.tiktokPiPSyncIntervalId) return;
      clearInterval(this.tiktokPiPSyncIntervalId);
      this.tiktokPiPSyncIntervalId = null;
    }

    findTikTokCenterVideo() {
      const videos = Array.from(document.querySelectorAll('video'));
      if (videos.length === 0) return null;
      const scx = window.innerWidth / 2, scy = window.innerHeight / 2;
      let best = null, min = Infinity;
      videos.forEach((v) => {
        const r = v.getBoundingClientRect();
        if (r.width > 50 && r.height > 50 && v.style.display !== 'none') {
          const d = Math.hypot(r.left + r.width / 2 - scx, r.top + r.height / 2 - scy);
          if (d < min) { min = d; best = v; }
        }
      });
      return best;
    }

    navigateTikTokVideo(direction) { this.dispatchKey(direction === 'next' ? 'ArrowDown' : 'ArrowUp'); }

    async tryTikTokPiP() {
      if (!this.isPiPEnabledForThisPage() || this.platform !== 'tiktok') return;
      if (!document.pictureInPictureEnabled) return;
      if (this.tiktokPiPRequestInFlight) return;
      if (Date.now() < this.tiktokPiPBlockedUntil) return;
      const video = this.findTikTokCenterVideo();
      if (!video || document.pictureInPictureElement === video) return;
      if (typeof video.requestPictureInPicture !== 'function') return;
      this.tiktokPiPRequestInFlight = true;
      try {
        if (video.hasAttribute('disablePictureInPicture')) video.removeAttribute('disablePictureInPicture');
        if (video.readyState < 2) await new Promise((resolve) => video.addEventListener('canplay', resolve, { once: true }));
        this.ignoreLeavePiPUntil = Date.now() + 1500;
        await video.requestPictureInPicture();
        this.setupTikTokMediaSession();
        // Reclaim keyboard focus from the PiP window so shortcuts keep working
        setTimeout(() => window.focus(), 100);
      } catch (error) {
        if (error?.name === 'NotAllowedError') this.tiktokPiPBlockedUntil = Date.now() + 3000;
      } finally { this.tiktokPiPRequestInFlight = false; }
    }

    setupTikTokMediaSession() {
      if (!('mediaSession' in navigator) || this.tiktokMediaSessionReady) return;
      navigator.mediaSession.metadata = new MediaMetadata({ title: 'TikTok PiP Mode', artist: 'TikTok' });
      navigator.mediaSession.setActionHandler('play', () => { const v = document.pictureInPictureElement || this.currentVideo; if (v) v.play().catch(() => { }); });
      navigator.mediaSession.setActionHandler('pause', () => { const v = document.pictureInPictureElement || this.currentVideo; if (v) v.pause(); });
      navigator.mediaSession.setActionHandler('nexttrack', () => { this.navigateTikTokVideo('next'); setTimeout(() => { if (this.isPiPEnabledForThisPage()) this.tryTikTokPiP(); }, 1000); });
      navigator.mediaSession.setActionHandler('previoustrack', () => { this.navigateTikTokVideo('prev'); setTimeout(() => { if (this.isPiPEnabledForThisPage()) this.tryTikTokPiP(); }, 1000); });
      this.tiktokMediaSessionReady = true;
    }

    teardownTikTokMediaSession() {
      if (!('mediaSession' in navigator) || !this.tiktokMediaSessionReady) return;
      try { navigator.mediaSession.setActionHandler('play', null); navigator.mediaSession.setActionHandler('pause', null); navigator.mediaSession.setActionHandler('nexttrack', null); navigator.mediaSession.setActionHandler('previoustrack', null); } catch { }
      this.tiktokMediaSessionReady = false;
    }

    startYouTubeShortsPiPSync() {
      if (this.youtubeShortsPiPSyncIntervalId) return;
      this.youtubeShortsPiPSyncIntervalId = setInterval(() => {
        if (!this.isPiPEnabledForThisPage() || !this.isYouTubeShortsPage()) return;
        const video = this.findYouTubeShortsCenterVideo();
        if (!video) return;
        if (document.pictureInPictureElement && document.pictureInPictureElement !== video) this.tryYouTubeShortsPiP();
      }, 1000);
    }

    stopYouTubeShortsPiPSync() {
      if (!this.youtubeShortsPiPSyncIntervalId) return;
      clearInterval(this.youtubeShortsPiPSyncIntervalId);
      this.youtubeShortsPiPSyncIntervalId = null;
    }

    findYouTubeShortsCenterVideo() {
      const videos = Array.from(document.querySelectorAll('video'));
      if (!videos.length) return null;
      const scx = window.innerWidth / 2, scy = window.innerHeight / 2;
      let best = null, min = Infinity;
      videos.forEach((v) => {
        const r = v.getBoundingClientRect();
        if (r.width > 50 && r.height > 50 && v.style.display !== 'none') {
          const d = Math.hypot(r.left + r.width / 2 - scx, r.top + r.height / 2 - scy);
          if (d < min) { min = d; best = v; }
        }
      });
      return best;
    }

    navigateYouTubeShorts(direction) { this.dispatchKey(direction === 'next' ? 'ArrowDown' : 'ArrowUp'); }

    async tryYouTubeShortsPiP() {
      if (!this.isPiPEnabledForThisPage() || !this.isYouTubeShortsPage()) return;
      if (!document.pictureInPictureEnabled || this.youtubeShortsPiPRequestInFlight) return;
      if (Date.now() < this.youtubeShortsPiPBlockedUntil) return;
      const video = this.findYouTubeShortsCenterVideo();
      if (!video || document.pictureInPictureElement === video) return;
      if (typeof video.requestPictureInPicture !== 'function') return;
      this.youtubeShortsPiPRequestInFlight = true;
      try {
        if (video.hasAttribute('disablePictureInPicture')) video.removeAttribute('disablePictureInPicture');
        if (video.readyState < 2) await new Promise((resolve) => video.addEventListener('canplay', resolve, { once: true }));
        await video.requestPictureInPicture();
        this.setupYouTubeShortsMediaSession();
        // Reclaim keyboard focus from the PiP window so shortcuts keep working
        setTimeout(() => window.focus(), 100);
      } catch (error) {
        if (error?.name === 'NotAllowedError') this.youtubeShortsPiPBlockedUntil = Date.now() + 3000;
      } finally { this.youtubeShortsPiPRequestInFlight = false; }
    }

    setupYouTubeShortsMediaSession() {
      if (!('mediaSession' in navigator) || this.youtubeShortsMediaSessionReady) return;
      navigator.mediaSession.metadata = new MediaMetadata({ title: 'YouTube Shorts PiP Mode', artist: 'YouTube' });
      navigator.mediaSession.setActionHandler('play', () => { const v = document.pictureInPictureElement || this.currentVideo; if (v) v.play().catch(() => { }); });
      navigator.mediaSession.setActionHandler('pause', () => { const v = document.pictureInPictureElement || this.currentVideo; if (v) v.pause(); });
      navigator.mediaSession.setActionHandler('nexttrack', () => { this.navigateYouTubeShorts('next'); setTimeout(() => { if (this.isPiPEnabledForThisPage()) this.tryYouTubeShortsPiP(); }, 1000); });
      navigator.mediaSession.setActionHandler('previoustrack', () => { this.navigateYouTubeShorts('prev'); setTimeout(() => { if (this.isPiPEnabledForThisPage()) this.tryYouTubeShortsPiP(); }, 1000); });
      this.youtubeShortsMediaSessionReady = true;
    }

    teardownYouTubeShortsMediaSession() {
      if (!('mediaSession' in navigator) || !this.youtubeShortsMediaSessionReady) return;
      try { navigator.mediaSession.setActionHandler('play', null); navigator.mediaSession.setActionHandler('pause', null); navigator.mediaSession.setActionHandler('nexttrack', null); navigator.mediaSession.setActionHandler('previoustrack', null); } catch { }
      this.youtubeShortsMediaSessionReady = false;
    }

    startFacebookPiPSync() {
      if (this.facebookPiPSyncIntervalId) return;
      this.facebookPiPSyncIntervalId = setInterval(() => {
        if (!this.isPiPEnabledForThisPage() || this.platform !== 'facebook') return;
        const video = this.findFacebookCenterVideo();
        if (!video) return;
        if (document.pictureInPictureElement && document.pictureInPictureElement !== video) this.tryFacebookPiP();
      }, 1000);
    }

    stopFacebookPiPSync() {
      if (!this.facebookPiPSyncIntervalId) return;
      clearInterval(this.facebookPiPSyncIntervalId);
      this.facebookPiPSyncIntervalId = null;
    }

    findFacebookCenterVideo() {
      const videos = Array.from(document.querySelectorAll('video'));
      if (!videos.length) return null;
      const cx = window.innerWidth / 2, cy = window.innerHeight / 2;
      let best = null, bestDist = Infinity;
      for (const v of videos) {
        const r = v.getBoundingClientRect();
        if (r.width > 50 && r.height > 50 && v.style.display !== 'none') {
          const d = Math.hypot(r.left + r.width / 2 - cx, r.top + r.height / 2 - cy);
          if (d < bestDist) { bestDist = d; best = v; }
        }
      }
      return best;
    }

    async tryFacebookPiP() {
      if (!this.isPiPEnabledForThisPage() || this.platform !== 'facebook') return;
      if (!document.pictureInPictureEnabled || this.facebookPiPRequestInFlight) return;
      if (Date.now() < this.facebookPiPBlockedUntil) return;
      const video = this.findFacebookCenterVideo();
      if (!video || document.pictureInPictureElement === video) return;
      if (typeof video.requestPictureInPicture !== 'function') return;
      this.facebookPiPRequestInFlight = true;
      try {
        if (video.hasAttribute('disablePictureInPicture')) video.removeAttribute('disablePictureInPicture');
        if (video.readyState < 2) await new Promise((resolve) => video.addEventListener('canplay', resolve, { once: true }));
        await video.requestPictureInPicture();
        this.setupFacebookMediaSession();
        // Reclaim keyboard focus from the PiP window so shortcuts keep working
        setTimeout(() => window.focus(), 100);
      } catch (error) {
        if (error?.name === 'NotAllowedError') this.facebookPiPBlockedUntil = Date.now() + 3000;
      } finally { this.facebookPiPRequestInFlight = false; }
    }

    setupFacebookMediaSession() {
      if (!('mediaSession' in navigator) || this.facebookMediaSessionReady) return;
      navigator.mediaSession.metadata = new MediaMetadata({ title: 'Facebook Reels PiP Mode', artist: 'Facebook' });
      navigator.mediaSession.setActionHandler('play', () => { const v = document.pictureInPictureElement || this.currentVideo; if (v) v.play().catch(() => { }); });
      navigator.mediaSession.setActionHandler('pause', () => { const v = document.pictureInPictureElement || this.currentVideo; if (v) v.pause(); });
      navigator.mediaSession.setActionHandler('nexttrack', () => { this.scrollFacebook(); setTimeout(() => { if (this.isPiPEnabledForThisPage()) this.tryFacebookPiP(); }, 1000); });
      navigator.mediaSession.setActionHandler('previoustrack', () => { this.dispatchKey('ArrowUp'); setTimeout(() => { if (this.isPiPEnabledForThisPage()) this.tryFacebookPiP(); }, 1000); });
      this.facebookMediaSessionReady = true;
    }

    teardownFacebookMediaSession() {
      if (!('mediaSession' in navigator) || !this.facebookMediaSessionReady) return;
      try { navigator.mediaSession.setActionHandler('play', null); navigator.mediaSession.setActionHandler('pause', null); navigator.mediaSession.setActionHandler('nexttrack', null); navigator.mediaSession.setActionHandler('previoustrack', null); } catch { }
      this.facebookMediaSessionReady = false;
    }

    startInstagramPolling() {
      if (this.instagramPollTimer) clearInterval(this.instagramPollTimer);
      this.instagramPollTimer = setInterval(() => {
        if (!this.isEnabledForThisPage()) return;
        const videos = document.querySelectorAll('video');
        for (const v of videos) {
          if (this.isElementVisible(v)) {
            if (v.currentTime < 1) delete v.dataset.scrolled;
            if (v.duration > 0 && v.currentTime >= v.duration - 0.5) {
              if (!v.dataset.scrolled) { v.dataset.scrolled = 'true'; this.toNext(); }
            }
          }
        }
      }, 250);
    }

    startFacebookPolling() {
      if (this.facebookPollTimer) clearInterval(this.facebookPollTimer);
      this.facebookPollTimer = setInterval(() => {
        if (!this.isEnabledForThisPage()) return;
        if (!this.isPiPEnabledForThisPage() && document.pictureInPictureElement) document.exitPictureInPicture().catch(() => { });
        const videos = document.querySelectorAll('video');
        for (const v of videos) {
          if (this.isElementVisible(v)) {
            if (v.currentTime < 1) delete v.dataset.scrolled;
            if (v.duration > 0 && v.currentTime >= v.duration - 0.5) {
              if (!v.dataset.scrolled) { v.dataset.scrolled = 'true'; this.toNext(); }
            }
          }
        }
      }, 300);
    }

    scheduleBreakTimer() {
      if (this.breakTimer) clearTimeout(this.breakTimer);
      const min = Math.max(0.1, this.breakIntervalMin);
      this.breakTimer = setTimeout(() => this.triggerBreakReminder(), min * 60 * 1000);
    }

    triggerBreakReminder() { this.breakTimer = null; this.showBreakOverlay(); }

    showBreakOverlay() {
      const CJK = '"Bahnschrift SemiBold Condensed","Bahnschrift Condensed","DIN Condensed","Liberation Sans Narrow","Arial Narrow",sans-serif';
      const UI = 'Verdana,"DejaVu Sans","Noto Sans",sans-serif';
      const INK = '#171C24', INK2 = '#4C5663', LINE = '#CFD5DD';
      const ON = '#0E7A62', ON_DEEP = '#0A5B49', WARN = '#B4531A';
      const BAD = '#A03A32', BAD_SOFT = '#F6E4E2', BAD_LINE = '#DFC7C4';
      const EASE = 'opacity .42s cubic-bezier(.16,1,.3,1),transform .42s cubic-bezier(.16,1,.3,1)';

      let el = document.getElementById('reels-break-overlay');
      if (el) {
        el.style.display = 'flex';
        requestAnimationFrame(() => {
          el.style.opacity = '1';
          el.firstElementChild.style.transform = 'translateY(0)';
        });
        return;
      }

      el = document.createElement('div');
      el.id = 'reels-break-overlay';
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      el.setAttribute('aria-labelledby', 'reels-break-title');
      el.style.cssText = [
        'position:fixed;inset:0;z-index:2147483647;',
        'display:flex;align-items:center;justify-content:center;',
        'background:rgba(18,24,32,0.52);',
        'opacity:0;transition:' + EASE + ';'
      ].join('');

      const box = document.createElement('div');
      box.style.cssText = [
        'box-sizing:border-box;width:min(420px,92vw);',
        'padding:20px 22px 18px;',
        'background:#FFFFFF;border:1px solid ' + LINE + ';border-top:3px solid ' + WARN + ';',
        'border-radius:6px;box-shadow:0 20px 44px -24px rgba(18,24,32,.65);',
        'color:' + INK + ';font-family:' + UI + ';font-size:13px;',
        'transform:translateY(10px);transition:' + EASE + ';'
      ].join('');

      const head = document.createElement('div');
      head.style.cssText = 'display:flex;align-items:center;gap:9px;margin-bottom:7px;';

      const iconWrap = document.createElement('span');
      iconWrap.style.cssText = 'display:flex;color:' + WARN + ';';
      iconWrap.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" ' +
        'stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 10v3.5l2.5 1.5"/><path d="M9.5 2.5h5"/><path d="M12 2.5v2.5"/></svg>';

      const title = document.createElement('div');
      title.id = 'reels-break-title';
      title.textContent = 'Time for a break';
      title.style.cssText = [
        'font-family:' + CJK + ';font-size:19px;font-weight:600;',
        'letter-spacing:.1em;text-transform:uppercase;line-height:1.1;color:' + INK + ';'
      ].join('');
      head.appendChild(iconWrap); head.appendChild(title);

      const desc = document.createElement('div');
      desc.textContent = 'You\u2019ve been scrolling for a while. Take a short break, or turn auto-scroll off.';
      desc.style.cssText = 'line-height:1.6;color:' + INK2 + ';margin-bottom:16px;';

      const rule = document.createElement('div');
      rule.style.cssText = 'height:1px;background:' + LINE + ';margin-bottom:14px;';

      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;align-items:center;';

      const btnBase = [
        'box-sizing:border-box;padding:8px 14px;border-radius:3px;cursor:pointer;',
        'font-family:' + CJK + ';font-size:12px;font-weight:600;',
        'letter-spacing:.07em;text-transform:uppercase;',
        'transition:background .42s cubic-bezier(.16,1,.3,1),color .42s cubic-bezier(.16,1,.3,1),border-color .42s cubic-bezier(.16,1,.3,1),box-shadow .42s cubic-bezier(.16,1,.3,1);'
      ].join('');

      const disable = document.createElement('button');
      disable.type = 'button';
      disable.textContent = 'Disable Auto-Scroll';
      disable.style.cssText = btnBase + [
        'background:#FFFFFF;color:' + INK2 + ';border:1px solid ' + LINE + ';box-shadow:none;'
      ].join('');
      disable.onmouseover = () => {
        disable.style.background = BAD_SOFT;
        disable.style.borderColor = BAD_LINE;
        disable.style.color = BAD;
      };
      disable.onmouseout = () => {
        disable.style.background = '#FFFFFF';
        disable.style.borderColor = LINE;
        disable.style.color = INK2;
      };
      disable.addEventListener('click', () => {
        this.enabledState = { instagram: false, tiktok: false, youtube: false, facebook: false };
        this.pipEnabledState = { instagram: false, tiktok: false, youtube: false, facebook: false };
        if (this.breakTimer) { clearTimeout(this.breakTimer); this.breakTimer = null; }
        this.unwatchVideo(); this.handlePiPChange();
        try { chrome.storage.sync.set({ enabled_instagram: false, enabled_tiktok: false, enabled_youtube: false, enabled_facebook: false, pip_instagram: false, pip_tiktok: false, pip_youtube: false, pip_facebook: false }); } catch { }
        close();
        this.manageBreakTimer();
      });

      const resume = document.createElement('button');
      resume.type = 'button';
      resume.textContent = 'Keep Scrolling';
      resume.style.cssText = btnBase + [
        'background:' + ON + ';color:#FFFFFF;border:1px solid ' + ON_DEEP + ';box-shadow:none;'
      ].join('');
      resume.onmouseover = () => { resume.style.background = ON_DEEP; };
      resume.onmouseout = () => { resume.style.background = ON; };
      resume.addEventListener('click', () => {
        close();
        this.scheduleBreakTimer();
      });

      function close() {
        el.style.opacity = '0';
        box.style.transform = 'translateY(10px)';
        setTimeout(() => el.remove(), 420);
      }

      row.appendChild(disable); row.appendChild(resume);
      box.appendChild(head); box.appendChild(desc); box.appendChild(rule); box.appendChild(row);
      el.appendChild(box);
      document.body.appendChild(el);
      requestAnimationFrame(() => {
        el.style.opacity = '1';
        box.style.transform = 'translateY(0)';
      });
    }

    incrementScrollStats() {
      const key = this.platform ? `stats_${this.platform}` : null;
      const keys = ['stats_total', 'stats_instagram', 'stats_tiktok', 'stats_youtube', 'stats_facebook', 'stats_daily'];
      // Stats now live in chrome.storage.local (device-specific)
      new Promise((r) => chrome.storage.local.get(keys, (v) => r(v || {}))).then((s) => {
        const total = (s.stats_total || 0) + 1;
        const update = { stats_total: total };
        if (key) update[key] = (s[key] || 0) + 1;
        const today = new Date().toISOString().slice(0, 10);
        const daily = s.stats_daily || {};
        const entry = daily[today] || { youtube: 0, instagram: 0, tiktok: 0, facebook: 0, total: 0 };
        const p = this.platform;
        if (p) entry[p] = (entry[p] || 0) + 1;
        entry.total = (entry.total || 0) + 1;
        daily[today] = entry;

        // Prune entries older than 30 days to keep storage lean.
        const cutoff = new Date();
        cutoff.setDate(cutoff.getDate() - 30);
        const cutoffStr = cutoff.toISOString().slice(0, 10);
        for (const dateKey of Object.keys(daily)) {
          if (dateKey < cutoffStr) delete daily[dateKey];
        }

        update.stats_daily = daily;
        chrome.storage.local.set(update);
      });
    }

    scrollInstagram() {
      const downEvent = new KeyboardEvent('keydown', { key: 'ArrowDown', keyCode: 40, code: 'ArrowDown', which: 40, bubbles: true, cancelable: true });
      window.dispatchEvent(downEvent);
      let scrollTarget = null;
      let el = this.currentVideo;
      while (el) {
        const style = window.getComputedStyle(el);
        if ((style.overflowY === 'auto' || style.overflowY === 'scroll') && el.scrollHeight > el.clientHeight) { scrollTarget = el; break; }
        el = el.parentElement;
      }
      if (scrollTarget) scrollTarget.scrollBy({ top: window.innerHeight, behavior: 'smooth' });
      else window.scrollBy({ top: window.innerHeight, behavior: 'smooth' });
    }

    scrollFacebook() {
      const videos = Array.from(document.querySelectorAll('video')).filter(v => v.duration > 0);
      let next = null;
      if (this.currentVideo) {
        const r0 = this.currentVideo.getBoundingClientRect();
        const cy0 = r0.top + r0.height / 2;
        const candidates = videos.map(v => ({ v, r: v.getBoundingClientRect() }))
          .filter(x => (x.r.top + x.r.height / 2) > cy0 + 1)
          .sort((a, b) => (a.r.top + a.r.height / 2) - (b.r.top + b.r.height / 2));
        next = candidates[0]?.v || null;
      }
      if (!next && videos.length) {
        const sorted = videos.map(v => ({ v, r: v.getBoundingClientRect() })).sort((a, b) => a.r.top - b.r.top);
        const idx = sorted.findIndex(x => x.v === this.currentVideo);
        next = idx >= 0 && idx < sorted.length - 1 ? sorted[idx + 1].v : sorted[0].v;
      }
      if (next) { next.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
      else {
        const container = this.currentVideo?.closest('[role="article"]') || this.currentVideo?.closest('div[data-pagelet^="Watch"]') || this.currentVideo?.closest('div[class*="video"]');
        if (container && container.nextElementSibling) container.nextElementSibling.scrollIntoView({ behavior: 'smooth', block: 'start' });
        else { this.dispatchKey('ArrowDown'); window.scrollBy({ top: window.innerHeight, behavior: 'smooth' }); }
      }
    }

    scrollTikTok() {
      this.dispatchKey('ArrowDown');
      setTimeout(() => this.dispatchWheel(window.innerHeight), 80);
      setTimeout(() => this.scrollContainersBy(window.innerHeight), 140);
    }

    scrollYouTube() {
      const container = document.getElementById('shorts-container');
      if (container) {
        this.stabilizeYouTubeUI();
        this.dispatchKey('ArrowDown', container);
        const initialScrollTop = container.scrollTop;
        setTimeout(() => {
          if (Math.abs(container.scrollTop - initialScrollTop) < 10) container.scrollBy({ top: container.clientHeight, behavior: 'smooth' });
        }, 150);
      } else {
        this.dispatchKey('ArrowDown');
      }
      setTimeout(() => {
        const video = this.currentVideo;
        if (video && this.isElementVisible(video)) this.dispatchWheel(window.innerHeight);
      }, 400);
    }

    stabilizeYouTubeUI() {
      if (!document.getElementById('reels-auto-scroll-style')) {
        const style = document.createElement('style');
        style.id = 'reels-auto-scroll-style';
        style.textContent = `
          ytd-reel-player-overlay-renderer #actions label,
          ytd-reel-player-overlay-renderer #actions .yt-spec-button-shape-with-label__label,
          ytd-reel-player-overlay-renderer #actions yt-button-shape,
          ytd-reel-player-overlay-renderer #actions .yt-spec-button-shape-next--size-m {
            transition: none !important; animation: none !important;
            will-change: transform, opacity !important; transform: translateZ(0) !important;
            backface-visibility: hidden !important; perspective: 1000px !important;
          }
          ytd-reel-player-overlay-renderer #actions { contain: layout style !important; }
        `;
        document.head.appendChild(style);
      }
    }

    dispatchKey(key, target = null) {
      const evt = new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true });
      (target || document.activeElement || document.body).dispatchEvent(evt);
    }

    dispatchWheel(deltaY) {
      const evt = new WheelEvent('wheel', { deltaY, deltaMode: WheelEvent.DOM_DELTA_PIXEL, bubbles: true, cancelable: true });
      const targets = [this.currentVideo?.parentElement, document.scrollingElement, document.body].filter(Boolean);
      targets.forEach(t => t.dispatchEvent(evt));
    }

    scrollContainersBy(delta) {
      const path = location.pathname;
      if (path !== this.lastPathname) { this.cachedScrollableContainers = []; this.lastPathname = path; }
      if (!this.cachedScrollableContainers.length) this.cachedScrollableContainers = this.buildScrollableContainers();
      for (const c of this.cachedScrollableContainers) { try { c.scrollBy({ top: delta, behavior: 'auto' }); } catch { } }
      window.scrollBy({ top: delta, behavior: 'auto' });
    }

    buildScrollableContainers() {
      const list = [];
      const base = this.currentVideo || document.querySelector('main') || document.body;
      let node = base;
      for (let i = 0; node && i < 10; i++) {
        const s = getComputedStyle(node);
        if ((s.overflowY === 'auto' || s.overflowY === 'scroll') && node.scrollHeight > node.clientHeight && !list.includes(node)) list.push(node);
        node = node.parentElement;
      }
      const extras = [document.querySelector('main[role="main"]'), document.querySelector('[data-e2e="feed-container"]'), document.scrollingElement].filter(Boolean);
      extras.forEach(el => { if (!list.includes(el)) list.push(el); });
      return list;
    }

    unwatchVideo() {
      if (this.scrollTimeout) { clearTimeout(this.scrollTimeout); this.scrollTimeout = null; }
      if (this.currentVideo) {
        this.currentVideo.removeEventListener('ended', this.boundHandlers.onEnded);
        this.currentVideo.removeEventListener('timeupdate', this.boundHandlers.onTimeUpdate);
        this.currentVideo.removeEventListener('ratechange', this.boundHandlers.onRateChange);
        this.currentVideo.removeEventListener('pause', this.boundHandlers.onPause);
        this.currentVideo = null;
      }
    }

    // ── Shortcut keys — keyboard listener ──────────────────────────────────────
    setupShortcutListener() {
      // Register on `window` in capture phase — this fires BEFORE any
      // platform-specific handlers (YouTube, TikTok, etc.) that may listen
      // on `document` or lower DOM elements. Prevents double-toggle issues.
      window.addEventListener('keydown', (e) => {
        if (!this.platform) return;

        // Don't fire shortcuts when user is typing in input fields
        const tag = (document.activeElement?.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
        if (document.activeElement?.isContentEditable) return;

        // ── Built-in PiP shortcuts (Alt+Shift+P / ← / →) ────────────────
        // These always work regardless of user-configured shortcuts or
        // whether Chrome's commands API registered its suggested_key.
        if (e.altKey && e.shiftKey && !e.ctrlKey) {
          let pipAction = null;
          if (e.key === 'P' || e.key === 'p') pipAction = 'playPause';
          else if (e.key === 'ArrowLeft') pipAction = 'prevVideo';
          else if (e.key === 'ArrowRight') pipAction = 'nextVideo';

          if (pipAction) {
            e.preventDefault();
            e.stopImmediatePropagation();
            if (pipAction === 'playPause') this.shortcutPlayPause();
            else if (pipAction === 'nextVideo') this.shortcutNextVideo();
            else if (pipAction === 'prevVideo') this.shortcutPrevVideo();
            return;
          }
        }

        // ── User-configured shortcuts ──────────────────────────────────────
        if (!this.shortcutsEnabled) return;

        // Match against configured bindings
        const matched = this.matchShortcut(e);
        if (!matched) return;

        e.preventDefault();
        // stopImmediatePropagation prevents ALL other handlers on the same
        // target from firing — critical to avoid YouTube/TikTok/Facebook
        // also handling the same keystroke and double-toggling play/pause.
        e.stopImmediatePropagation();

        if (matched === 'playPause') {
          this.shortcutPlayPause();
        } else if (matched === 'nextVideo') {
          this.shortcutNextVideo();
        } else if (matched === 'prevVideo') {
          this.shortcutPrevVideo();
        }
      }, true);
    }

    matchShortcut(e) {
      for (const [action, binding] of Object.entries(this.shortcutBindings)) {
        if (
          e.key === binding.key &&
          e.shiftKey === !!binding.shiftKey &&
          e.ctrlKey === !!binding.ctrlKey &&
          e.altKey === !!binding.altKey
        ) {
          return action;
        }
      }
      return null;
    }

    shortcutPlayPause() {
      // Prioritize PiP video — it may not be viewport-visible but is the active one
      const video = document.pictureInPictureElement || this.currentVideo || this.findPlayingVideo() || this.findVisibleVideo();
      if (!video) return;
      if (video.paused) {
        video.play().catch(() => { });
      } else {
        video.pause();
      }
    }

    shortcutNextVideo() {
      if (!this.isEnabledForThisPage()) {
        // Even if auto-scroll is off, allow manual next via shortcut
        this.manualScrollNext();
        return;
      }
      // Skip the daily limit check for manual shortcuts — reuse scroll logic
      this.manualScrollNext();
    }

    shortcutPrevVideo() {
      this.manualScrollPrev();
    }

    manualScrollNext() {
      // Save PiP transfer state before navigating (mirrors toNext() logic)
      const needsPiPTransfer = this.isPiPEnabledForThisPage() && document.pictureInPictureElement === this.currentVideo;

      if (this.platform === 'youtube') {
        const container = document.getElementById('shorts-container');
        if (container) {
          this.dispatchKey('ArrowDown', container);
          const initialScrollTop = container.scrollTop;
          setTimeout(() => {
            if (Math.abs(container.scrollTop - initialScrollTop) < 10)
              container.scrollBy({ top: container.clientHeight, behavior: 'smooth' });
          }, 150);
        } else {
          this.dispatchKey('ArrowDown');
        }
      } else if (this.platform === 'tiktok') {
        this.dispatchKey('ArrowDown');
        setTimeout(() => this.dispatchWheel(window.innerHeight), 80);
        setTimeout(() => this.scrollContainersBy(window.innerHeight), 140);
      } else if (this.platform === 'instagram') {
        this.scrollInstagram();
      } else if (this.platform === 'facebook') {
        this.scrollFacebook();
      }
      // After navigating, re-find the new video and transfer PiP if needed
      setTimeout(() => {
        this.findAndWatchVideo();
        if (needsPiPTransfer && this.isPiPEnabledForThisPage()) {
          setTimeout(() => {
            if (this.platform === 'tiktok') this.tryTikTokPiP();
            else if (this.platform === 'youtube') this.tryYouTubeShortsPiP();
            else if (this.platform === 'facebook') this.tryFacebookPiP();
            else if (this.currentVideo) this.requestPiPForVideo(this.currentVideo);
          }, 400);
        }
      }, 600);
    }

    manualScrollPrev() {
      // Save PiP transfer state before navigating (mirrors toNext() logic)
      const needsPiPTransfer = this.isPiPEnabledForThisPage() && document.pictureInPictureElement === this.currentVideo;

      if (this.platform === 'youtube') {
        const container = document.getElementById('shorts-container');
        if (container) {
          this.dispatchKey('ArrowUp', container);
          const initialScrollTop = container.scrollTop;
          setTimeout(() => {
            if (Math.abs(container.scrollTop - initialScrollTop) < 10)
              container.scrollBy({ top: -container.clientHeight, behavior: 'smooth' });
          }, 150);
        } else {
          this.dispatchKey('ArrowUp');
        }
      } else if (this.platform === 'tiktok') {
        this.dispatchKey('ArrowUp');
        setTimeout(() => this.dispatchWheel(-window.innerHeight), 80);
        setTimeout(() => this.scrollContainersBy(-window.innerHeight), 140);
      } else if (this.platform === 'instagram') {
        // Scroll upward for Instagram
        const upEvent = new KeyboardEvent('keydown', { key: 'ArrowUp', keyCode: 38, code: 'ArrowUp', which: 38, bubbles: true, cancelable: true });
        window.dispatchEvent(upEvent);
        let scrollTarget = null;
        let el = this.currentVideo;
        while (el) {
          const style = window.getComputedStyle(el);
          if ((style.overflowY === 'auto' || style.overflowY === 'scroll') && el.scrollHeight > el.clientHeight) { scrollTarget = el; break; }
          el = el.parentElement;
        }
        if (scrollTarget) scrollTarget.scrollBy({ top: -window.innerHeight, behavior: 'smooth' });
        else window.scrollBy({ top: -window.innerHeight, behavior: 'smooth' });
      } else if (this.platform === 'facebook') {
        // Scroll to previous video for Facebook
        const videos = Array.from(document.querySelectorAll('video')).filter(v => v.duration > 0);
        let prev = null;
        if (this.currentVideo) {
          const r0 = this.currentVideo.getBoundingClientRect();
          const cy0 = r0.top + r0.height / 2;
          const candidates = videos.map(v => ({ v, r: v.getBoundingClientRect() }))
            .filter(x => (x.r.top + x.r.height / 2) < cy0 - 1)
            .sort((a, b) => (b.r.top + b.r.height / 2) - (a.r.top + a.r.height / 2));
          prev = candidates[0]?.v || null;
        }
        if (prev) {
          prev.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } else {
          this.dispatchKey('ArrowUp');
          window.scrollBy({ top: -window.innerHeight, behavior: 'smooth' });
        }
      }
      // After navigating, re-find the new video and transfer PiP if needed
      setTimeout(() => {
        this.findAndWatchVideo();
        if (needsPiPTransfer && this.isPiPEnabledForThisPage()) {
          setTimeout(() => {
            if (this.platform === 'tiktok') this.tryTikTokPiP();
            else if (this.platform === 'youtube') this.tryYouTubeShortsPiP();
            else if (this.platform === 'facebook') this.tryFacebookPiP();
            else if (this.currentVideo) this.requestPiPForVideo(this.currentVideo);
          }, 400);
        }
      }, 600);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => new ReelsAutoScroller());
  } else {
    new ReelsAutoScroller();
  }
})();
