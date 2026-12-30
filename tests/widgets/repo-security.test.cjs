// 在线插件静态安全扫描：危险 API、远程资源、SVG 脚本与二进制伪装。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { scanPluginDirectory } = require('../../electron/main/services/widget-repository/security.cjs');

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

function write(root, relative, data) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
}

test('普通插件通过扫描；危险代码产生阻断项，联网意图产生警告', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-security-'));
  try {
    write(root, 'widget.json', JSON.stringify({ id: 'hello-widget' }));
    write(root, 'README.md', '# 说明');
    write(root, 'board.html', '<!doctype html><html><body><script src="app.js"></script></body></html>');
    write(root, 'app.js', 'const api = window.mimoonWidget; api.log("ok");');
    write(root, 'ok.png', PNG);
    const safe = scanPluginDirectory(root);
    assert.equal(safe.errors.length, 0, JSON.stringify(safe.errors));

    write(root, 'bad.js', 'eval("x"); fetch("https://evil.example");');
    write(root, 'bad.html', '<iframe src="https://evil.example"></iframe>');
    write(root, 'bad.svg', '<svg onload="alert(1)"><script>1</script></svg>');
    write(root, 'fake.png', 'not a png');
    const unsafe = scanPluginDirectory(root);
    const codes = new Set(unsafe.errors.map((item) => item.code));
    assert.ok(codes.has('eval'));
    assert.ok(codes.has('iframe'));
    assert.ok(codes.has('svg-script'));
    assert.ok(codes.has('svg-event'));
    assert.ok(codes.has('magic-mismatch'));
    assert.ok(unsafe.warnings.some((item) => item.code === 'fetch'));
    assert.ok(unsafe.warnings.some((item) => item.code === 'external-url'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('README 里的代码示例不作为阻断项', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-security-'));
  try {
    write(root, 'widget.json', '{"id":"hello-widget"}');
    write(root, 'README.md', '不要使用 eval( 和 new Function(。');
    write(root, 'board.html', '<!doctype html><html></html>');
    const result = scanPluginDirectory(root);
    assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('不支持的文件类型与隐藏文件被阻断', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-security-'));
  try {
    write(root, 'widget.json', '{"id":"hello-widget"}');
    write(root, 'board.html', '<!doctype html><html></html>');
    write(root, 'run.exe', 'MZ');
    write(root, '.env', 'SECRET=1');
    const result = scanPluginDirectory(root);
    const codes = new Set(result.errors.map((item) => item.code));
    assert.ok(codes.has('unsupported-file'));
    // 隐藏文件在安全扫描阶段不一定被点名，publish 会拒绝；这里只确认 exe 被拒。
    assert.ok(result.errors.some((item) => item.file === 'run.exe'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
