import { CAMOUFLAGE_PRESETS } from '../../core/camouflage';
import {
  clampOpacity,
  DEFAULT_STEALTH_CONFIG,
  INITIAL_SESSION_STATE,
  type OverlaySkin,
  type SessionState,
  type StealthConfig,
  type StealthMode,
} from '../../core/protocol';

const SESSION_KEY = 'ff_session_state';
const CONFIG_KEY = 'ff_stealth_config';
const CUSTOM_SCRIPT_ID = 'ff-custom-overlay';

// Keep port open while Popup is visible so Work Tab pauses Auto-hide during live preview
chrome.runtime.connect({ name: 'popup' });

const statusPill = document.getElementById('statusPill') as HTMLSpanElement;
const ytSourceWrap = document.getElementById('ytSourceWrap') as HTMLDivElement;
const ytSourceSelect = document.getElementById('ytSourceSelect') as HTMLSelectElement;
const modeButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('#modeGroup .seg-btn'));
const skinButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('#skinGroup .seg-btn'));
const presetSelect = document.getElementById('presetSelect') as HTMLSelectElement;
const opacityRange = document.getElementById('opacityRange') as HTMLInputElement;
const opacityVal = document.getElementById('opacityVal') as HTMLSpanElement;
const monoCheck = document.getElementById('monoCheck') as HTMLInputElement;
const duckCheck = document.getElementById('duckCheck') as HTMLInputElement;
const blurCheck = document.getElementById('blurCheck') as HTMLInputElement;
const openSearchBtn = document.getElementById('openSearchBtn') as HTMLButtonElement;
const panicActionBtn = document.getElementById('panicActionBtn') as HTMLButtonElement;
const enableSiteBtn = document.getElementById('enableSiteBtn') as HTMLButtonElement;
const shortcutsBtn = document.getElementById('shortcutsBtn') as HTMLButtonElement;
const popupMsg = document.getElementById('popupMsg') as HTMLDivElement;

let currentConfig: StealthConfig = { ...DEFAULT_STEALTH_CONFIG };
let currentSession: SessionState = { ...INITIAL_SESSION_STATE };

function populatePresets(): void {
  const audioGroup = document.createElement('optgroup');
  audioGroup.label = 'Audio-safe (matches speaker icon)';
  const docGroup = document.createElement('optgroup');
  docGroup.label = 'Workspace documents';

  for (const preset of CAMOUFLAGE_PRESETS) {
    const opt = document.createElement('option');
    opt.value = preset.id;
    opt.textContent = preset.label;
    if (preset.group === 'audio-safe') {
      audioGroup.appendChild(opt);
    } else {
      docGroup.appendChild(opt);
    }
  }
  presetSelect.append(audioGroup, docGroup);
}

function renderYtSourceDropdown(): void {
  const tabs = Object.values(currentSession.knownYtTabs ?? {});
  if (tabs.length < 2) {
    ytSourceWrap.style.display = 'none';
    return;
  }

  ytSourceWrap.style.display = 'block';
  ytSourceSelect.replaceChildren();
  for (const tab of tabs) {
    const opt = document.createElement('option');
    opt.value = String(tab.tabId);
    const stateTag = tab.isPlaying ? '▶ ' : '';
    const title = tab.title ? tab.title.slice(0, 36) : 'YouTube';
    opt.textContent = `${stateTag}${title}`;
    ytSourceSelect.appendChild(opt);
  }
  if (currentSession.primaryYtTabId !== null) {
    ytSourceSelect.value = String(currentSession.primaryYtTabId);
  }
}

