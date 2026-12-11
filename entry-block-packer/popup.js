const msg = text => { document.getElementById('msg').textContent = text; };

async function editorTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !/^https:\/\/playentry\.org\/ws\//.test(tab.url || '')) {
    msg('엔트리 만들기 페이지(playentry.org/ws/...)에서 눌러 주세요.');
    return null;
  }
  return tab;
}

document.getElementById('free').addEventListener('click', async () => {
  const tab = await editorTab();
  if (!tab) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', files: ['src/anyslot.js'] });
    const [r] = await chrome.scripting.executeScript({
      target: { tabId: tab.id }, world: 'MAIN',
      func: () => (window.__entryAnySlotPatch ? window.__entryAnySlotPatch.version : null)
    });
    msg(r && r.result ? '블록 자유 이동을 켰습니다. (' + r.result + ')' : '켜지지 않았습니다. 편집기가 열린 뒤 다시 눌러 주세요. 오류는 F12 콘솔에 있습니다.');
  } catch (e) {
    msg('실행하지 못했습니다: ' + e.message);
  }
});

document.getElementById('freeoff').addEventListener('click', async () => {
  const tab = await editorTab();
  if (!tab) return;
  try {
    const [r] = await chrome.scripting.executeScript({
      target: { tabId: tab.id }, world: 'MAIN',
      func: () => {
        const patch = window.__entryAnySlotPatch;
        if (!patch || typeof patch.disable !== 'function') return 'none';
        patch.disable();
        return window.__entryAnySlotPatch ? 'fail' : 'off';
      }
    });
    const v = r && r.result;
    msg(v === 'off' ? '블록 자유 이동을 껐습니다. 비표준으로 연결한 블록은 새로고침해야 정리됩니다.'
      : v === 'none' ? '켜져 있지 않습니다.'
      : '끄지 못했습니다. F12 콘솔을 확인해 주세요.');
  } catch (e) {
    msg('실행하지 못했습니다: ' + e.message);
  }
});

function callPacker(name) {
  return async () => {
    const tab = await editorTab();
    if (!tab) return;
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id }, world: 'MAIN',
        func: n => (window.__entryBlockPacker ? (window.__entryBlockPacker[n](), true) : false),
        args: [name]
      }).then(([r]) => msg(r && r.result ? '실행했습니다. 편집기 왼쪽 아래 알림을 보세요.' : '확장이 아직 로드되지 않았습니다. 편집기를 새로고침해 주세요.'));
    } catch (e) {
      msg('실행하지 못했습니다: ' + e.message);
    }
  };
}
document.getElementById('pack').addEventListener('click', callPacker('apply'));
document.getElementById('undo').addEventListener('click', callPacker('restore'));

// --- 설정 체크박스 ---
async function pageCall(func, args = []) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !/^https:\/\/playentry\.org\/ws\//.test(tab.url || '')) return null;
  const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', func, args });
  return r && r.result;
}

(async () => {
  try {
    const o = await pageCall(() => (window.__entryBlockPacker ? window.__entryBlockPacker.getOptions() : null));
    if (o) {
      document.getElementById('optFunc').checked = o.func;
      document.getElementById('optAi').checked = o.ai;
    }
  } catch (e) { /* 무시 */ }
})();

for (const [id, key] of [['optFunc', 'func'], ['optAi', 'ai']]) {
  document.getElementById(id).addEventListener('change', async ev => {
    try {
      await pageCall((k, v) => window.__entryBlockPacker && window.__entryBlockPacker.setOptions({ [k]: v }), [key, ev.target.checked]);
      msg('설정을 저장했습니다. 다음 묶기부터 적용됩니다.');
    } catch (e) { msg('저장하지 못했습니다: ' + e.message); }
  });
}

// 묶기 후 묶지 않은 블록 종류를 팝업에도 보여 줌
document.getElementById('pack').addEventListener('click', async () => {
  setTimeout(async () => {
    try {
      const rep = await pageCall(() => (window.__entryBlockPacker ? window.__entryBlockPacker.report() : null));
      const names = rep ? Object.entries(rep) : [];
      if (names.length) {
        msg('묶지 않은 블록 ' + names.length + '종: ' + names.slice(0, 8).map(([t, w]) => t + '(' + w + ')').join(', ') + (names.length > 8 ? ' …' : ''));
      }
    } catch (e) { /* 무시 */ }
  }, 400);
});
