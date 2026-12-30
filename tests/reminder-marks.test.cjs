// 提醒时间持久化：写进本地 SQLite，应用重启后仍能读到。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createWaterStore } = require('../electron/main/services/water-store.cjs');

test('上次提示时间写入 SQLite 并可在重新打开后读取', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-reminder-marks-'));
  const file = path.join(dir, 'mimoon.db');
  const at = new Date(2026, 10, 23, 15, 21, 22, 0).getTime();
  try {
    const first = createWaterStore(file);
    first.setMark('water', at, '2026-11-23');
    assert.deepEqual(first.getMark('water'), {
      kind: 'water',
      at,
      day: '2026-11-23',
    });
    assert.equal(first.getMark('sedentary'), null);
    first.close();

    const second = createWaterStore(file);
    assert.deepEqual(second.getMark('water'), {
      kind: 'water',
      at,
      day: '2026-11-23',
    });
    second.setMark('sedentary', at + 1000, '2026-11-23');
    second.close();

    const third = createWaterStore(file);
    assert.equal(third.getMark('sedentary').at, at + 1000);
    assert.equal(third.getMark('sedentary').day, '2026-11-23');
    third.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
