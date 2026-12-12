
// ── Badge helpers ─────────────────────────────────────────────────────────────
function parseUrl(raw) {
    try { return new URL(raw); } catch { return null; }
}

function isYouTubeShortsUrl(url) {
    const u = parseUrl(url);
    if (!u) return false;
    return u.hostname.includes('youtube.com') && u.pathname.toLowerCase().startsWith('/shorts');
}

function isInstagramReelsUrl(url) {
    const u = parseUrl(url);
    if (!u) return false;
    const p = u.pathname.toLowerCase();
    return u.hostname.includes('instagram.com') && (p.startsWith('/reels/') || p.startsWith('/reel/'));
}

function isTikTokVideoUrl(url) {
    const u = parseUrl(url);
    if (!u) return false;
    const p = u.pathname.toLowerCase();
    return u.hostname.includes('tiktok.com') && (p === '/' || p.includes('/video/') || p.startsWith('/t/'));
}

function isFacebookReelsUrl(url) {
    const u = parseUrl(url);
    if (!u) return false;
    const p = u.pathname.toLowerCase();
    return u.hostname.includes('facebook.com') && (p.startsWith('/reels/') || p.startsWith('/reel/'));
}

function updateBadge(tabId, url) {
    if (!url) return;
    chrome.storage.sync.get(['enabled_instagram', 'enabled_tiktok', 'enabled_youtube', 'enabled_facebook'], (items) => {
        let enabled = false;
        if (isInstagramReelsUrl(url)) enabled = items.enabled_instagram;
        else if (isTikTokVideoUrl(url)) enabled = items.enabled_tiktok;
        else if (isFacebookReelsUrl(url)) enabled = items.enabled_facebook;
        else if (isYouTubeShortsUrl(url)) enabled = items.enabled_youtube;

        if (enabled) {
            chrome.action.setBadgeText({ text: 'ON', tabId });
            chrome.action.setBadgeBackgroundColor({ color: '#0E7A62', tabId });
        } else {
            chrome.action.setBadgeText({ text: '', tabId });
        }
    });
}

// ── Tab listeners ─────────────────────────────────────────────────────────────
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.status === 'complete' || changeInfo.url) {
        updateBadge(tabId, tab.url);
    }
});

chrome.tabs.onActivated.addListener((activeInfo) => {
    chrome.tabs.get(activeInfo.tabId, (tab) => {
        updateBadge(activeInfo.tabId, tab.url);
    });
});

chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync') {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            if (tabs[0]) updateBadge(tabs[0].id, tabs[0].url);
        });
    }
});

// ── Global shortcut commands — relay to content scripts for PiP support ───────
chrome.commands.onCommand.addListener(async (command) => {
    const actionMap = {
        'shortcut-play-pause': 'shortcutPlayPause',
        'shortcut-next-video': 'shortcutNextVideo',
        'shortcut-prev-video': 'shortcutPrevVideo'
    };
    const action = actionMap[command];
    if (!action) return;

    // Send to ALL tabs running our content script — the PiP source tab may not be
    // the active tab. Each content script checks its own state before acting.
    const patterns = [
        'https://www.instagram.com/*',
        'https://www.tiktok.com/*',
        'https://www.youtube.com/*',
        'https://youtube.com/*',
        'https://www.facebook.com/*',
        'https://facebook.com/*',
        'https://web.facebook.com/*'
    ];
    for (const url of patterns) {
        try {
            const tabs = await chrome.tabs.query({ url });
            for (const tab of tabs) {
                try { chrome.tabs.sendMessage(tab.id, { action }); } catch (_) { }
            }
        } catch (_) { }
    }
});
