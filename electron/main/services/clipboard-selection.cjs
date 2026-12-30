// 剪贴板兜底选区读取：调用方先复制选区，再等待新文本出现并恢复原剪贴板。
// 无论成功、超时、复制失败还是抛异常，只要开始尝试复制，就必须在 finally 中还原。

const DEFAULT_TIMEOUT_MS = 900;
const DEFAULT_POLL_MS = 45;

function hasNonTextFormat(clipboard) {
  return (clipboard.availableFormats() || []).some((format) => {
    const name = String(format || '');
    return name && name !== 'text/plain' && !name.startsWith('text/');
  });
}

function waitForClipboardText({ clipboard, previous, timeoutMs, pollMs, now, schedule }) {
  return new Promise((resolve) => {
    const started = now();
    const tick = () => {
      const current = clipboard.readText();
      if (current && current !== previous) {
        resolve(current);
        return;
      }
      if (now() - started >= timeoutMs) {
        resolve('');
        return;
      }
      schedule(tick, pollMs);
    };
    tick();
  });
}

function restoreClipboard(clipboard, value) {
  try {
    clipboard.writeText(value);
  } catch {
    // 还原失败不影响本次选区读取结果。
  }
}

async function readClipboardSelection({
  clipboard,
  reader,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  pollMs = DEFAULT_POLL_MS,
  now = Date.now,
  schedule = setTimeout,
}) {
  if (hasNonTextFormat(clipboard)) return null;
  const previous = clipboard.readText();
  try {
    const copied = await reader.copy();
    if (!copied || !copied.ok) return null;
    const text = await waitForClipboardText({
      clipboard,
      previous,
      timeoutMs,
      pollMs,
      now,
      schedule,
    });
    if (!text) return null;
    return { ok: true, text, rect: null };
  } finally {
    restoreClipboard(clipboard, previous);
  }
}

module.exports = {
  readClipboardSelection,
};
