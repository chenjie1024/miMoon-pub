// 便签存储：默认设置、固定任务与窗口位置在路径模式下可独立持久化。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createNoteStore } = require('../electron/main/services/note-store.cjs');

test('便签设置与固定任务写入后重启可恢复', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-note-store-'));
  const file = path.join(dir, 'mimoon.db');
  try {
    const first = createNoteStore(file);
    const initial = first.load();
    assert.equal(initial.settings.skin, 'glass');
    const next = first.set({
      ...initial,
      settings: { ...initial.settings, skin: 'paper', width: 420, opacity: 0.8 },
      pinnedTaskIds: ['task-a', 'task-b'],
      x: 120,
      y: 80,
      visible: true,
    });
    assert.equal(next.settings.skin, 'paper');
    first.save();
    first.close();

    const reopened = createNoteStore(file);
    const restored = reopened.load();
    assert.equal(restored.settings.skin, 'paper');
    assert.equal(restored.settings.width, 420);
    assert.equal(restored.settings.opacity, 0.8);
    assert.deepEqual(restored.pinnedTaskIds, ['task-a', 'task-b']);
    assert.equal(restored.x, 120);
    assert.equal(restored.y, 80);
    assert.equal(restored.visible, true);
    reopened.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
