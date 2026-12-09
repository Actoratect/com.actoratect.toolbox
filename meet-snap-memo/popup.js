const statusEl = document.getElementById('status');
const btnShot = document.getElementById('btn-shot');
const btnToggleFrame = document.getElementById('btn-toggle-frame');
const btnTogglePanel = document.getElementById('btn-toggle-panel');
const btnResetLayout = document.getElementById('btn-reset-layout');

let activeMeetTabId = null;

function sendToTab(tabId, message) {
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, message, (res) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(res);
    });
  });
}

function setControlsEnabled(enabled) {
  btnShot.disabled = !enabled;
  btnToggleFrame.disabled = !enabled;
  btnTogglePanel.disabled = !enabled;
  btnResetLayout.disabled = !enabled;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function refresh() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id || !tab.url || !tab.url.startsWith('https://meet.google.com/')) {
      statusEl.textContent = '現在は Google Meet タブではありません。meet.google.com を開いてご利用ください。';
      setControlsEnabled(false);
      return;
    }

    activeMeetTabId = tab.id;
    const state = await sendToTab(tab.id, { type: 'GET_STATE' });
    setControlsEnabled(true);

    const saveDest = state.dirName
      ? `${state.dirName} (${state.dirPermission === 'granted' ? '接続済' : '要再接続'})`
      : `Downloads/${state.downloadSubfolder}/`;

    statusEl.innerHTML = [
      `<b>状態:</b> 稼働中`,
      `<b>キャプチャ枠:</b> ${state.frameVisible ? '表示中' : '非表示'}`,
      `<b>メモパネル:</b> ${state.panelVisible ? '表示中' : '非表示'}`,
      `<b>保存先:</b> ${escapeHtml(saveDest)}`,
      `<b>メモ:</b> ${escapeHtml(state.memoFileName)}`
    ].join('<br />');
  } catch (err) {
    statusEl.textContent = 'Meetタブと通信できませんでした。Meetページを再読み込みしてください。';
    setControlsEnabled(false);
  }
}

btnShot.addEventListener('click', async () => {
  if (!activeMeetTabId) return;
  await sendToTab(activeMeetTabId, { type: 'TRIGGER_SNAPSHOT' });
  window.close();
});

btnToggleFrame.addEventListener('click', async () => {
  if (!activeMeetTabId) return;
  await sendToTab(activeMeetTabId, { type: 'TOGGLE_FRAME' });
  refresh();
});

btnTogglePanel.addEventListener('click', async () => {
  if (!activeMeetTabId) return;
  await sendToTab(activeMeetTabId, { type: 'TOGGLE_PANEL' });
  refresh();
});

btnResetLayout.addEventListener('click', async () => {
  if (!activeMeetTabId) return;
  await sendToTab(activeMeetTabId, { type: 'RESET_LAYOUT' });
  refresh();
});

refresh();
