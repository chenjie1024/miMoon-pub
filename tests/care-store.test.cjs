// 关心记录存储：按天读取、去重、重启保留。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createCareStore } = require('../electron/main/services/care-store.cjs');
const { dayKey } = require('../electron/main/services/water-store.cjs');

function tempFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-care-'));
  return path.join(dir, 'mimoon.db');
}

test('按天记录关心，同 key 覆盖，重启后仍能读到', () => {
  const file = tempFile();
  const day = dayKey();
  const store = createCareStore(file);
  store.mark('overdue', 1000, day, 'care');
  store.mark('overdue', 2000, day, 'care');
  store.mark('event-1', 3000, day, 'event');

  const rows = store.getToday(day);
  assert.equal(rows.length, 2);
  const overdue = rows.find((row) => row.key === 'overdue');
  assert.equal(overdue.at, 2000);
  assert.equal(overdue.kind, 'care');
  assert.equal(store.has('event-1', day), true);
  assert.equal(store.has('missing', day), false);
  store.close();

  const reopened = createCareStore(file);
  assert.equal(reopened.getToday(day).length, 2);
  reopened.close();
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('不同天的记录互不影响', () => {
  const file = tempFile();
  const store = createCareStore(file);
  store.mark('late-a', 1000, '2026-11-25', 'care');
  store.mark('late-b', 2000, '2026-11-26', 'care');
  assert.equal(store.getToday('2026-11-25').length, 1);
  assert.equal(store.getToday('2026-11-26').length, 1);
  assert.equal(store.getToday('2026-11-24').length, 0);
  store.close();
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});
