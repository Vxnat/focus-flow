import { resolveOpaqueCurtainColor } from '../../core/curtain-color';
import {
  DoubleEscapeDetector,
  getDesktopPipDimensions,
  PanicStateMachine,
  resolveOverlayVisibility,
} from '../../core/panic-state';
import {
  clampOpacity,
  createStreamSessionId,
  DEFAULT_STEALTH_CONFIG,
  INITIAL_SESSION_STATE,
  isMatchingSession,
  type CaptionCue,
  type ExtensionMessage,
  type OverlayControlAction,
  type PlaybackSnapshot,
  type SearchResultItem,
  type SessionState,
  type StealthConfig,
} from '../../core/protocol';
import { getCueWindow } from '../../core/timedtext-parser';
import { parseDirectVideoInput } from '../../core/youtube-search-parser';

const RTC_CONFIG: RTCConfiguration = { iceServers: [] };

function initStealthOverlay(): void {
  if (window.__ffOverlayMounted) {
    return;
  }
  window.__ffOverlayMounted = true;

  let config: StealthConfig = { ...DEFAULT_STEALTH_CONFIG };
  let sessionState: SessionState = { ...INITIAL_SESSION_STATE };
  let cues: CaptionCue[] = [];
  let liveFallbackText = '';
  let playbackBlockedNote = '';
  let popupOpen = false;
  let dimmed = false;

  // Search drawer state
  let searchOpen = false;
  let searchLoading = false;
  let searchError = '';
  let searchResults: SearchResultItem[] = [];
  let activeSearchRequestId: string | null = null;

  const panicMachine = new PanicStateMachine(false);
  const escapeDetector = new DoubleEscapeDetector(300);

  let blurTimer: number | null = null;
  let mouseLeaveTimer: number | null = null;
  let interpTimer: number | null = null;

  // WebRTC Receiver
  let rxPc: RTCPeerConnection | null = null;
  let rxStreamSessionId: string | null = null;

  // Drag state
  let dragging = false;
  let dragOffsetX = 0;
  let dragOffsetY = 0;
  let customPos: { left: number; top: number } | null = null;

  // Desktop Always-on-Top Document PiP state
  const supportsDesktopPip =
    typeof window.documentPictureInPicture?.requestWindow === 'function';
  let pipWindow: Window | null = null;
  let pipShadow: ShadowRoot | null = null;
  let isOpeningPip = false;

  // Host & Closed Shadow DOM
  const host = document.createElement('div');
  host.style.cssText = 'all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147483647;';
  const shadow = host.attachShadow({ mode: 'closed' });

  const styleEl = document.createElement('style');
  styleEl.textContent = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .ff-widget {
      position: fixed;
      right: 20px;
      bottom: 20px;
      width: 340px;
      max-width: calc(100vw - 32px);
      pointer-events: auto;
      user-select: none;
      transition: opacity 160ms ease, transform 160ms ease, width 140ms ease, height 140ms ease;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      border-radius: 10px;
      overflow: hidden;
    }
    .ff-widget.ff-hidden {
      display: none !important;
    }
    .ff-widget.ff-dimmed {
      width: 10px !important;
      height: 10px !important;
      min-height: 10px !important;
      padding: 0 !important;
      border-radius: 999px !important;
      opacity: 0.28 !important;
      overflow: hidden !important;
      cursor: pointer;
    }
    .ff-widget.ff-dimmed > * {
      opacity: 0 !important;
      pointer-events: none !important;
    }
    .ff-widget.ff-in-pip {
      position: static !important;
      left: auto !important;
      top: auto !important;
      right: auto !important;
      bottom: auto !important;
      width: 100% !important;
      height: 100% !important;
      max-width: none !important;
      border-radius: 0 !important;
      display: flex;
      flex-direction: column;
    }
    .ff-widget.ff-in-pip .ff-header {
      cursor: default;
    }
    .ff-widget.ff-in-pip .ff-search-panel.ff-open {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-height: 0;
    }
    .ff-widget.ff-in-pip .ff-search-results {
      flex: 1;
      max-height: none;
      min-height: 0;
    }
    /* Skin: Ticker */
    .ff-skin-ticker {
      background: rgba(248, 250, 252, 0.94);
      color: #1e293b;
      border: 1px solid rgba(148, 163, 184, 0.35);
      box-shadow: 0 4px 16px rgba(15, 23, 42, 0.08);
      backdrop-filter: blur(8px);
      padding: 8px 10px;
    }
    /* Skin: Docs Comment / Notion Callout */
    .ff-skin-comment {
      background: #ffffff;
      color: #334155;
      border: 1px solid #e2e8f0;
      box-shadow: 0 2px 10px rgba(15, 23, 42, 0.08);
      padding: 10px 12px;
    }
    /* Skin: Terminal / Dev Log */
    .ff-skin-terminal {
      background: rgba(15, 23, 42, 0.96);
      color: #cbd5e1;
      border: 1px solid #334155;
      box-shadow: 0 6px 20px rgba(2, 6, 23, 0.35);
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      padding: 8px 10px;
    }
    .ff-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 11px;
      margin-bottom: 6px;
      cursor: grab;
      opacity: 0.85;
    }
    .ff-header:active { cursor: grabbing; }
    .ff-badge {
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .ff-controls {
      display: flex;
      align-items: center;
      gap: 4px;
      opacity: 0.3;
      transition: opacity 120ms ease;
    }
    .ff-widget:hover .ff-controls,
    .ff-widget.ff-search-open .ff-controls {
      opacity: 1;
    }
    .ff-btn {
      appearance: none;
      border: 1px solid rgba(148, 163, 184, 0.35);
      background: transparent;
      color: inherit;
      font: inherit;
      font-size: 10px;
      line-height: 1;
      padding: 3px 6px;
      border-radius: 5px;
      cursor: pointer;
    }
    .ff-btn:hover {
      background: rgba(148, 163, 184, 0.18);
    }
    .ff-btn.ff-btn-active {
      border-color: rgba(59, 130, 246, 0.6);
      background: rgba(59, 130, 246, 0.12);
    }
    .ff-search-panel {
      display: none;
      margin-bottom: 7px;
      border-top: 1px solid rgba(148, 163, 184, 0.25);
      padding-top: 6px;
    }
    .ff-search-panel.ff-open {
      display: block;
    }
    .ff-search-form {
      display: flex;
      gap: 4px;
      margin-bottom: 5px;
    }
    .ff-search-input {
      flex: 1;
      min-width: 0;
      border: 1px solid rgba(148, 163, 184, 0.45);
      background: rgba(148, 163, 184, 0.08);
      color: inherit;
      font: inherit;
      font-size: 11px;
      padding: 4px 7px;
      border-radius: 5px;
      outline: none;
      user-select: text;
    }
    .ff-search-input:focus {
      border-color: rgba(59, 130, 246, 0.7);
    }
    .ff-search-status {
      font-size: 11px;
      opacity: 0.7;
      padding: 2px 0;
    }
    .ff-search-results {
      display: flex;
      flex-direction: column;
      gap: 3px;
      max-height: 170px;
      overflow-y: auto;
    }
    .ff-result-item {
      appearance: none;
      width: 100%;
      text-align: left;
      border: 1px solid rgba(148, 163, 184, 0.22);
      background: transparent;
      color: inherit;
      font: inherit;
      padding: 5px 6px;
      border-radius: 5px;
      cursor: pointer;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .ff-result-item:hover {
      background: rgba(148, 163, 184, 0.14);
    }
    .ff-result-title {
      font-size: 11px;
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .ff-result-meta {
      font-size: 10px;
      opacity: 0.68;
      display: flex;
      justify-content: space-between;
      gap: 8px;
    }
    .ff-video-wrap {
      display: none;
      margin-bottom: 6px;
      border-radius: 6px;
      overflow: hidden;
      background: #0f172a;
      aspect-ratio: 16 / 9;
    }
    .ff-video-wrap.ff-video-active {
      display: block;
    }
    .ff-video {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .ff-video.ff-mono {
      filter: grayscale(100%) contrast(0.92);
    }
    .ff-cues {
      display: flex;
      flex-direction: column;
      gap: 3px;
      font-size: 12px;
      line-height: 1.4;
    }
    .ff-cue-prev {
      font-size: 11px;
      opacity: 0.45;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .ff-cue-curr {
      font-weight: 500;
      min-height: 17px;
      word-break: break-word;
    }
    .ff-cue-next {
      font-size: 11px;
      opacity: 0.55;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .ff-unlock-bar {
      display: none;
      margin-top: 6px;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 10px;
      opacity: 0.85;
    }
    .ff-unlock-bar.ff-visible {
      display: flex;
    }
  `;

  const widget = document.createElement('div');
  widget.className = 'ff-widget ff-skin-ticker ff-hidden';

  const header = document.createElement('div');
  header.className = 'ff-header';

  const badge = document.createElement('span');
  badge.className = 'ff-badge';
  badge.textContent = 'Notes';

  const controls = document.createElement('div');
  controls.className = 'ff-controls';

  const searchBtn = makeButton('🔍', 'Search or paste YouTube URL', () => toggleSearchPanel());
  const pipBtn = makeButton('↗', 'Pop out Always-on-Top window (works over VS Code/Excel)', () => {
    void toggleDesktopPip();
  });
  if (!supportsDesktopPip) {
    pipBtn.style.display = 'none';
  }
  const backBtn = makeButton('«10', 'Seek back 10s', () => sendControl('seekBack'));
  const playBtn = makeButton('▶', 'Play / Pause', () => sendControl('toggle'));
  const fwdBtn = makeButton('10»', 'Seek forward 10s', () => sendControl('seekForward'));
  const hideBtn = makeButton('×', 'Panic hide (Esc x2)', () => triggerInstantLocalPanic('overlay-button'));

  controls.append(searchBtn, pipBtn, backBtn, playBtn, fwdBtn, hideBtn);
  header.append(badge, controls);

  // Search panel
  const searchPanel = document.createElement('div');
  searchPanel.className = 'ff-search-panel';

  const searchForm = document.createElement('form');
  searchForm.className = 'ff-search-form';

  const searchInput = document.createElement('input');
  searchInput.type = 'text';
  searchInput.className = 'ff-search-input';
  searchInput.placeholder = 'Search YouTube or paste URL / ID...';
  searchInput.autocomplete = 'off';
  searchInput.spellcheck = false;

  const searchSubmitBtn = makeButton('Go', 'Search', () => {
    submitSearch();
  });
  searchSubmitBtn.type = 'submit';

  searchForm.append(searchInput, searchSubmitBtn);

  const searchStatus = document.createElement('div');
  searchStatus.className = 'ff-search-status';

  const searchResultsEl = document.createElement('div');
  searchResultsEl.className = 'ff-search-results';

  searchPanel.append(searchForm, searchStatus, searchResultsEl);

  const videoWrap = document.createElement('div');
  videoWrap.className = 'ff-video-wrap';
  const videoEl = document.createElement('video');
  videoEl.className = 'ff-video';
  videoEl.autoplay = true;
  videoEl.muted = true;
  videoEl.playsInline = true;
  videoWrap.appendChild(videoEl);

  const cuesBox = document.createElement('div');
  cuesBox.className = 'ff-cues';
  const prevLine = document.createElement('div');
  prevLine.className = 'ff-cue-prev';
  const currLine = document.createElement('div');
  currLine.className = 'ff-cue-curr';
  const nextLine = document.createElement('div');
  nextLine.className = 'ff-cue-next';
  cuesBox.append(prevLine, currLine, nextLine);

  const unlockBar = document.createElement('div');
  unlockBar.className = 'ff-unlock-bar';
  const unlockHint = document.createElement('span');
  unlockHint.textContent = 'Tab nền bị Chrome hoãn tiếng (nháy màn che ~250ms)';
  const unlockBtn = makeButton(
    'Mở tiếng nhanh',
    'Nháy tab kèm màn che đồng màu để mở tiếng và tự quay lại',
    () => {
      safeRuntimeSend({
        type: 'REQUEST_WAKE_YT_AUDIO',
        curtainColor: getAdaptiveCurtainColor(),
      });
    },
  );
  unlockBar.append(unlockHint, unlockBtn);

  widget.append(header, searchPanel, videoWrap, cuesBox, unlockBar);
  shadow.append(styleEl, widget);
  (document.body ?? document.documentElement).appendChild(host);

  function makeButton(label: string, title: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ff-btn';
    btn.textContent = label;
    btn.title = title;
    // Prevent focus steal on Google Docs canvas & Notion inputs
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (btn.type !== 'submit') {
        onClick();
      }
    });
    return btn;
  }

  function safeRuntimeSend(msg: ExtensionMessage): void {
    try {
      void chrome.runtime.sendMessage(msg).catch(() => {});
    } catch {
      // Extension reloaded
    }
  }

  function sendControl(action: OverlayControlAction): void {
    safeRuntimeSend({ type: 'OVERLAY_CONTROL', action });
  }

  function closeWebRtcReceiver(): void {
    if (rxPc) {
      try {
        rxPc.close();
      } catch {
        // Ignore
      }
      rxPc = null;
    }
    rxStreamSessionId = null;
    videoEl.srcObject = null;
  }

  function clearSearchState(): void {
    searchOpen = false;
    searchLoading = false;
    searchError = '';
    searchResults = [];
    activeSearchRequestId = null;
    searchInput.value = '';
    searchInput.blur();
  }

  function closeSearchPanel(): void {
    clearSearchState();
    renderWidgetStyle();
  }

  function openSearchPanel(): void {
    if (panicMachine.isPanicked() || config.stealthMode === 'off') return;
    dimmed = false;
    searchOpen = true;
    renderWidgetStyle();
    window.requestAnimationFrame(() => {
      searchInput.focus();
    });
  }

  function toggleSearchPanel(): void {
    if (searchOpen) {
      closeSearchPanel();
    } else {
      openSearchPanel();
    }
  }

  function getAdaptiveCurtainColor(): string {
    const bodyBg = document.body ? window.getComputedStyle(document.body).backgroundColor : '';
    const htmlBg = document.documentElement
      ? window.getComputedStyle(document.documentElement).backgroundColor
      : '';
    const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
    return resolveOpaqueCurtainColor([bodyBg, htmlBg], prefersDark);
  }

  function selectVideo(videoId: string): void {
    cues = [];
    liveFallbackText = '';
    playbackBlockedNote = '';
    const curtainColor = getAdaptiveCurtainColor();
    closeSearchPanel();
    safeRuntimeSend({ type: 'SELECT_VIDEO', videoId, curtainColor });
  }

  function submitSearch(): void {
    const query = searchInput.value.trim();
    if (!query) return;

    const directId = parseDirectVideoInput(query);
    if (directId) {
      selectVideo(directId);
      return;
    }

    const requestId = createStreamSessionId();
    activeSearchRequestId = requestId;
    searchLoading = true;
    searchError = '';
    searchResults = [];
    renderSearchPanel();

    safeRuntimeSend({
      type: 'SEARCH_VIDEOS',
      query,
      searchRequestId: requestId,
    });
  }

  function getSkinSolidBackground(): string {
    if (config.skin === 'terminal') return '#0f172a';
    if (config.skin === 'comment') return '#ffffff';
    return '#f8fafc';
  }

  function handleCaptureKeyDown(e: KeyboardEvent): void {
    const triggered = escapeDetector.handleKeyDown({
      key: e.key,
      repeat: e.repeat,
      nowMs: performance.now(),
    });
    if (triggered && !panicMachine.isPanicked()) {
      triggerInstantLocalPanic('double-escape');
      return;
    }
    if (e.key === 'Escape' && !e.repeat && searchOpen) {
      closeSearchPanel();
    }
  }

  function teardownDesktopPip(shouldCloseWindow: boolean): void {
    const win = pipWindow;
    if (!win && !pipShadow) {
      return;
    }
    pipWindow = null;
    pipShadow = null;

    // Always reclaim <style> and widget back into Work Tab shadow root so Restore works later
    if (styleEl.getRootNode() !== shadow) {
      shadow.appendChild(styleEl);
    }
    if (widget.getRootNode() !== shadow) {
      shadow.appendChild(widget);
    }

    if (!panicMachine.isPanicked() && videoEl.srcObject !== null) {
      void videoEl.play().catch(() => {});
    }

    renderWidgetStyle();
    safeRuntimeSend({ type: 'PIP_CLOSED' });

    if (shouldCloseWindow && win && !win.closed) {
      try {
        win.close();
      } catch {
        // Ignore close errors
      }
    }
  }

  function getDesiredPipSize(): { width: number; height: number } {
    const playback = sessionState.playback;
    const showUnlock = Boolean(
      sessionState.primaryYtTabId &&
        (playback?.hasEverBeenVisible === false || (playbackBlockedNote && !playback?.isPlaying)),
    );
    return getDesktopPipDimensions({
      stealthMode: config.stealthMode,
      searchOpen,
      showUnlock,
    });
  }

  function syncDesktopPipWindowSize(): void {
    if (!pipWindow || pipWindow.closed) return;
    const size = getDesiredPipSize();
    try {
      pipWindow.resizeTo(size.width, size.height);
    } catch {
      // Ignore if OS/window manager restricts programmatic resize
    }
  }

  async function toggleDesktopPip(): Promise<void> {
    if (pipWindow && !pipWindow.closed) {
      teardownDesktopPip(true);
      return;
    }
    if (isOpeningPip || !window.documentPictureInPicture?.requestWindow) {
      return;
    }

    const initialSize = getDesiredPipSize();
    isOpeningPip = true;
    try {
      // Call requestWindow synchronously at top of click handler to preserve transient user activation
      const win = await window.documentPictureInPicture.requestWindow({
        width: initialSize.width,
        height: initialSize.height,
      });

      if (panicMachine.isPanicked() || config.stealthMode === 'off') {
        win.close();
        return;
      }

      win.document.title = 'Workspace Notes';
      win.document.body.style.cssText = `margin: 0; height: 100vh; overflow: hidden; background-color: ${getSkinSolidBackground()};`;

      const pipHost = win.document.createElement('div');
      pipHost.className = 'ff-pip-host';
      pipHost.style.cssText = 'all: initial; display: block; width: 100%; height: 100%;';
      const targetShadow = pipHost.attachShadow({ mode: 'closed' });

      win.document.body.appendChild(pipHost);
      targetShadow.append(styleEl, widget);

      pipWindow = win;
      pipShadow = targetShadow;
      dimmed = false;

      win.addEventListener('keydown', handleCaptureKeyDown, { capture: true });
      win.addEventListener('pagehide', () => {
        teardownDesktopPip(false);
      });

      if (videoEl.srcObject !== null && !panicMachine.isPanicked()) {
        void videoEl.play().catch(() => {});
      }

      renderWidgetStyle();
      safeRuntimeSend({ type: 'PIP_OPENED' });
    } catch {
      // Fallback gracefully if blocked by Permissions-Policy or user activation expired
      pipBtn.style.display = 'none';
    } finally {
      isOpeningPip = false;
    }
  }

  function triggerInstantLocalPanic(source: 'double-escape' | 'overlay-button'): void {
    // Synchronous <5ms hide (including closing PiP & 10px anchor dot) and clear search traces
    panicMachine.triggerPanic();
    sessionState.panicked = true;
    clearSearchState();
    widget.classList.add('ff-hidden');
    closeWebRtcReceiver();
    teardownDesktopPip(true);
    safeRuntimeSend({ type: 'OVERLAY_PANIC', source });
  }

  function getEstimatedTimeMs(playback: PlaybackSnapshot | null): number {
    if (!playback) return 0;
    if (!playback.isPlaying) return playback.currentTimeMs;
    const elapsed = Math.max(0, Date.now() - playback.updatedAtMs);
    return playback.currentTimeMs + elapsed * (playback.playbackRate || 1);
  }

  function renderSearchPanel(): void {
    searchBtn.classList.toggle('ff-btn-active', searchOpen);
    widget.classList.toggle('ff-search-open', searchOpen);
    searchPanel.classList.toggle('ff-open', searchOpen);
    if (!searchOpen) return;

    if (searchLoading) {
      searchStatus.textContent = 'Searching...';
    } else if (searchError) {
      searchStatus.textContent = searchError;
    } else {
      searchStatus.textContent = searchResults.length > 0 ? `${searchResults.length} results (click to play)` : '';
    }

    searchResultsEl.replaceChildren();
    for (const item of searchResults) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'ff-result-item';
      row.addEventListener('mousedown', (e) => e.preventDefault());
      row.addEventListener('click', (e) => {
        e.stopPropagation();
        selectVideo(item.videoId);
      });

      const titleEl = document.createElement('div');
      titleEl.className = 'ff-result-title';
      titleEl.textContent = config.skin === 'terminal' ? `> ${item.title}` : item.title;

      const metaEl = document.createElement('div');
      metaEl.className = 'ff-result-meta';
      const authorEl = document.createElement('span');
      authorEl.textContent = item.author;
      const durEl = document.createElement('span');
      durEl.textContent = item.durationText;

      metaEl.append(authorEl, durEl);
      row.append(titleEl, metaEl);
      searchResultsEl.appendChild(row);
    }
  }

  function renderCaptions(): void {
    const playback = sessionState.playback;
    playBtn.textContent = playback?.isPlaying ? '❚❚' : '▶';

    if (config.skin === 'comment') {
      badge.textContent = 'Comment · Review';
    } else if (config.skin === 'terminal') {
      badge.textContent = 'build@workspace:~/logs';
    } else {
      badge.textContent = playback?.isPlaying ? 'Focus · Live' : 'Focus · Paused';
    }

    const needsVisibilityWake = playback?.hasEverBeenVisible === false;
    const showUnlock = Boolean(
      sessionState.primaryYtTabId && (needsVisibilityWake || (playbackBlockedNote && !playback?.isPlaying)),
    );
    unlockBar.classList.toggle('ff-visible', showUnlock);

    if (!sessionState.primaryYtTabId) {
      prevLine.textContent = '';
      currLine.textContent = 'Click 🔍 to search or paste a YouTube URL';
      nextLine.textContent = '';
      return;
    }

    if (cues.length > 0) {
      const currentTimeMs = getEstimatedTimeMs(playback);
      const win = getCueWindow(cues, currentTimeMs);
      if (config.skin === 'terminal') {
        prevLine.textContent = win.prev ? `> ${win.prev.text}` : '';
        currLine.textContent = win.current ? `[log] ${win.current.text}` : '[idle] ...';
        nextLine.textContent = win.next ? `next: ${win.next.text}` : '';
      } else {
        prevLine.textContent = win.prev?.text ?? '';
        currLine.textContent = win.current?.text ?? (playback?.isPlaying ? '...' : playback?.title || 'Paused');
        nextLine.textContent = win.next?.text ?? '';
      }
      return;
    }

    if (showUnlock && playbackBlockedNote && !liveFallbackText) {
      prevLine.textContent = playback?.title || '';
      currLine.textContent = playbackBlockedNote;
      nextLine.textContent = '';
      return;
    }

    prevLine.textContent = '';
    currLine.textContent = liveFallbackText || playback?.title || 'Listening...';
    nextLine.textContent = '';
  }

  function renderWidgetStyle(): void {
    const inDesktopPip = Boolean(pipWindow && !pipWindow.closed);
    const visibility = resolveOverlayVisibility({
      panicked: panicMachine.isPanicked(),
      stealthMode: config.stealthMode,
      hasActiveYtTab: sessionState.primaryYtTabId !== null,
      popupOpen,
      searchOpen,
      dimmed,
      inDesktopPip,
    });

    const isHidden = visibility === 'PANIC_HIDDEN';
    const isAnchor = visibility === 'IDLE_ANCHOR';

    widget.classList.toggle('ff-hidden', isHidden);
    widget.classList.toggle('ff-dimmed', isAnchor);
    widget.classList.toggle('ff-in-pip', inDesktopPip);
    widget.classList.remove('ff-skin-ticker', 'ff-skin-comment', 'ff-skin-terminal');
    widget.classList.add(`ff-skin-${config.skin}`);

    if (pipWindow && !pipWindow.closed) {
      pipWindow.document.body.style.backgroundColor = getSkinSolidBackground();
      syncDesktopPipWindowSize();
    }

    pipBtn.textContent = inDesktopPip ? '↙' : '↗';
    pipBtn.title = inDesktopPip
      ? 'Dock back into webpage tab'
      : 'Pop out Always-on-Top window (works over VS Code/Excel)';

    const showVideo = config.stealthMode === 'video' && videoEl.srcObject !== null && !isAnchor;
    videoWrap.classList.toggle('ff-video-active', showVideo);
    videoEl.classList.toggle('ff-mono', config.monochrome);

    widget.style.opacity = isAnchor ? '0.28' : String(clampOpacity(config.opacity));

    if (customPos && !inDesktopPip) {
      widget.style.right = 'auto';
      widget.style.bottom = 'auto';
      widget.style.left = `${customPos.left}px`;
      widget.style.top = `${customPos.top}px`;
    } else if (inDesktopPip) {
      widget.style.left = '';
      widget.style.top = '';
    }

    renderSearchPanel();
    renderCaptions();
  }

  function ensureInterpolationLoop(): void {
    if (interpTimer !== null) return;
    interpTimer = window.setInterval(() => {
      if (!widget.classList.contains('ff-hidden') && sessionState.playback?.isPlaying) {
        renderCaptions();
      }
    }, 200);
  }

  async function handleWebRtcOffer(
    sdp: RTCSessionDescriptionInit,
    streamSessionId: string,
  ): Promise<void> {
    if (panicMachine.isPanicked() || config.stealthMode !== 'video') {
      return;
    }

    closeWebRtcReceiver();
    rxStreamSessionId = streamSessionId;

    const pc = new RTCPeerConnection(RTC_CONFIG);
    rxPc = pc;

    pc.ontrack = (event) => {
      if (!isMatchingSession(rxStreamSessionId, streamSessionId)) return;
      const stream = event.streams[0] ?? new MediaStream([event.track]);
      videoEl.srcObject = stream;
      void videoEl.play().catch(() => {});
      renderWidgetStyle();
    };

    pc.onicecandidate = (event) => {
      if (!event.candidate || !isMatchingSession(rxStreamSessionId, streamSessionId)) return;
      safeRuntimeSend({
        type: 'WEBRTC_ICE',
        streamSessionId,
        candidate: event.candidate.toJSON(),
        from: 'overlay',
      });
    };

    try {
      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      if (!isMatchingSession(rxStreamSessionId, streamSessionId)) return;
      const answer = await pc.createAnswer();
      if (!isMatchingSession(rxStreamSessionId, streamSessionId)) return;
      await pc.setLocalDescription(answer);
      if (!isMatchingSession(rxStreamSessionId, streamSessionId) || !pc.localDescription) return;

      safeRuntimeSend({
        type: 'WEBRTC_ANSWER',
        streamSessionId,
        sdp: pc.localDescription.toJSON(),
      });
    } catch {
      closeWebRtcReceiver();
      renderWidgetStyle();
    }
  }

  searchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    submitSearch();
  });

  // Bubble-phase isolation on widget itself so listeners move seamlessly between Work Tab and PiP:
  // prevent single-key shortcuts ('/', 's', 'c') and clipboard paste events from leaking
  for (const keyEventName of ['keydown', 'keypress', 'keyup'] as const) {
    widget.addEventListener(keyEventName, (e: Event) => {
      const ke = e as KeyboardEvent;
      if (ke.key !== 'Escape') {
        ke.stopPropagation();
      }
    });
  }
  for (const clipEventName of ['paste', 'copy', 'cut'] as const) {
    widget.addEventListener(clipEventName, (e: Event) => {
      e.stopPropagation();
    });
  }

  // Dragging without focus steal (exempt <input>, buttons, and PiP mode)
  header.addEventListener('mousedown', (e) => {
    if (pipWindow) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('.ff-btn') || target === searchInput) return;
    e.preventDefault();
    const rect = widget.getBoundingClientRect();
    dragging = true;
    dragOffsetX = e.clientX - rect.left;
    dragOffsetY = e.clientY - rect.top;
  });

  window.addEventListener('mousemove', (e) => {
    if (!dragging || pipWindow) return;
    const maxLeft = Math.max(8, window.innerWidth - widget.offsetWidth - 8);
    const maxTop = Math.max(8, window.innerHeight - widget.offsetHeight - 8);
    customPos = {
      left: Math.min(maxLeft, Math.max(8, e.clientX - dragOffsetX)),
      top: Math.min(maxTop, Math.max(8, e.clientY - dragOffsetY)),
    };
    renderWidgetStyle();
  });

  window.addEventListener('mouseup', () => {
    dragging = false;
  });

  // Esc 1st press closes Search; Esc x2 (<300ms) at capture phase triggers <5ms Panic
  window.addEventListener('keydown', handleCaptureKeyDown, { capture: true });

  // Clear pipOwnerTabId if Work Tab reloads or navigates away while PiP is open
  window.addEventListener('pagehide', () => {
    if (pipWindow) {
      teardownDesktopPip(true);
    }
  });

  // Debounced blur + !document.hasFocus(), paused while Popup or Search is open
  window.addEventListener('blur', () => {
    if (blurTimer !== null) window.clearTimeout(blurTimer);
    blurTimer = window.setTimeout(() => {
      blurTimer = null;
      if (!popupOpen && !searchOpen && config.autoHideOnBlur && !document.hasFocus()) {
        dimmed = true;
        renderWidgetStyle();
      }
    }, 120);
  });

  window.addEventListener('focus', () => {
    if (blurTimer !== null) {
      window.clearTimeout(blurTimer);
      blurTimer = null;
    }
    dimmed = false;
    renderWidgetStyle();
  });

  widget.addEventListener('mouseenter', () => {
    if (mouseLeaveTimer !== null) {
      window.clearTimeout(mouseLeaveTimer);
      mouseLeaveTimer = null;
    }
    const wasIdleAnchor = sessionState.primaryYtTabId === null && !searchOpen;
    dimmed = false;
    if (wasIdleAnchor) {
      openSearchPanel();
    } else {
      renderWidgetStyle();
    }
  });

  widget.addEventListener('mouseleave', () => {
    if (mouseLeaveTimer !== null) window.clearTimeout(mouseLeaveTimer);
    mouseLeaveTimer = window.setTimeout(() => {
      mouseLeaveTimer = null;
      if (!popupOpen && !searchOpen && config.autoHideOnBlur) {
        dimmed = true;
        renderWidgetStyle();
      }
    }, 1200);
  });

  chrome.runtime.onMessage.addListener((msg: ExtensionMessage) => {
    switch (msg.type) {
      case 'STATE_SYNC':
        sessionState = msg.state;
        config = msg.config;
        popupOpen = msg.state.popupOpen;
        if (msg.state.panicked) {
          panicMachine.triggerPanic();
          clearSearchState();
          closeWebRtcReceiver();
          teardownDesktopPip(true);
        } else {
          panicMachine.restore();
        }
        if (msg.cues) {
          cues = msg.cues;
        }
        if (typeof msg.liveFallbackText === 'string') {
          liveFallbackText = msg.liveFallbackText;
        }
        if (msg.state.playback?.hasEverBeenVisible && msg.state.playback.isPlaying) {
          playbackBlockedNote = '';
        }
        if (config.stealthMode !== 'video') {
          closeWebRtcReceiver();
        }
        if (msg.openSearchOnSync && !panicMachine.isPanicked() && config.stealthMode !== 'off') {
          openSearchPanel();
        } else {
          renderWidgetStyle();
        }
        break;

      case 'CONFIG_UPDATED':
        config = msg.config;
        if (config.stealthMode !== 'video') {
          closeWebRtcReceiver();
        }
        renderWidgetStyle();
        break;

      case 'YT_PLAYBACK_UPDATE':
        if (
          sessionState.playback?.videoId &&
          msg.playback.videoId &&
          sessionState.playback.videoId !== msg.playback.videoId
        ) {
          cues = [];
          liveFallbackText = '';
          playbackBlockedNote = '';
        }
        if (msg.playback.isPlaying && msg.playback.hasEverBeenVisible !== false) {
          playbackBlockedNote = '';
        }
        sessionState = { ...sessionState, playback: msg.playback };
        renderWidgetStyle();
        break;

      case 'YT_PLAYBACK_BLOCKED':
        playbackBlockedNote = 'Tab nền bị hoãn tiếng';
        renderCaptions();
        break;

      case 'YT_TIMEDTEXT_CUES':
        cues = msg.cues;
        liveFallbackText = '';
        renderCaptions();
        break;

      case 'YT_LIVE_CAPTION_FALLBACK':
        if (cues.length === 0) {
          liveFallbackText = msg.text;
          renderCaptions();
        }
        break;

      case 'SEARCH_RESULTS':
        if (!searchOpen || msg.searchRequestId !== activeSearchRequestId) {
          break;
        }
        searchLoading = false;
        searchResults = msg.items;
        searchError = msg.error ?? '';
        renderSearchPanel();
        break;

      case 'OPEN_OVERLAY_SEARCH':
        if (panicMachine.isPanicked()) {
          panicMachine.restore();
          sessionState.panicked = false;
        }
        openSearchPanel();
        break;

      case 'PANIC_HIDE':
        panicMachine.triggerPanic();
        sessionState.panicked = true;
        clearSearchState();
        closeWebRtcReceiver();
        teardownDesktopPip(true);
        renderWidgetStyle();
        break;

      case 'RESTORE_STEALTH':
        panicMachine.restore();
        sessionState.panicked = false;
        dimmed = false;
        renderWidgetStyle();
        break;

      case 'POPUP_OPEN':
        popupOpen = true;
        dimmed = false;
        renderWidgetStyle();
        break;

      case 'POPUP_CLOSED':
        popupOpen = false;
        renderWidgetStyle();
        break;

      case 'SOURCE_DISCONNECTED':
        sessionState = { ...sessionState, primaryYtTabId: null, playback: null, streamSessionId: null };
        cues = [];
        liveFallbackText = '';
        playbackBlockedNote = '';
        closeWebRtcReceiver();
        renderWidgetStyle();
        break;

      case 'WEBRTC_OFFER':
        void handleWebRtcOffer(msg.sdp, msg.streamSessionId);
        break;

      case 'WEBRTC_ICE':
        if (
          msg.from === 'yt' &&
          rxPc &&
          isMatchingSession(rxStreamSessionId, msg.streamSessionId)
        ) {
          void rxPc.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => {});
        }
        break;

      case 'WEBRTC_STOP':
        if (isMatchingSession(rxStreamSessionId, msg.streamSessionId) || msg.reason !== 'tab-switched') {
          closeWebRtcReceiver();
          renderWidgetStyle();
        }
        break;
    }
  });

  ensureInterpolationLoop();
  safeRuntimeSend({ type: 'OVERLAY_READY' });
}

initStealthOverlay();