function renderUi(): void {
  renderYtSourceDropdown();

  if (currentSession.panicked) {
    statusPill.textContent = 'Panicked';
    statusPill.className = 'status-pill panicked';
    panicActionBtn.textContent = 'Restore Stealth (Alt+Shift+X)';
    panicActionBtn.classList.add('btn-restore');
  } else if (currentSession.primaryYtTabId !== null) {
    statusPill.textContent = currentSession.playback?.isPlaying ? 'YT Playing' : 'YT Connected';
    statusPill.className = 'status-pill active';
    panicActionBtn.textContent = 'Panic Hide (Alt+X)';
    panicActionBtn.classList.remove('btn-restore');
  } else {
    statusPill.textContent = 'No YT Tab';
    statusPill.className = 'status-pill';
    panicActionBtn.textContent = 'Panic Hide (Alt+X)';
    panicActionBtn.classList.remove('btn-restore');
  }

  for (const btn of modeButtons) {
    btn.classList.toggle('selected', btn.dataset.mode === currentConfig.stealthMode);
  }
  for (const btn of skinButtons) {
    btn.classList.toggle('selected', btn.dataset.skin === currentConfig.skin);
  }

  presetSelect.value = currentConfig.camouflagePresetId;
  const pct = Math.round(clampOpacity(currentConfig.opacity) * 100);
  opacityRange.value = String(pct);
  opacityVal.textContent = `${pct}%`;

  monoCheck.checked = currentConfig.monochrome;
  duckCheck.checked = currentConfig.autoDucking;
  blurCheck.checked = currentConfig.autoHideOnBlur;
}

function pushConfigUpdate(patch: Partial<StealthConfig>): void {
  currentConfig = { ...currentConfig, ...patch };
  renderUi();
  void chrome.runtime.sendMessage({ type: 'CONFIG_UPDATED', config: currentConfig }).catch(() => {});
}

async function getActiveHttpTab(): Promise<{ tabId: number; originPattern: string } | null> {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !tab.url) return null;
    const url = new URL(tab.url);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return { tabId: tab.id, originPattern: `${url.origin}/*` };
  } catch {
    return null;
  }
}

async function refreshSitePermissionButton(): Promise<void> {
  const active = await getActiveHttpTab();
  if (!active) {
    enableSiteBtn.textContent = 'Not available on this page';
    enableSiteBtn.disabled = true;
    return;
  }

  const hasPerm = await chrome.permissions.contains({ origins: [active.originPattern] });
  if (hasPerm) {
    enableSiteBtn.textContent = `Enabled on ${new URL(active.originPattern.slice(0, -2)).hostname}`;
    enableSiteBtn.disabled = true;
  } else {
    enableSiteBtn.textContent = `Enable on ${new URL(active.originPattern.slice(0, -2)).hostname}`;
    enableSiteBtn.disabled = false;
  }
}

async function enableOnCurrentSite(): Promise<void> {
  const active = await getActiveHttpTab();
  if (!active) return;

  const granted = await chrome.permissions.request({ origins: [active.originPattern] });
  if (!granted) return;

  // Inject immediately into active tab (overlay handles duplicate guard via window.__ffOverlayMounted)
  await chrome.scripting.executeScript({
    target: { tabId: active.tabId, allFrames: false },
    files: ['content/stealth-overlay.js'],
  });

  // Register persistently across future reloads without Duplicate script ID error
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [CUSTOM_SCRIPT_ID] });
  if (existing.length > 0 && existing[0]) {
    const mergedMatches = Array.from(new Set([...(existing[0].matches ?? []), active.originPattern]));
    await chrome.scripting.updateContentScripts([
      {
        id: CUSTOM_SCRIPT_ID,
        matches: mergedMatches,
        js: ['content/stealth-overlay.js'],
        runAt: 'document_idle',
        persistAcrossSessions: true,
        allFrames: false,
      },
    ]);
  } else {
    await chrome.scripting.registerContentScripts([
      {
        id: CUSTOM_SCRIPT_ID,
        matches: [active.originPattern],
        js: ['content/stealth-overlay.js'],
        runAt: 'document_idle',
        persistAcrossSessions: true,
        allFrames: false,
      },
    ]);
  }

  await refreshSitePermissionButton();
}

