const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { buildPreload } = require('../../scripts/build-preload.cjs');
const { createPreloadApi } = require('../../electron/preload/api/index.cjs');

test('沙箱仅允许加载 electron 时，单文件 preload 仍能按窗口类型暴露完整 API', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-preload-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'bundle.cjs');
  await buildPreload(file);
  assert.deepEqual(fs.readdirSync(dir), ['bundle.cjs']);
  const script = new vm.Script(fs.readFileSync(file, 'utf8'), { filename: file });
  const expected = Object.keys(createPreloadApi({ kind: 'ball' })).sort();

  for (const kind of ['ball', 'island', 'tray-menu']) {
    const window = { location: { search: `?window=${kind}` } };
    // 普通 Node require 可以加载本地文件，会掩盖沙箱中的启动错误。
    script.runInNewContext({
      window,
      URLSearchParams,
      require(name) {
        assert.equal(name, 'electron');
        return {
          contextBridge: {
            exposeInMainWorld(key, api) {
              window[key] = api;
            },
          },
        };
      },
    });
    assert.equal(window.mimoon.kind, kind);
    assert.deepEqual(Object.keys(window.mimoon).sort(), expected);
  }
});
