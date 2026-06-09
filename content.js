(() => {
  // ─── State ───────────────────────────────────────────────────────────────
  let widget = null;
  let totalPlaylistSeconds = 0;
  let watchedBeforeCurrentSeconds = 0;
  let lastUrl = location.href;
  let updateInterval = null;
  let seekDebounce = null;
  let allDurations = {}; // index -> seconds, persisted across scrolls

  // ─── Utility ─────────────────────────────────────────────────────────────
  function parseDuration(text) {
    if (!text) return 0;
    const clean = text.trim().replace(/\s/g, "");
    const parts = clean.split(":").map(Number);
    if (parts.some(isNaN)) return 0;
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return parts[0] || 0;
  }

  function formatTime(seconds) {
    seconds = Math.max(0, Math.round(seconds));
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m ${String(s).padStart(2, "0")}s`;
    if (m > 0) return `${m}m ${String(s).padStart(2, "0")}s`;
    return `${s}s`;
  }

  function isPlaylistPage() {
    return location.search.includes("list=");
  }

  // ─── Get current index (0-based) ─────────────────────────────────────────
  function getCurrentIndex() {
    // 1. URL param (most reliable)
    const urlParams = new URLSearchParams(location.search);
    const idx = parseInt(urlParams.get("index"), 10);
    if (!isNaN(idx) && idx > 0) return idx - 1;

    // 2. Selected item in sidebar
    const items = document.querySelectorAll("ytd-playlist-panel-video-renderer");
    for (let i = 0; i < items.length; i++) {
      if (items[i].hasAttribute("selected") || items[i].classList.contains("iron-selected")) {
        const indexEl = items[i].querySelector("#index");
        if (indexEl) {
          const text = indexEl.textContent.trim();
          if (!isNaN(parseInt(text, 10))) return parseInt(text, 10) - 1;
        }
        return i;
      }
    }
    return 0;
  }

  // ─── Scrape ALL visible durations and store them ─────────────────────────
  function scrapeVisibleDurations() {
    const items = document.querySelectorAll("ytd-playlist-panel-video-renderer");
    let scraped = 0;

    items.forEach((item) => {
      // 1. Get correct index from URL or element
      let itemIndex = -1;
      const link = item.querySelector("a#wc-endpoint, a");
      if (link && link.href) {
        const url = new URL(link.href, location.origin);
        const idxParam = url.searchParams.get("index");
        if (idxParam) itemIndex = parseInt(idxParam, 10) - 1;
      }

      // Fallback to text index
      if (itemIndex < 0) {
        const indexEl = item.querySelector("#index");
        if (indexEl) {
          const text = indexEl.textContent.trim();
          if (!isNaN(parseInt(text, 10))) itemIndex = parseInt(text, 10) - 1;
        }
      }

      if (itemIndex < 0) return;

      // 2. Extract duration
      let dur = 0;
      
      // Target specific elements seen in the user's provided HTML
      const durationSelectors = [
        ".ytBadgeShapeText", // Latest YouTube UI (seen in sample)
        "span#text.ytd-thumbnail-overlay-time-status-renderer",
        "ytd-thumbnail-overlay-time-status-renderer span",
        "#overlays span",
        "ytd-thumbnail-overlay-time-status-renderer"
      ];

      for (const sel of durationSelectors) {
        const el = item.querySelector(sel);
        if (el) {
          const text = el.textContent.trim();
          // Match MM:SS or HH:MM:SS
          if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(text)) {
            dur = parseDuration(text);
            if (dur > 0) break;
          }
        }
      }

      if (dur > 0) {
        allDurations[itemIndex] = dur;
        scraped++;
      }
    });

    return scraped;
  }

  // ─── Also try reading total count from header ─────────────────────────────
  function getPlaylistCountFromHeader() {
    const selectors = [
      "ytd-playlist-panel-renderer #publisher-container yt-formatted-string",
      "ytd-playlist-panel-renderer #playlist-action-menu ~ * #stats",
      "ytd-playlist-panel-renderer #playlist-count-text",
      "ytd-playlist-panel-renderer .index-message",
      "#header-description .index-message"
    ];

    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && el.textContent) {
        const match = el.textContent.match(/(\d+)\s*[\/|of]\s*(\d+)/i);
        if (match) return { current: parseInt(match[1], 10) - 1, total: parseInt(match[2], 10) };
        const singleMatch = el.textContent.match(/(\d+)\s*videos/i);
        if (singleMatch) return { current: -1, total: parseInt(singleMatch[1], 10) };
      }
    }
    return null;
  }

  // ─── Compute remaining using known + estimated durations ─────────────────
  function computeData() {
    scrapeVisibleDurations();

    const currentIndex = getCurrentIndex();
    const countInfo = getPlaylistCountFromHeader();
    const totalCount = countInfo
      ? countInfo.total
      : Math.max(...Object.keys(allDurations).map(Number), currentIndex) + 1;

    if (Object.keys(allDurations).length === 0) return null;

    // Average duration of known videos (to estimate unknowns)
    const knownDurs = Object.values(allDurations);
    const avgDur = knownDurs.reduce((a, b) => a + b, 0) / knownDurs.length;
    
    // If we have very few known videos, use a more conservative estimate (safer)
    // YouTube videos typically average 5-10 minutes, use 8 as default
    const minEstimate = avgDur > 0 ? avgDur : 480; // 8 minutes default

    let total = 0;
    let watchedBefore = 0;

    for (let i = 0; i < totalCount; i++) {
      const dur = allDurations[i] !== undefined ? allDurations[i] : minEstimate;
      total += dur;
      if (i < currentIndex) watchedBefore += dur;
    }

    // How many we actually know vs estimated
    const knownCount = knownDurs.length;
    const estimatedCount = totalCount - knownCount;

    return { total, watchedBefore, currentIndex, totalCount, knownCount, estimatedCount };
  }

  // ─── Video element helpers ────────────────────────────────────────────────
  function getVideoEl() {
    return document.querySelector("video.html5-main-video, video");
  }

  function getRemainingSeconds() {
    const video = getVideoEl();
    const currentProgress = video ? video.currentTime : 0;
    const playbackRate = (video && video.playbackRate > 0) ? video.playbackRate : 1;
    const rawRemaining = Math.max(0, totalPlaylistSeconds - watchedBeforeCurrentSeconds - currentProgress);
    return rawRemaining / playbackRate;
  }

  // ─── Widget ───────────────────────────────────────────────────────────────
  function createWidget() {
    if (widget) return;
    widget = document.createElement("div");
    widget.id = "yt-ptime-widget";
    widget.innerHTML = `
      <div class="ypt-inner" id="ypt-inner-expanded">
        <div class="ypt-top-row">
          <span class="ypt-label">⏱ PLAYLIST REMAINING</span>
          <span class="ypt-close" id="ypt-close">✕</span>
        </div>
        <div class="ypt-time" id="ypt-remaining">—</div>
        <div class="ypt-sub-row">
          <span id="ypt-total-label">Total: —</span>
          <span id="ypt-progress-label"></span>
        </div>
        <div class="ypt-bar-wrap">
          <div class="ypt-bar-fill" id="ypt-bar"></div>
        </div>
        <div class="ypt-accuracy" id="ypt-accuracy"></div>
      </div>
      <div class="ypt-inner ypt-minimized-icon" id="ypt-inner-minimized">
        <span id="ypt-expand">⏱</span>
      </div>
    `;

    const style = document.createElement("style");
    style.textContent = `
      #yt-ptime-widget {
        position: fixed;
        bottom: 80px;
        right: 18px;
        z-index: 9999;
        font-family: 'YouTube Sans', 'Roboto', sans-serif;
        user-select: none;
        animation: ypt-in 0.3s cubic-bezier(.22,1,.36,1) both;
        cursor: grab;
      }
      #yt-ptime-widget.dragging {
        cursor: grabbing;
      }
      #yt-ptime-widget.minimized {
        cursor: grab;
      }
      @keyframes ypt-in {
        from { opacity:0; transform:translateY(12px) scale(.97); }
        to   { opacity:1; transform:none; }
      }
      .ypt-inner {
        background: rgba(12,12,12,0.94);
        backdrop-filter: blur(14px);
        border: 1px solid rgba(255,255,255,0.08);
        border-radius: 14px;
        padding: 12px 15px 11px;
        min-width: 218px;
        box-shadow: 0 8px 32px rgba(0,0,0,0.6);
      }
      .ypt-top-row {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-bottom: 4px;
      }
      .ypt-label {
        font-size: 9.5px;
        font-weight: 700;
        letter-spacing: 0.09em;
        color: rgba(255,255,255,0.35);
        text-transform: uppercase;
      }
      .ypt-close {
        font-size: 10px;
        color: rgba(255,255,255,0.25);
        cursor: pointer;
        padding: 2px 4px;
        border-radius: 4px;
        transition: color 0.15s, background 0.15s;
      }
      .ypt-close:hover { color: #fff; background: rgba(255,255,255,0.1); }
      .ypt-time {
        font-size: 25px;
        font-weight: 800;
        color: #fff;
        line-height: 1.1;
        letter-spacing: -0.5px;
        transition: color 0.25s;
      }
      .ypt-time.flash { color: #ff5252; }
      .ypt-sub-row {
        display: flex;
        justify-content: space-between;
        font-size: 10.5px;
        color: rgba(255,255,255,0.35);
        margin-top: 5px;
        margin-bottom: 7px;
      }
      #ypt-progress-label { color: rgba(255,120,80,0.8); font-weight: 600; }
      .ypt-bar-wrap {
        width: 100%; height: 3px;
        background: rgba(255,255,255,0.09);
        border-radius: 99px; overflow: hidden;
      }
      .ypt-bar-fill {
        height: 100%; width: 0%;
        background: linear-gradient(90deg, #ff5252, #ff8a50);
        border-radius: 99px;
        transition: width 0.35s ease;
      }
      .ypt-accuracy {
        font-size: 9px;
        color: rgba(255,200,80,0.55);
        margin-top: 6px;
        min-height: 11px;
        letter-spacing: 0.02em;
      }
      #ypt-inner-minimized {
        display: none;
        padding: 0;
        text-align: center;
        background: rgba(12,12,12,0.7) !important;
        border: 1px solid rgba(255,255,255,0.1) !important;
        border-radius: 10px;
        box-shadow: 0 4px 16px rgba(0,0,0,0.4) !important;
        min-width: auto;
      }
      #yt-ptime-widget.minimized #ypt-inner-expanded {
        display: none;
      }
      #yt-ptime-widget.minimized #ypt-inner-minimized {
        display: block;
      }
      .ypt-minimized-icon {
        cursor: pointer;
        transition: all 0.15s;
      }
      .ypt-minimized-icon:hover {
        background: rgba(255,120,80,0.15) !important;
      }
      #ypt-expand {
        font-size: 24px;
        color: rgba(255,255,255,0.6);
        transition: color 0.15s, text-shadow 0.15s;
        display: inline-block;
        padding: 4px;
      }
      .ypt-minimized-icon:hover #ypt-expand {
        color: rgba(255,255,255,0.95);
        text-shadow: 0 0 10px rgba(255,120,80,0.5);
      }
    `;

    document.head.appendChild(style);
    document.body.appendChild(widget);

    // ─── Drag functionality ───────────────────────────────────────────────
    let isDragging = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let dragStartLeft = 0;
    let dragStartBottom = 0;

    widget.addEventListener("mousedown", (e) => {
      // Don't drag if clicking on buttons
      if (e.target.id === "ypt-close" || e.target.id === "ypt-expand") return;
      isDragging = true;
      dragStartX = e.clientX;
      dragStartY = e.clientY;
      dragStartLeft = widget.offsetLeft;
      dragStartBottom = window.innerHeight - widget.offsetTop - widget.offsetHeight;
      widget.classList.add("dragging");
    });

    document.addEventListener("mousemove", (e) => {
      if (!isDragging) return;
      const dx = e.clientX - dragStartX;
      const dy = e.clientY - dragStartY;
      widget.style.right = "auto";
      widget.style.bottom = "auto";
      widget.style.left = (dragStartLeft + dx) + "px";
      widget.style.top = (dragStartY + dy) + "px";
    });

    document.addEventListener("mouseup", () => {
      isDragging = false;
      widget.classList.remove("dragging");
    });

    document.getElementById("ypt-close").addEventListener("click", () => {
      widget.classList.add("minimized");
    });

    document.getElementById("ypt-expand").addEventListener("click", () => {
      widget.classList.remove("minimized");
    });
  }

  function removeWidget() {
    if (widget) { widget.remove(); widget = null; }
  }

  function flash() {
    const el = document.getElementById("ypt-remaining");
    if (!el) return;
    el.classList.add("flash");
    setTimeout(() => el.classList.remove("flash"), 350);
  }

  function updateWidget(data) {
    if (!widget) return;
    const remaining = getRemainingSeconds();
    const watched = totalPlaylistSeconds - remaining;
    const pct = totalPlaylistSeconds > 0 ? (watched / totalPlaylistSeconds) * 100 : 0;

    const remEl = document.getElementById("ypt-remaining");
    const totalEl = document.getElementById("ypt-total-label");
    const progEl = document.getElementById("ypt-progress-label");
    const barEl = document.getElementById("ypt-bar");
    const accEl = document.getElementById("ypt-accuracy");

    if (remEl) remEl.textContent = formatTime(remaining);
    if (totalEl) totalEl.textContent = `Total: ${formatTime(totalPlaylistSeconds)}`;
    if (progEl) progEl.textContent = pct > 0.5 ? `${Math.round(pct)}% done` : "";
    if (barEl) barEl.style.width = pct + "%";

    // Show loading or accuracy status
    if (accEl) {
      if (data) {
        if (data.knownCount < data.totalCount) {
          const loaded = Math.round((data.knownCount / data.totalCount) * 100);
          accEl.textContent = `⏳ Loading... ${loaded}% (${data.knownCount}/${data.totalCount} videos)`;
          accEl.title = "Scroll through the playlist to load more durations if this stays low.";
        } else {
          accEl.textContent = `✓ All ${data.totalCount} videos loaded - accurate`;
          accEl.title = "Duration data fetched from YouTube's internal cache.";
        }
      } else if (!accEl.textContent || accEl.textContent === "⏳ Initializing...") {
        accEl.textContent = "⏳ Initializing...";
      }
    }
  }

  // ─── Main refresh ─────────────────────────────────────────────────────────
  function refresh() {
    const scrapedCount = scrapeVisibleDurations();

    const currentIndex = getCurrentIndex();
    const countInfo = getPlaylistCountFromHeader();

    const totalCount = countInfo
      ? countInfo.total
      : Math.max(...Object.keys(allDurations).map(Number), currentIndex) + 1;

    const knownIndices = Object.keys(allDurations).map(Number);
    const knownCount = knownIndices.length;

    if (knownCount === 0) {
      updateWidget(); 
      return false;
    }

    const knownDurs = Object.values(allDurations);
    const avgDur = knownDurs.reduce((a, b) => a + b, 0) / knownCount;
    const estimate = avgDur > 0 ? avgDur : 480;

    let total = 0;
    let watchedBefore = 0;

    for (let i = 0; i < totalCount; i++) {
      const dur = allDurations[i] !== undefined ? allDurations[i] : estimate;
      total += dur;
      if (i < currentIndex) watchedBefore += dur;
    }

    totalPlaylistSeconds = total;
    watchedBeforeCurrentSeconds = watchedBefore;

    const data = { 
      total, 
      watchedBefore, 
      currentIndex, 
      totalCount, 
      knownCount, 
      estimatedCount: totalCount - knownCount 
    };
    updateWidget(data);
    return true;
  }

  // ─── Video listeners ──────────────────────────────────────────────────────
  function attachVideoListeners() {
    const video = getVideoEl();
    if (!video || video._yptAttached) return;
    video._yptAttached = true;

    video.addEventListener("timeupdate", () => updateWidget());
    video.addEventListener("seeking", () => {
      clearTimeout(seekDebounce);
      seekDebounce = setTimeout(() => { flash(); updateWidget(); }, 60);
    });
    video.addEventListener("loadedmetadata", () => {
      setTimeout(refresh, 600);
    });
  }

  // ─── Observe playlist panel scroll (lazy load) ────────────────────────────
  function observePlaylistPanel() {
    const panel = document.querySelector(
      "#secondary ytd-playlist-panel-renderer #items, " +
      "ytd-playlist-panel-renderer #items"
    );
    if (!panel || panel._yptObserved) return;
    panel._yptObserved = true;

    let scrollTimeout;
    panel.addEventListener("scroll", () => {
      clearTimeout(scrollTimeout);
      scrollTimeout = setTimeout(() => {
        refresh();
      }, 300);
    });

    const mo = new MutationObserver(() => {
      refresh();
    });
    mo.observe(panel, { childList: true, subtree: true });
  }

  // ─── Extract from window.ytInitialData (The "Holy Grail" of accuracy) ──────
  function extractFromInitialData() {
    try {
      const scripts = Array.from(document.querySelectorAll("script"));
      const dataScript = scripts.find(s => s.textContent.includes("ytInitialData =") || s.textContent.includes("ytInitialData="));

      if (!dataScript) return false;

      const text = dataScript.textContent;
      const startMark = "ytInitialData = ";
      let startIdx = text.indexOf(startMark);
      if (startIdx === -1) {
        startIdx = text.indexOf("ytInitialData=");
        if (startIdx === -1) return false;
        startIdx += 14;
      } else {
        startIdx += 16;
      }

      let bracketCount = 0;
      let endIdx = -1;
      for (let i = startIdx; i < text.length; i++) {
        if (text[i] === "{") bracketCount++;
        else if (text[i] === "}") bracketCount--;
        if (bracketCount === 0 && i > startIdx) {
          endIdx = i + 1;
          break;
        }
      }

      if (endIdx === -1) return false;
      const jsonStr = text.substring(startIdx, endIdx);
      const data = JSON.parse(jsonStr);

      const contents = data.contents?.twoColumnWatchNextResults?.playlist?.playlist?.contents ||
                       data.contents?.twoColumnWatchNextResults?.playlist?.contents ||
                       data.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.content?.sectionListRenderer?.contents?.[0]?.itemSectionRenderer?.contents?.[0]?.playlistVideoListRenderer?.contents;

      if (!contents || !Array.isArray(contents)) return false;

      let found = 0;
      contents.forEach((item) => {
        const video = item.playlistPanelVideoRenderer || item.playlistVideoRenderer;
        if (video) {
          let actualIndex = -1;
          const endpoint = video.navigationEndpoint?.watchEndpoint;
          if (endpoint && endpoint.index !== undefined) actualIndex = endpoint.index - 1;
          if (actualIndex < 0 && video.indexText?.simpleText) {
            const idx = parseInt(video.indexText.simpleText, 10);
            if (!isNaN(idx)) actualIndex = idx - 1;
          }
          if (actualIndex < 0) return;

          let durText = video.lengthText?.simpleText;
          if (!durText && video.thumbnailOverlays) {
            const timeOverlay = video.thumbnailOverlays.find(o => o.thumbnailOverlayTimeStatusRenderer);
            durText = timeOverlay?.thumbnailOverlayTimeStatusRenderer?.text?.simpleText;
          }
          if (durText) {
            const dur = parseDuration(durText);
            if (dur > 0) {
              allDurations[actualIndex] = dur;
              found++;
            }
          }
        }
      });
      console.log(`[YTPT] Extracted ${found} durations from background data.`);
      return found > 0;
    } catch (e) {
      console.warn("[YTPT] Data extraction error:", e);
      return false;
    }
  }

  // ─── Init ─────────────────────────────────────────────────────────────────
  function init() {
    if (!isPlaylistPage()) { removeWidget(); return; }
    allDurations = {};

    createWidget();
    extractFromInitialData();

    let attempts = 0;
    const tryLoad = setInterval(() => {
      attempts++;
      if (refresh()) {
        attachVideoListeners();
        observePlaylistPanel();
        clearInterval(tryLoad);
      }
      if (attempts > 40) clearInterval(tryLoad);
    }, 500);

    clearInterval(updateInterval);
    updateInterval = setInterval(() => {
      attachVideoListeners();
      refresh();
    }, 1000);
  }

  // ─── SPA nav detection ────────────────────────────────────────────────────
  new MutationObserver(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      clearInterval(updateInterval);
      const v = getVideoEl();
      if (v) v._yptAttached = false;
      setTimeout(init, 1200);
    }
  }).observe(document.body, { childList: true, subtree: true });

  setTimeout(init, 1500);
})();