async function initPopup(): Promise<void> {
  populatePresets();

  const [syncRes, sessionRes] = await Promise.all([
    chrome.storage.sync.get(CONFIG_KEY),
    chrome.storage.session.get(SESSION_KEY),
  ]);

  if (syncRes[CONFIG_KEY]) {
    currentConfig = { ...DEFAULT_STEALTH_CONFIG, ...(syncRes[CONFIG_KEY] as Partial<StealthConfig>) };
  }
  if (sessionRes[SESSION_KEY]) {
    currentSession = { ...INITIAL_SESSION_STATE, ...(sessionRes[SESSION_KEY] as Partial<SessionState>) };
  }

  renderUi();
  await refreshSitePermissionButton();

  for (const btn of modeButtons) {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.mode as StealthMode | undefined;
      if (mode) pushConfigUpdate({ stealthMode: mode });
    });
  }

  for (const btn of skinButtons) {
    btn.addEventListener('click', () => {
      const skin = btn.dataset.skin as OverlaySkin | undefined;
      if (skin) pushConfigUpdate({ skin });
    });
  }

  presetSelect.addEventListener('change', () => {
    pushConfigUpdate({ camouflagePresetId: presetSelect.value });
  });

  ytSourceSelect.addEventListener('change', () => {
    const tabId = Number(ytSourceSelect.value);
    if (Number.isFinite(tabId)) {
      currentSession = { ...currentSession, primaryYtTabId: tabId };
      void chrome.runtime.sendMessage({ type: 'SWITCH_PRIMARY_YT_TAB', tabId }).catch(() => {});
      renderUi();
    }
  });

  opacityRange.addEventListener('input', () => {
    const val = clampOpacity(Number(opacityRange.value) / 100);
    pushConfigUpdate({ opacity: val });
  });

  monoCheck.addEventListener('change', () => pushConfigUpdate({ monochrome: monoCheck.checked }));
  duckCheck.addEventListener('change', () => pushConfigUpdate({ autoDucking: duckCheck.checked }));
  blurCheck.addEventListener('change', () => pushConfigUpdate({ autoHideOnBlur: blurCheck.checked }));

  openSearchBtn.addEventListener('click', async () => {
    popupMsg.style.display = 'none';
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!activeTab?.id || !activeTab.url || (!activeTab.url.startsWith('http://') && !activeTab.url.startsWith('https://'))) {
      popupMsg.textContent = 'Switch to a normal webpage (http/https) first — Chrome blocks overlays on chrome:// or New Tab.';
      popupMsg.style.display = 'block';
      return;
    }

    const host = new URL(activeTab.url).hostname.toLowerCase();
    if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
      popupMsg.textContent = 'You are on YouTube — switch to a workspace tab (Docs, Notion, GitHub...) to open the stealth overlay.';
      popupMsg.style.display = 'block';
      return;
    }

    try {
      const res = (await chrome.runtime.sendMessage({
        type: 'OPEN_OVERLAY_SEARCH',
        targetTabId: activeTab.id,
      })) as { ok?: boolean; error?: string } | undefined;

      if (res && res.ok === false) {
        popupMsg.textContent = res.error ?? 'Could not open Search on this tab.';
        popupMsg.style.display = 'block';
        return;
      }
      window.close();
    } catch {
      popupMsg.textContent = 'Extension is reloading — try again.';
      popupMsg.style.display = 'block';
    }
  });

  panicActionBtn.addEventListener('click', async () => {
    if (currentSession.panicked) {
      await chrome.runtime.sendMessage({ type: 'RESTORE_STEALTH' }).catch(() => {});
      currentSession = { ...currentSession, panicked: false };
    } else {
      await chrome.runtime.sendMessage({ type: 'OVERLAY_PANIC', source: 'overlay-button' }).catch(() => {});
      currentSession = { ...currentSession, panicked: true };
    }
    renderUi();
  });

  enableSiteBtn.addEventListener('click', () => {
    void enableOnCurrentSite();
  });

  shortcutsBtn.addEventListener('click', () => {
    void chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }).catch(() => {});
  });
}

void initPopup();
