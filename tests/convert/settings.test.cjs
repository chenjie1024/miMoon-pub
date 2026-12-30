// 格式转换设置：默认值、范围夹取、目录校验与旧设置兼容。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createSettingsStore } = require('../../electron/main/services/settings-store.cjs');
const { DEFAULTS } = require('../../electron/main/constants.cjs');

function withStore(callback) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-convert-settings-'));
  return Promise.resolve()
    .then(() => {
      const store = createSettingsStore(
        path.join(dir, 'mimoon.db'),
        path.join(dir, 'settings.json')
      );
      try {
        return callback(store, dir);
      } finally {
        store.close();
      }
    })
    .finally(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 }));
}

test('转换设置默认值可直接使用', async () => {
  await withStore(async (store) => {
    const settings = store.load();
    assert.equal(settings.convertOutputMode, 'source');
    assert.equal(settings.convertOutputDir, '');
    assert.equal(settings.convertQuality, 90);
    assert.equal(settings.convertMaxEdge, 0);
    assert.equal(settings.convertAutoOpen, false);
    assert.equal(settings.explorerConvert, true);
  });
});

test('转换设置在读取时被夹取与清洗', async () => {
  await withStore(async (store) => {
    const next = store.set({
      convertOutputMode: 'folder',
      convertOutputDir: path.join(os.tmpdir(), 'mimoon-out'),
      convertQuality: 999,
      convertMaxEdge: 100,
      convertAutoOpen: true,
    });
    assert.equal(next.convertOutputMode, 'folder');
    assert.equal(next.convertQuality, 100);
    assert.equal(next.convertMaxEdge, 320);
    assert.equal(next.convertAutoOpen, true);

    const low = store.set({
      ...next,
      convertQuality: 10,
      convertMaxEdge: 0,
    });
    assert.equal(low.convertQuality, 60);
    assert.equal(low.convertMaxEdge, 0);

    const badDir = store.set({
      ...low,
      convertOutputDir: 'relative-folder',
      convertOutputMode: 'nonsense',
    });
    assert.equal(badDir.convertOutputDir, '');
    assert.equal(badDir.convertOutputMode, 'source');

    const menu = store.set({ ...badDir, explorerConvert: false });
    assert.equal(menu.explorerConvert, false);
    const menuBack = store.set({ ...menu, explorerConvert: 'yes' });
    assert.equal(menuBack.explorerConvert, true);
  });
});

test('旧版设置文件没有转换字段时补默认值', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-convert-legacy-'));
  try {
    const legacy = path.join(dir, 'settings.json');
    fs.writeFileSync(legacy, JSON.stringify({ size: 40, ballColor: 'sky' }));
    const store = createSettingsStore(path.join(dir, 'mimoon.db'), legacy);
    const settings = store.load();
    assert.equal(settings.size, 40);
    assert.equal(settings.ballColor, 'sky');
    assert.equal(settings.convertQuality, DEFAULTS.convertQuality);
    assert.equal(settings.convertOutputMode, DEFAULTS.convertOutputMode);
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 });
  }
});
