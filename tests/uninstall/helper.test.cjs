// 后台助手启动测试：确认隐藏 PowerShell 真的执行了脚本。
// 这个用例正是为了挡住"助手进程起来了但脚本一行没跑"的回归——直接 detached 启动
// powershell.exe 时，进程会以退出码 0 立即结束且不执行任何命令，文件不会出现。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnHiddenPowerShell } = require('../../electron/main/services/installer/processes.cjs');

// 轮询等待文件出现。
function waitForFile(file, timeoutMs) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const timer = setInterval(() => {
      if (fs.existsSync(file)) {
        clearInterval(timer);
        resolve(true);
        return;
      }
      if (Date.now() - startedAt >= timeoutMs) {
        clearInterval(timer);
        resolve(false);
      }
    }, 100);
  });
}

test('隐藏 PowerShell 助手会真正执行脚本', { skip: process.platform !== 'win32' }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-helper-test-'));
  const output = path.join(root, 'helper-ran.txt');
  try {
    await spawnHiddenPowerShell(`Set-Content -LiteralPath '${output}' -Value 'ok' -Encoding ASCII`, {});
    assert.equal(await waitForFile(output, 15000), true, '助手脚本没有执行');
    assert.equal(fs.readFileSync(output, 'utf8').trim(), 'ok');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
