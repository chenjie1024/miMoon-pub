// 更新助手启动测试：挡住两类“助手没启动、程序没升级”的回归。
// 1. 更新脚本有 10KB+，-EncodedCommand 会超过 cmd.exe 的 8191 字符上限被直接拒绝，
//    所以必须落成 .ps1 文件再用 -File 启动；
// 2. 后台助手必须经过 cmd start 才拿得到控制台，否则 PowerShell 一行都不跑。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { spawnHiddenPowerShellFile } = require('../../electron/main/services/installer/processes.cjs');
const { applyScript, writeApplyScript } = require('../../electron/main/services/updater/apply.cjs');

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

// 把 LOCALAPPDATA 指到临时目录，避免写到真实的更新状态目录。
function withTempLocalAppData(run) {
  const previous = process.env.LOCALAPPDATA;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-apply-test-'));
  process.env.LOCALAPPDATA = dir;
  try {
    return run(dir);
  } finally {
    process.env.LOCALAPPDATA = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('更新脚本落成 UTF-8 BOM 的 .ps1，避免超出 cmd 命令行上限', () => {
  withTempLocalAppData((dir) => {
    const file = writeApplyScript();
    assert.equal(file, path.join(dir, 'miMoon', 'state', 'apply.ps1'));
    const text = fs.readFileSync(file, 'utf8');
    assert.equal(text.charCodeAt(0), 0xfeff, '缺少 BOM，PowerShell 5.1 会按 ANSI 读中文');
    assert.equal(text.slice(1), applyScript());
    // 走 -EncodedCommand 的话会 > 8191，cmd 会直接拒绝，助手一行都不跑。
    assert.ok(Buffer.from(applyScript(), 'utf16le').toString('base64').length > 8191);
  });
});

test(
  '按文件启动的隐藏 PowerShell 助手会执行同样大小的脚本',
  { skip: process.platform !== 'win32' },
  async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-apply-helper-'));
    const output = path.join(root, 'helper-ran.txt');
    const scriptFile = path.join(root, 'helper.ps1');
    try {
      // 用与真实更新脚本同样长度的注释行，确认 cmd 命令行没有因为体积被截断。
      const padding = `#${'x'.repeat(applyScript().length)}`;
      fs.writeFileSync(
        scriptFile,
        `\uFEFF${padding}\nSet-Content -LiteralPath '${output}' -Value 'ok' -Encoding ASCII\n`,
        'utf8'
      );
      await spawnHiddenPowerShellFile(scriptFile, {});
      assert.equal(await waitForFile(output, 15000), true, '助手脚本没有执行');
      assert.equal(fs.readFileSync(output, 'utf8').trim(), 'ok');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
);
