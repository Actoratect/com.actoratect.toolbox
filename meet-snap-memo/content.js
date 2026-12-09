(() => {
  if (window.__meetSnapMemoLoaded) return;
  window.__meetSnapMemoLoaded = true;

  // =========================================================================
  // Utilities & Date Helpers
  // =========================================================================
  const pad2 = (n) => String(n).padStart(2, '0');

  function formatDateParts(date = new Date()) {
    const yyyy = date.getFullYear();
    const mm = pad2(date.getMonth() + 1);
    const dd = pad2(date.getDate());
    const hh = pad2(date.getHours());
    const mi = pad2(date.getMinutes());
    const ss = pad2(date.getSeconds());
    return {
      dateStr: `${yyyy}-${mm}-${dd}`,
      timeStr: `${hh}:${mi}:${ss}`,
      stampStr: `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`,
      fileStamp: `${yyyy}-${mm}-${dd}_${hh}-${mi}-${ss}`
    };
  }

  function sanitizeFileName(name, fallback) {
    const cleaned = (name || '').replace(/[\\/:*?"<>|]/g, '_').trim();
    return cleaned || fallback;
  }

  function nextAnimationFrames(count = 2) {
    return new Promise((resolve) => {
      const step = (rem) => {
        if (rem <= 0) {
          setTimeout(resolve, 25);
          return;
        }
        requestAnimationFrame(() => step(rem - 1));
      };
      step(count);
    });
  }

  // =========================================================================
  // IndexedDB for FileSystemDirectoryHandle persistence
  // =========================================================================
  const DB_NAME = 'MeetSnapMemoDB';
  const STORE_NAME = 'handles';
  const DIR_KEY = 'saveDirectory';

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveDirHandleToDB(handle) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(handle, DIR_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function loadDirHandleFromDB() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(DIR_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function clearDirHandleFromDB() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(DIR_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  // =========================================================================
  // Application State
  // =========================================================================
  const todayStr = formatDateParts().dateStr;
  const MEMO_STORAGE_KEY = `memo_draft_${todayStr}`;

  function defaultFrameRect() {
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const width = Math.max(320, Math.min(Math.round(vw * 0.58), vw - 390));
    const height = Math.max(220, Math.round(vh * 0.68));
    return {
      left: Math.max(24, Math.round(vw * 0.04)),
      top: Math.max(64, Math.round(vh * 0.1)),
      width,
      height
    };
  }

  function defaultPanelPos() {
    const vw = window.innerWidth || 1280;
    return {
      left: Math.max(20, vw - 356),
      top: 72
    };
  }

  const state = {
    frameVisible: true,
    panelVisible: true,
    panelMinimized: false,
    frameRect: defaultFrameRect(),
    panelPos: defaultPanelPos(),
    memoText: `# Google Meet メモ (${todayStr})\n\n`,
    memoFileName: `MeetMemo_${todayStr}.md`,
    settings: {
      cropToFrame: true,
      stampTimestamp: true,
      appendImageToMemo: true,
      copyLinkOnCapture: false,
      downloadSubfolder: 'MeetSnapMemo'
    },
    dirHandle: null,
    dirPermission: 'none', // 'none' | 'prompt' | 'granted' | 'denied'
    isCapturing: false,
    sessionStart: Date.now()
  };

  async function loadPersistedState() {
    try {
      const stored = await chrome.storage.local.get([
        'frameVisible',
        'panelVisible',
        'panelMinimized',
        'frameRect',
        'panelPos',
        'settings',
        'memoFileName',
        MEMO_STORAGE_KEY
      ]);
      if (typeof stored.frameVisible === 'boolean') state.frameVisible = stored.frameVisible;
      if (typeof stored.panelVisible === 'boolean') state.panelVisible = stored.panelVisible;
      if (typeof stored.panelMinimized === 'boolean') state.panelMinimized = stored.panelMinimized;
      if (stored.frameRect) state.frameRect = clampFrameRect(stored.frameRect);
      if (stored.panelPos) state.panelPos = clampPanelPos(stored.panelPos);
      if (stored.settings) state.settings = { ...state.settings, ...stored.settings };
      if (typeof stored.memoFileName === 'string' && stored.memoFileName.trim()) {
        state.memoFileName = stored.memoFileName;
      }
      if (typeof stored[MEMO_STORAGE_KEY] === 'string') {
        state.memoText = stored[MEMO_STORAGE_KEY];
      }
    } catch (err) {
      console.warn('Meet Snap Memo: failed to load storage state', err);
    }

    try {
      const handle = await loadDirHandleFromDB();
      if (handle) {
        state.dirHandle = handle;
        state.dirPermission = await handle.queryPermission({ mode: 'readwrite' });
      }
    } catch (err) {
      console.warn('Meet Snap Memo: failed to load directory handle', err);
    }
  }

  function persistLayoutAndSettings() {
    chrome.storage.local.set({
      frameVisible: state.frameVisible,
      panelVisible: state.panelVisible,
      panelMinimized: state.panelMinimized,
      frameRect: state.frameRect,
      panelPos: state.panelPos,
      settings: state.settings,
      memoFileName: state.memoFileName
    }).catch(() => {});
  }

  function persistMemoDraft() {
    chrome.storage.local.set({
      [MEMO_STORAGE_KEY]: state.memoText
    }).catch(() => {});
  }

  function clampFrameRect(rect) {
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const width = Math.max(140, Math.min(rect.width, vw - 16));
    const height = Math.max(100, Math.min(rect.height, vh - 40));
    const left = Math.max(8, Math.min(rect.left, vw - width - 8));
    const top = Math.max(32, Math.min(rect.top, vh - height - 8));
    return { left, top, width, height };
  }

  function clampPanelPos(pos) {
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    return {
      left: Math.max(8, Math.min(pos.left, vw - 220)),
      top: Math.max(8, Math.min(pos.top, vh - 60))
    };
  }

  // =========================================================================
  // Shadow DOM Overlay UI
  // =========================================================================
  const host = document.createElement('div');
  host.id = 'meet-snap-memo-root';
  host.style.cssText = 'position:fixed;inset:0;z-index:2147483645;pointer-events:none;';
  const shadow = host.attachShadow({ mode: 'open' });

  shadow.innerHTML = `
    <style>
      :host {
        all: initial;
        font-family: "Segoe UI", "Hiragino Sans", "Yu Gothic UI", system-ui, sans-serif;
        color: #f1f5f9;
      }
      * {
        box-sizing: border-box;
      }

      /* Capture Frame */
      .msm-frame {
        position: fixed;
        pointer-events: none;
        border: 2.5px dashed #38bdf8;
        box-shadow: 0 0 0 1px rgba(15, 23, 42, 0.75), inset 0 0 0 1px rgba(15, 23, 42, 0.75);
        border-radius: 6px;
        transition: border-color 0.15s ease;
      }
      .msm-frame.hidden {
        display: none;
      }
      .msm-frame-bar {
        position: absolute;
        top: -28px;
        left: 0;
        height: 26px;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 0 8px;
        background: rgba(15, 23, 42, 0.92);
        border: 1px solid rgba(56, 189, 248, 0.65);
        border-radius: 6px 6px 0 0;
        color: #e0f2fe;
        font-size: 11px;
        font-weight: 600;
        cursor: move;
        pointer-events: auto;
        user-select: none;
        white-space: nowrap;
        backdrop-filter: blur(6px);
      }
      .msm-frame-quick-shot {
        background: #0284c7;
        color: #ffffff;
        border: none;
        border-radius: 4px;
        padding: 2px 7px;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
        line-height: 1.3;
      }
      .msm-frame-quick-shot:hover {
        background: #0ea5e9;
      }

      /* 8 Resize Handles */
      .msm-handle {
        position: absolute;
        pointer-events: auto;
        background: transparent;
      }
      .msm-handle-n  { top: -6px; left: 10px; right: 10px; height: 10px; cursor: ns-resize; }
      .msm-handle-s  { bottom: -6px; left: 10px; right: 10px; height: 10px; cursor: ns-resize; }
      .msm-handle-w  { left: -6px; top: 10px; bottom: 10px; width: 10px; cursor: ew-resize; }
      .msm-handle-e  { right: -6px; top: 10px; bottom: 10px; width: 10px; cursor: ew-resize; }
      .msm-handle-nw, .msm-handle-ne, .msm-handle-sw, .msm-handle-se {
        width: 12px;
        height: 12px;
        background: #38bdf8;
        border: 2px solid #0f172a;
        border-radius: 50%;
      }
      .msm-handle-nw { top: -6px; left: -6px; cursor: nwse-resize; }
      .msm-handle-ne { top: -6px; right: -6px; cursor: nesw-resize; }
      .msm-handle-sw { bottom: -6px; left: -6px; cursor: nesw-resize; }
      .msm-handle-se { bottom: -6px; right: -6px; cursor: nwse-resize; }

      /* Floating Panel */
      .msm-panel {
        position: fixed;
        width: 336px;
        background: rgba(15, 23, 42, 0.94);
        border: 1px solid rgba(148, 163, 184, 0.3);
        border-radius: 12px;
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
        pointer-events: auto;
        backdrop-filter: blur(10px);
        overflow: hidden;
        font-size: 12px;
      }
      .msm-panel.hidden {
        display: none;
      }
      .msm-panel.minimized .msm-panel-body {
        display: none;
      }
      .msm-panel.minimized {
        width: 240px;
      }

      .msm-panel-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 9px 11px;
        background: linear-gradient(135deg, rgba(14, 165, 233, 0.25), rgba(37, 99, 235, 0.22));
        border-bottom: 1px solid rgba(148, 163, 184, 0.2);
        cursor: move;
        user-select: none;
      }
      .msm-title-wrap {
        display: flex;
        align-items: center;
        gap: 6px;
        font-weight: 700;
        font-size: 13px;
        color: #f8fafc;
      }
      .msm-timer {
        font-size: 11px;
        font-weight: 600;
        color: #7dd3fc;
        background: rgba(15, 23, 42, 0.6);
        padding: 1px 6px;
        border-radius: 999px;
      }
      .msm-header-actions {
        display: flex;
        align-items: center;
        gap: 4px;
      }
      .msm-icon-btn {
        background: rgba(255, 255, 255, 0.08);
        color: #e2e8f0;
        border: 1px solid rgba(148, 163, 184, 0.25);
        border-radius: 6px;
        padding: 3px 7px;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
        transition: background 0.15s;
      }
      .msm-icon-btn:hover {
        background: rgba(255, 255, 255, 0.16);
      }
      .msm-icon-btn.active {
        background: rgba(56, 189, 248, 0.25);
        border-color: #38bdf8;
        color: #bae6fd;
      }

      .msm-panel-body {
        padding: 10px 11px 11px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }

      /* Folder Bar */
      .msm-folder-box {
        background: rgba(30, 41, 59, 0.8);
        border: 1px solid rgba(148, 163, 184, 0.22);
        border-radius: 8px;
        padding: 7px 8px;
        display: flex;
        flex-direction: column;
        gap: 5px;
      }
      .msm-folder-status {
        font-size: 11px;
        color: #cbd5e1;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
      }
      .msm-folder-path {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        flex: 1;
      }
      .msm-badge-ok { color: #4ade80; font-weight: 600; }
      .msm-badge-warn { color: #fbbf24; font-weight: 600; }
      .msm-badge-dl { color: #94a3b8; }

      .msm-folder-actions {
        display: flex;
        gap: 5px;
      }
      .msm-btn-sm {
        background: rgba(51, 65, 85, 0.9);
        color: #e2e8f0;
        border: 1px solid rgba(148, 163, 184, 0.3);
        border-radius: 6px;
        padding: 4px 8px;
        font-size: 11px;
        cursor: pointer;
        font-weight: 600;
      }
      .msm-btn-sm:hover {
        background: rgba(71, 85, 105, 0.95);
      }
      .msm-btn-warn {
        background: rgba(217, 119, 6, 0.28);
        border-color: rgba(251, 191, 36, 0.55);
        color: #fde68a;
      }

      /* Filename Row */
      .msm-file-row {
        display: flex;
        align-items: center;
        gap: 5px;
      }
      .msm-input {
        flex: 1;
        min-width: 0;
        background: rgba(2, 6, 23, 0.7);
        border: 1px solid rgba(148, 163, 184, 0.3);
        border-radius: 6px;
        color: #f8fafc;
        padding: 5px 8px;
        font-size: 11.5px;
        outline: none;
      }
      .msm-input:focus {
        border-color: #38bdf8;
      }

      /* Memo Area */
      .msm-memo {
        width: 100%;
        min-height: 120px;
        max-height: 240px;
        resize: vertical;
        background: rgba(2, 6, 23, 0.75);
        border: 1px solid rgba(148, 163, 184, 0.3);
        border-radius: 8px;
        color: #f8fafc;
        padding: 8px;
        font-size: 12px;
        line-height: 1.45;
        font-family: "Consolas", "Meiryo", monospace;
        outline: none;
      }
      .msm-memo:focus {
        border-color: #38bdf8;
      }

      .msm-memo-tools {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
      }
      .msm-save-state {
        font-size: 10.5px;
        color: #94a3b8;
      }

      /* Primary Action Button */
      .msm-shot-btn {
        width: 100%;
        padding: 10px 12px;
        border: none;
        border-radius: 9px;
        background: linear-gradient(135deg, #0ea5e9, #2563eb);
        color: #ffffff;
        font-size: 13px;
        font-weight: 700;
        cursor: pointer;
        box-shadow: 0 4px 14px rgba(14, 165, 233, 0.35);
        transition: transform 0.08s ease, filter 0.15s ease;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
      }
      .msm-shot-btn:hover {
        filter: brightness(1.08);
      }
      .msm-shot-btn:active {
        transform: scale(0.98);
      }
      .msm-shot-btn:disabled {
        opacity: 0.6;
        cursor: wait;
      }
      .msm-shortcut-hint {
        font-size: 10px;
        opacity: 0.85;
        font-weight: 500;
      }

      /* Settings */
      details.msm-settings {
        background: rgba(30, 41, 59, 0.55);
        border-radius: 7px;
        padding: 5px 8px;
        font-size: 11px;
      }
      details.msm-settings summary {
        cursor: pointer;
        color: #cbd5e1;
        font-weight: 600;
        user-select: none;
      }
      .msm-settings-list {
        margin-top: 6px;
        display: flex;
        flex-direction: column;
        gap: 5px;
      }
      .msm-check {
        display: flex;
        align-items: center;
        gap: 6px;
        color: #e2e8f0;
        cursor: pointer;
      }

      /* Toast & Preview */
      .msm-toast {
        display: none;
        background: rgba(16, 185, 129, 0.18);
        border: 1px solid rgba(52, 211, 153, 0.5);
        border-radius: 7px;
        padding: 6px 8px;
        font-size: 11px;
        color: #d1fae5;
        align-items: center;
        gap: 8px;
      }
      .msm-toast.show {
        display: flex;
      }
      .msm-toast.error {
        background: rgba(239, 68, 68, 0.2);
        border-color: rgba(248, 113, 113, 0.6);
        color: #fecaca;
      }
      .msm-toast-thumb {
        width: 44px;
        height: 28px;
        object-fit: cover;
        border-radius: 4px;
        border: 1px solid rgba(255, 255, 255, 0.25);
        flex-shrink: 0;
      }
      .msm-toast-text {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
    </style>

    <!-- Capture Frame -->
    <div id="msm-frame" class="msm-frame">
      <div id="msm-frame-bar" class="msm-frame-bar">
        <span id="msm-frame-label">📸 キャプチャ枠</span>
        <button id="msm-quick-shot" class="msm-frame-quick-shot" title="この枠内をすぐ撮影して保存">撮る</button>
      </div>
      <div class="msm-handle msm-handle-n" data-dir="n"></div>
      <div class="msm-handle msm-handle-s" data-dir="s"></div>
      <div class="msm-handle msm-handle-w" data-dir="w"></div>
      <div class="msm-handle msm-handle-e" data-dir="e"></div>
      <div class="msm-handle msm-handle-nw" data-dir="nw"></div>
      <div class="msm-handle msm-handle-ne" data-dir="ne"></div>
      <div class="msm-handle msm-handle-sw" data-dir="sw"></div>
      <div class="msm-handle msm-handle-se" data-dir="se"></div>
    </div>

    <!-- Floating Control & Memo Panel -->
    <div id="msm-panel" class="msm-panel">
      <div id="msm-panel-header" class="msm-panel-header">
        <div class="msm-title-wrap">
          <span>📸 Meet Snap Memo</span>
          <span id="msm-timer" class="msm-timer">00:00</span>
        </div>
        <div class="msm-header-actions">
          <button id="msm-toggle-frame" class="msm-icon-btn active" title="キャプチャ枠の表示/非表示">枠ON</button>
          <button id="msm-minimize-btn" class="msm-icon-btn" title="パネルを折りたたむ">－</button>
        </div>
      </div>

      <div class="msm-panel-body">
        <div class="msm-folder-box">
          <div class="msm-folder-status">
            <span id="msm-folder-path" class="msm-folder-path">保存先: 確認中...</span>
          </div>
          <div class="msm-folder-actions">
            <button id="msm-pick-dir" class="msm-btn-sm" style="flex:1;">📁 メモ保存フォルダを指定</button>
            <button id="msm-reauth-dir" class="msm-btn-sm msm-btn-warn" style="display:none;">🔓 再接続</button>
            <button id="msm-clear-dir" class="msm-btn-sm" title="Chromeダウンロードフォルダ保存に戻す" style="display:none;">解除</button>
          </div>
        </div>

        <div class="msm-file-row">
          <span title="メモファイル名">📝</span>
          <input id="msm-memo-filename" class="msm-input" type="text" placeholder="MeetMemo_YYYY-MM-DD.md" />
          <button id="msm-load-memo-file" class="msm-btn-sm" title="指定フォルダの同名メモを読み込む">読込</button>
        </div>

        <textarea id="msm-memo-text" class="msm-memo" placeholder="ここに会議メモを入力...&#10;スクショを撮ると、同じ場所に時刻付き画像とメモが保存されます。"></textarea>

        <div class="msm-memo-tools">
          <div style="display:flex;gap:5px;">
            <button id="msm-insert-time" class="msm-btn-sm">🕒 時刻挿入</button>
            <button id="msm-save-memo" class="msm-btn-sm">💾 メモ保存</button>
          </div>
          <span id="msm-save-state" class="msm-save-state">自動バックアップ中</span>
        </div>

        <button id="msm-shot-btn" class="msm-shot-btn">
          <span>📸 ワンボタン スクショ＆保存</span>
          <span class="msm-shortcut-hint">(Alt+Shift+S)</span>
        </button>

        <details class="msm-settings">
          <summary>⚙️ 撮影・保存オプション</summary>
          <div class="msm-settings-list">
            <label class="msm-check">
              <input id="opt-crop" type="checkbox" />
              <span>枠の範囲だけ切り抜く（OFFで画面全体）</span>
            </label>
            <label class="msm-check">
              <input id="opt-stamp" type="checkbox" />
              <span>画像の右下に撮影日時を焼き込む</span>
            </label>
            <label class="msm-check">
              <input id="opt-append" type="checkbox" />
              <span>メモに時刻と画像リンクを自動追記</span>
            </label>
            <label class="msm-check">
              <input id="opt-copy" type="checkbox" />
              <span>撮影後に画像リンクをコピーする</span>
            </label>
          </div>
        </details>

        <div id="msm-toast" class="msm-toast">
          <img id="msm-toast-thumb" class="msm-toast-thumb" alt="" style="display:none;" />
          <span id="msm-toast-text" class="msm-toast-text"></span>
          <button id="msm-toast-copy" class="msm-btn-sm" style="display:none;">コピー</button>
        </div>
      </div>
    </div>
  `;

  // =========================================================================
  // DOM References inside Shadow Root
  // =========================================================================
  const $ = (id) => shadow.getElementById(id);
  const frameEl = $('msm-frame');
  const frameBarEl = $('msm-frame-bar');
  const frameLabelEl = $('msm-frame-label');
  const quickShotBtn = $('msm-quick-shot');
  const panelEl = $('msm-panel');
  const panelHeaderEl = $('msm-panel-header');
  const timerEl = $('msm-timer');
  const toggleFrameBtn = $('msm-toggle-frame');
  const minimizeBtn = $('msm-minimize-btn');
  const folderPathEl = $('msm-folder-path');
  const pickDirBtn = $('msm-pick-dir');
  const reauthDirBtn = $('msm-reauth-dir');
  const clearDirBtn = $('msm-clear-dir');
  const memoFileInput = $('msm-memo-filename');
  const loadMemoFileBtn = $('msm-load-memo-file');
  const memoTextarea = $('msm-memo-text');
  const insertTimeBtn = $('msm-insert-time');
  const saveMemoBtn = $('msm-save-memo');
  const saveStateEl = $('msm-save-state');
  const shotBtn = $('msm-shot-btn');
  const optCrop = $('opt-crop');
  const optStamp = $('opt-stamp');
  const optAppend = $('opt-append');
  const optCopy = $('opt-copy');
  const toastEl = $('msm-toast');
  const toastThumbEl = $('msm-toast-thumb');
  const toastTextEl = $('msm-toast-text');
  const toastCopyBtn = $('msm-toast-copy');

  let toastTimer = null;
  let lastImageMarkdown = '';
  let memoAutoSaveTimer = null;
  let folderFileChecked = false;

  // =========================================================================
  // UI Rendering
  // =========================================================================
  function renderFrame() {
    const r = state.frameRect;
    frameEl.style.left = `${r.left}px`;
    frameEl.style.top = `${r.top}px`;
    frameEl.style.width = `${r.width}px`;
    frameEl.style.height = `${r.height}px`;
    frameEl.classList.toggle('hidden', !state.frameVisible || !state.panelVisible);
    frameLabelEl.textContent = `📸 枠 (${Math.round(r.width)}×${Math.round(r.height)})`;

    toggleFrameBtn.classList.toggle('active', state.frameVisible);
    toggleFrameBtn.textContent = state.frameVisible ? '枠ON' : '枠OFF';
  }

  function renderPanel() {
    panelEl.style.left = `${state.panelPos.left}px`;
    panelEl.style.top = `${state.panelPos.top}px`;
    panelEl.classList.toggle('hidden', !state.panelVisible);
    panelEl.classList.toggle('minimized', state.panelMinimized);
    minimizeBtn.textContent = state.panelMinimized ? '□' : '－';
  }

  function renderFolderStatus() {
    if (state.dirHandle) {
      const name = state.dirHandle.name || '選択フォルダ';
      if (state.dirPermission === 'granted') {
        folderPathEl.innerHTML = `<span class="msm-badge-ok">● 保存先:</span> ${escapeHtml(name)} (同フォルダ保存)`;
        reauthDirBtn.style.display = 'none';
        clearDirBtn.style.display = 'inline-block';
      } else {
        folderPathEl.innerHTML = `<span class="msm-badge-warn">● 要再接続:</span> ${escapeHtml(name)}`;
        reauthDirBtn.style.display = 'inline-block';
        clearDirBtn.style.display = 'inline-block';
      }
    } else {
      const sub = state.settings.downloadSubfolder;
      folderPathEl.innerHTML = `<span class="msm-badge-dl">📁 Downloads/${escapeHtml(sub)}/${todayStr}/</span>`;
      reauthDirBtn.style.display = 'none';
      clearDirBtn.style.display = 'none';
    }
  }

  function renderSettingsAndMemo() {
    memoFileInput.value = state.memoFileName;
    memoTextarea.value = state.memoText;
    optCrop.checked = !!state.settings.cropToFrame;
    optStamp.checked = !!state.settings.stampTimestamp;
    optAppend.checked = !!state.settings.appendImageToMemo;
    optCopy.checked = !!state.settings.copyLinkOnCapture;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function showToast(message, options = {}) {
    const { isError = false, thumbUrl = '', copyText = '', duration = 4500 } = options;
    if (toastTimer) clearTimeout(toastTimer);
    toastEl.classList.toggle('error', isError);
    toastEl.classList.add('show');
    toastTextEl.textContent = message;

    if (thumbUrl) {
      toastThumbEl.src = thumbUrl;
      toastThumbEl.style.display = 'block';
    } else {
      toastThumbEl.style.display = 'none';
    }

    if (copyText) {
      lastImageMarkdown = copyText;
      toastCopyBtn.style.display = 'inline-block';
    } else {
      toastCopyBtn.style.display = 'none';
    }

    toastTimer = setTimeout(() => {
      toastEl.classList.remove('show');
    }, duration);
  }

  // =========================================================================
  // Dragging & Resizing Interactions
  // =========================================================================
  function startPointerSession(onMove, onEnd) {
    const moveHandler = (e) => {
      e.preventDefault();
      onMove(e);
    };
    const upHandler = (e) => {
      window.removeEventListener('pointermove', moveHandler, true);
      window.removeEventListener('pointerup', upHandler, true);
      if (onEnd) onEnd(e);
    };
    window.addEventListener('pointermove', moveHandler, true);
    window.addEventListener('pointerup', upHandler, true);
  }

  // Drag Frame
  frameBarEl.addEventListener('pointerdown', (e) => {
    if (e.target === quickShotBtn) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { ...state.frameRect };
    startPointerSession(
      (ev) => {
        state.frameRect = clampFrameRect({
          ...orig,
          left: orig.left + (ev.clientX - startX),
          top: orig.top + (ev.clientY - startY)
        });
        renderFrame();
      },
      () => persistLayoutAndSettings()
    );
  });

  // Resize Frame (8 directions)
  shadow.querySelectorAll('.msm-handle').forEach((handleEl) => {
    handleEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const dir = handleEl.dataset.dir;
      const startX = e.clientX;
      const startY = e.clientY;
      const orig = { ...state.frameRect };
      const minW = 140;
      const minH = 100;

      startPointerSession(
        (ev) => {
          const dx = ev.clientX - startX;
          const dy = ev.clientY - startY;
          let { left, top, width, height } = orig;

          if (dir.includes('e')) width = Math.max(minW, orig.width + dx);
          if (dir.includes('s')) height = Math.max(minH, orig.height + dy);
          if (dir.includes('w')) {
            const nextW = Math.max(minW, orig.width - dx);
            left = orig.left + (orig.width - nextW);
            width = nextW;
          }
          if (dir.includes('n')) {
            const nextH = Math.max(minH, orig.height - dy);
            top = orig.top + (orig.height - nextH);
            height = nextH;
          }

          state.frameRect = clampFrameRect({ left, top, width, height });
          renderFrame();
        },
        () => persistLayoutAndSettings()
      );
    });
  });

  // Drag Panel
  panelHeaderEl.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { ...state.panelPos };
    startPointerSession(
      (ev) => {
        state.panelPos = clampPanelPos({
          left: orig.left + (ev.clientX - startX),
          top: orig.top + (ev.clientY - startY)
        });
        renderPanel();
      },
      () => persistLayoutAndSettings()
    );
  });

  window.addEventListener('resize', () => {
    state.frameRect = clampFrameRect(state.frameRect);
    state.panelPos = clampPanelPos(state.panelPos);
    renderFrame();
    renderPanel();
  });

  // =========================================================================
  // File System Access & Download Saving
  // =========================================================================
  async function ensureDirectoryWritePermission(fromUserGesture) {
    if (!state.dirHandle) return false;
    try {
      let perm = await state.dirHandle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted' && fromUserGesture) {
        perm = await state.dirHandle.requestPermission({ mode: 'readwrite' });
      }
      state.dirPermission = perm;
      renderFolderStatus();
      return perm === 'granted';
    } catch (err) {
      console.warn('Meet Snap Memo permission check error:', err);
      state.dirPermission = 'denied';
      renderFolderStatus();
      return false;
    }
  }

  async function writeBlobToDirectory(dirHandle, filename, blobOrText) {
    const fileHandle = await dirHandle.getFileHandle(filename, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(blobOrText);
    await writable.close();
  }

  async function readExistingMemoFromDirectory(dirHandle, filename) {
    try {
      const fileHandle = await dirHandle.getFileHandle(filename, { create: false });
      const file = await fileHandle.getFile();
      return await file.text();
    } catch {
      return null;
    }
  }

  function downloadViaChrome(dataUrl, filename, conflictAction = 'uniquify') {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(
        {
          type: 'DOWNLOAD_FILE',
          dataUrl,
          filename,
          conflictAction
        },
        (res) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          if (!res || !res.ok) {
            reject(new Error((res && res.error) || 'ダウンロードに失敗しました'));
            return;
          }
          resolve(res.downloadId);
        }
      );
    });
  }

  async function saveMemoContent(fromUserGesture = false, silent = false) {
    const fileName = sanitizeFileName(state.memoFileName, `MeetMemo_${todayStr}.md`);
    state.memoFileName = fileName;
    persistMemoDraft();

    if (state.dirHandle) {
      const ok = await ensureDirectoryWritePermission(fromUserGesture);
      if (ok) {
        try {
          await writeBlobToDirectory(state.dirHandle, fileName, state.memoText);
          folderFileChecked = true;
          saveStateEl.textContent = `保存済 (${formatDateParts().timeStr})`;
          if (!silent) showToast(`メモを保存しました: ${state.dirHandle.name}/${fileName}`);
          return true;
        } catch (err) {
          saveStateEl.textContent = 'フォルダ書込失敗';
          if (!silent) showToast(`メモ保存エラー: ${err.message}`, { isError: true });
          return false;
        }
      } else if (!silent) {
        showToast('フォルダの書き込み許可が必要です。「🔓 再接続」を押してください。', { isError: true });
        return false;
      }
      return false;
    }

    // Fallback: Chrome Downloads folder
    try {
      const sub = sanitizeFileName(state.settings.downloadSubfolder, 'MeetSnapMemo');
      const { dateStr, timeStr } = formatDateParts();
      const targetPath = `${sub}/${dateStr}/${fileName}`;
      const textUrl = 'data:text/markdown;charset=utf-8,' + encodeURIComponent(state.memoText);
      await downloadViaChrome(textUrl, targetPath, 'overwrite');
      saveStateEl.textContent = `DL保存済 (${timeStr})`;
      if (!silent) showToast(`メモを保存しました: Downloads/${targetPath}`);
      return true;
    } catch (err) {
      saveStateEl.textContent = '保存エラー';
      if (!silent) showToast(`メモ保存エラー: ${err.message}`, { isError: true });
      return false;
    }
  }

  async function loadMemoFromCurrentFolder(fromUserGesture = true, onlyIfEmpty = false) {
    if (!state.dirHandle) {
      if (!onlyIfEmpty) showToast('先に保存先フォルダを選択してください', { isError: true });
      return;
    }
    const ok = await ensureDirectoryWritePermission(fromUserGesture);
    if (!ok) return;

    const fileName = sanitizeFileName(state.memoFileName, `MeetMemo_${todayStr}.md`);
    const existing = await readExistingMemoFromDirectory(state.dirHandle, fileName);
    if (existing !== null) {
      const defaultHeader = `# Google Meet メモ (${todayStr})\n\n`;
      if (!onlyIfEmpty || state.memoText.trim() === '' || state.memoText === defaultHeader) {
        state.memoText = existing;
        memoTextarea.value = existing;
        persistMemoDraft();
        saveStateEl.textContent = '既存メモ読込済';
        if (!onlyIfEmpty) showToast(`読み込みました: ${fileName}`);
      }
      folderFileChecked = true;
    } else if (!onlyIfEmpty) {
      showToast(`新規ファイルとして保存されます: ${fileName}`);
    }
  }

  // =========================================================================
  // Screenshot Capture & Crop
  // =========================================================================
  function captureVisibleTab() {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type: 'CAPTURE_VISIBLE_TAB' }, (res) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (!res || !res.ok) {
          reject(new Error((res && res.error) || '画面キャプチャに失敗しました'));
          return;
        }
        resolve(res.dataUrl);
      });
    });
  }

  function loadImage(dataUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('画像の読み込みに失敗しました'));
      img.src = dataUrl;
    });
  }

  function canvasToBlob(canvas) {
    return new Promise((resolve) => {
      canvas.toBlob((blob) => resolve(blob), 'image/png');
    });
  }

  async function renderCroppedSnapshot(rawDataUrl, cropRect, stampText) {
    const img = await loadImage(rawDataUrl);
    const dpr = window.devicePixelRatio || 1;

    let sx = 0;
    let sy = 0;
    let sw = img.width;
    let sh = img.height;

    if (cropRect) {
      sx = Math.max(0, Math.min(img.width - 1, Math.round(cropRect.left * dpr)));
      sy = Math.max(0, Math.min(img.height - 1, Math.round(cropRect.top * dpr)));
      sw = Math.max(1, Math.min(img.width - sx, Math.round(cropRect.width * dpr)));
      sh = Math.max(1, Math.min(img.height - sy, Math.round(cropRect.height * dpr)));
    }

    const canvas = document.createElement('canvas');
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);

    if (stampText) {
      const fontSize = Math.max(13, Math.min(28, Math.round(Math.min(sw, sh) * 0.032)));
      ctx.font = `600 ${fontSize}px "Segoe UI", "Meiryo", sans-serif`;
      const textWidth = ctx.measureText(stampText).width;
      const padX = Math.round(fontSize * 0.65);
      const padY = Math.round(fontSize * 0.38);
      const boxW = textWidth + padX * 2;
      const boxH = fontSize + padY * 2;
      const margin = Math.max(8, Math.round(fontSize * 0.6));
      const bx = Math.max(margin, sw - boxW - margin);
      const by = Math.max(margin, sh - boxH - margin);

      ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
      ctx.beginPath();
      if (ctx.roundRect) {
        ctx.roundRect(bx, by, boxW, boxH, 6);
      } else {
        ctx.rect(bx, by, boxW, boxH);
      }
      ctx.fill();

      ctx.fillStyle = '#f8fafc';
      ctx.textBaseline = 'middle';
      ctx.fillText(stampText, bx + padX, by + boxH / 2 + 1);
    }

    const dataUrl = canvas.toDataURL('image/png');
    const blob = await canvasToBlob(canvas);
    return { dataUrl, blob };
  }

  async function takeSnapshot(fromUserGesture = true) {
    if (state.isCapturing) return;
    state.isCapturing = true;
    shotBtn.disabled = true;
    quickShotBtn.disabled = true;

    try {
      // Request folder permission while still inside user gesture and before hiding UI
      let useDirectory = false;
      if (state.dirHandle) {
        useDirectory = await ensureDirectoryWritePermission(fromUserGesture);
        if (useDirectory && !folderFileChecked) {
          await loadMemoFromCurrentFolder(false, true);
        }
      }

      const shouldCrop = state.settings.cropToFrame && state.frameVisible;
      const cropRect = shouldCrop ? frameEl.getBoundingClientRect() : null;

      // Temporarily hide overlay so frame & panel do not appear in screenshot
      host.style.visibility = 'hidden';
      let rawDataUrl;
      try {
        await nextAnimationFrames(2);
        rawDataUrl = await captureVisibleTab();
      } finally {
        host.style.visibility = 'visible';
      }

      const { dateStr, timeStr, stampStr, fileStamp } = formatDateParts();
      const imageFileName = `${fileStamp}_meet.png`;
      const memoFileName = sanitizeFileName(state.memoFileName, `MeetMemo_${todayStr}.md`);
      state.memoFileName = memoFileName;

      const { dataUrl, blob } = await renderCroppedSnapshot(
        rawDataUrl,
        cropRect,
        state.settings.stampTimestamp ? stampStr : ''
      );

      const mdLink = `![${timeStr}](${imageFileName})`;
      if (state.settings.appendImageToMemo) {
        const current = memoTextarea.value;
        const sep = current.length === 0 || current.endsWith('\n') ? '' : '\n';
        const nextText = `${current}${sep}- [${timeStr}] 📸 ${mdLink}\n`;
        state.memoText = nextText;
        memoTextarea.value = nextText;
        memoTextarea.scrollTop = memoTextarea.scrollHeight;
        persistMemoDraft();
      }

      if (useDirectory && state.dirHandle) {
        await writeBlobToDirectory(state.dirHandle, imageFileName, blob);
        await writeBlobToDirectory(state.dirHandle, memoFileName, state.memoText);
        saveStateEl.textContent = `保存済 (${timeStr})`;
        showToast(`保存: ${state.dirHandle.name}/${imageFileName}`, {
          thumbUrl: dataUrl,
          copyText: mdLink
        });
      } else {
        const sub = sanitizeFileName(state.settings.downloadSubfolder, 'MeetSnapMemo');
        const imgPath = `${sub}/${dateStr}/${imageFileName}`;
        const memoPath = `${sub}/${dateStr}/${memoFileName}`;
        const textUrl = 'data:text/markdown;charset=utf-8,' + encodeURIComponent(state.memoText);
        await downloadViaChrome(dataUrl, imgPath, 'uniquify');
        await downloadViaChrome(textUrl, memoPath, 'overwrite');
        saveStateEl.textContent = `DL保存済 (${timeStr})`;
        const note = state.dirHandle ? '※フォルダ未再接続のためDL保存' : `保存: Downloads/${imgPath}`;
        showToast(note, {
          thumbUrl: dataUrl,
          copyText: mdLink
        });
      }

      if (state.settings.copyLinkOnCapture) {
        navigator.clipboard.writeText(mdLink).catch(() => {});
      }
    } catch (err) {
      console.error('Meet Snap Memo snapshot error:', err);
      showToast(`保存に失敗しました: ${err.message}`, { isError: true });
    } finally {
      state.isCapturing = false;
      shotBtn.disabled = false;
      quickShotBtn.disabled = false;
    }
  }

  // =========================================================================
  // Event Bindings
  // =========================================================================
  toggleFrameBtn.addEventListener('click', () => {
    state.frameVisible = !state.frameVisible;
    renderFrame();
    persistLayoutAndSettings();
  });

  minimizeBtn.addEventListener('click', () => {
    state.panelMinimized = !state.panelMinimized;
    renderPanel();
    persistLayoutAndSettings();
  });

  pickDirBtn.addEventListener('click', async () => {
    if (typeof window.showDirectoryPicker !== 'function') {
      showToast('このブラウザ環境ではフォルダ選択が利用できないため、Downloadsフォルダに保存されます。', { isError: true });
      return;
    }
    try {
      const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
      state.dirHandle = handle;
      state.dirPermission = 'granted';
      folderFileChecked = false;
      await saveDirHandleToDB(handle);
      renderFolderStatus();
      await loadMemoFromCurrentFolder(false, true);
      showToast(`保存先を設定しました: ${handle.name}`);
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      showToast(`フォルダ選択エラー: ${err.message}`, { isError: true });
    }
  });

  reauthDirBtn.addEventListener('click', async () => {
    const ok = await ensureDirectoryWritePermission(true);
    if (ok) {
      await loadMemoFromCurrentFolder(false, true);
      showToast(`フォルダ再接続完了: ${state.dirHandle.name}`);
    }
  });

  clearDirBtn.addEventListener('click', async () => {
    state.dirHandle = null;
    state.dirPermission = 'none';
    folderFileChecked = false;
    await clearDirHandleFromDB();
    renderFolderStatus();
    showToast('Downloadsフォルダ保存に切り替えました');
  });

  memoFileInput.addEventListener('change', () => {
    state.memoFileName = sanitizeFileName(memoFileInput.value, `MeetMemo_${todayStr}.md`);
    memoFileInput.value = state.memoFileName;
    folderFileChecked = false;
    persistLayoutAndSettings();
  });

  loadMemoFileBtn.addEventListener('click', () => {
    loadMemoFromCurrentFolder(true, false);
  });

  memoTextarea.addEventListener('input', () => {
    state.memoText = memoTextarea.value;
    persistMemoDraft();
    saveStateEl.textContent = '編集中...';

    if (memoAutoSaveTimer) clearTimeout(memoAutoSaveTimer);
    memoAutoSaveTimer = setTimeout(() => {
      // Only auto-write directly to disk when a local directory handle is already granted
      if (state.dirHandle && state.dirPermission === 'granted') {
        saveMemoContent(false, true);
      } else {
        saveStateEl.textContent = '自動バックアップ済';
      }
    }, 1500);
  });

  insertTimeBtn.addEventListener('click', () => {
    const { timeStr } = formatDateParts();
    const stamp = `[${timeStr}] `;
    const start = memoTextarea.selectionStart ?? memoTextarea.value.length;
    const end = memoTextarea.selectionEnd ?? memoTextarea.value.length;
    const val = memoTextarea.value;
    memoTextarea.value = val.slice(0, start) + stamp + val.slice(end);
    memoTextarea.selectionStart = memoTextarea.selectionEnd = start + stamp.length;
    memoTextarea.focus();
    state.memoText = memoTextarea.value;
    persistMemoDraft();
  });

  saveMemoBtn.addEventListener('click', () => {
    saveMemoContent(true, false);
  });

  shotBtn.addEventListener('click', () => takeSnapshot(true));
  quickShotBtn.addEventListener('click', () => takeSnapshot(true));

  toastCopyBtn.addEventListener('click', () => {
    if (!lastImageMarkdown) return;
    navigator.clipboard.writeText(lastImageMarkdown).then(() => {
      toastCopyBtn.textContent = '済!';
      setTimeout(() => {
        toastCopyBtn.textContent = 'コピー';
      }, 1500);
    }).catch(() => {});
  });

  optCrop.addEventListener('change', () => {
    state.settings.cropToFrame = optCrop.checked;
    persistLayoutAndSettings();
  });
  optStamp.addEventListener('change', () => {
    state.settings.stampTimestamp = optStamp.checked;
    persistLayoutAndSettings();
  });
  optAppend.addEventListener('change', () => {
    state.settings.appendImageToMemo = optAppend.checked;
    persistLayoutAndSettings();
  });
  optCopy.addEventListener('change', () => {
    state.settings.copyLinkOnCapture = optCopy.checked;
    persistLayoutAndSettings();
  });

  // Session elapsed timer
  setInterval(() => {
    const elapsedSec = Math.floor((Date.now() - state.sessionStart) / 1000);
    const min = pad2(Math.floor(elapsedSec / 60));
    const sec = pad2(elapsedSec % 60);
    timerEl.textContent = `${min}:${sec}`;
  }, 1000);

  // =========================================================================
  // Messages from Background / Popup
  // =========================================================================
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return false;

    if (message.type === 'TRIGGER_SNAPSHOT') {
      takeSnapshot(false);
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'GET_STATE') {
      sendResponse({
        ok: true,
        frameVisible: state.frameVisible,
        panelVisible: state.panelVisible,
        panelMinimized: state.panelMinimized,
        dirName: state.dirHandle ? state.dirHandle.name : null,
        dirPermission: state.dirPermission,
        memoFileName: state.memoFileName,
        downloadSubfolder: state.settings.downloadSubfolder
      });
      return false;
    }

    if (message.type === 'TOGGLE_FRAME') {
      state.frameVisible = !state.frameVisible;
      if (state.frameVisible) state.panelVisible = true;
      renderFrame();
      renderPanel();
      persistLayoutAndSettings();
      sendResponse({ ok: true, frameVisible: state.frameVisible });
      return false;
    }

    if (message.type === 'TOGGLE_PANEL') {
      state.panelVisible = !state.panelVisible;
      renderFrame();
      renderPanel();
      persistLayoutAndSettings();
      sendResponse({ ok: true, panelVisible: state.panelVisible });
      return false;
    }

    if (message.type === 'RESET_LAYOUT') {
      state.frameRect = defaultFrameRect();
      state.panelPos = defaultPanelPos();
      state.frameVisible = true;
      state.panelVisible = true;
      state.panelMinimized = false;
      renderFrame();
      renderPanel();
      persistLayoutAndSettings();
      sendResponse({ ok: true });
      return false;
    }

    return false;
  });

  // =========================================================================
  // Bootstrap
  // =========================================================================
  async function init() {
    await loadPersistedState();
    renderFrame();
    renderPanel();
    renderFolderStatus();
    renderSettingsAndMemo();
    document.documentElement.appendChild(host);

    if (state.dirHandle && state.dirPermission === 'granted') {
      loadMemoFromCurrentFolder(false, true);
    }
  }

  init();
})();
