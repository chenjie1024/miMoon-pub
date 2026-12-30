// 日历存储测试：默认标签、日记唯一、标签删除联动与重新载入。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createCalendarStore } = require('../../electron/main/services/calendar-store.cjs');

// 每个用例用一个临时数据库，结束时清理。
function withStore(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-calendar-'));
  const file = path.join(dir, 'mimoon.db');
  try {
    return run(file);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('首次载入写入默认标签与默认偏好', () => {
  withStore((file) => {
    const store = createCalendarStore(file);
    const state = store.load();
    assert.equal(state.tags.length, 5);
    assert.deepEqual(
      state.tags.map((tag) => tag.name),
      ['工作', '日常', '心情', '运动', '学习']
    );
    assert.equal(state.settings.weekStart, 1);
    assert.deepEqual(state.entries, []);
    store.close();
  });
});

test('保存日记与日程，并在重新打开后仍然存在', () => {
  withStore((file) => {
    const store = createCalendarStore(file);
    const state = store.load();
    const workTag = state.tags.find((tag) => tag.name === '工作');

    const diary = store.saveEntry({
      day: '2026-11-24',
      kind: 'diary',
      body: '把日历窗口写出来',
      tags: [workTag.id],
    });
    assert.equal(diary.ok, true);
    assert.equal(diary.entry.body, '把日历窗口写出来');
    assert.deepEqual(diary.entry.tags, [workTag.id]);

    const event = store.saveEntry({
      day: '2026-11-24',
      kind: 'event',
      title: '评审日历',
      start: '14:00',
      end: '15:00',
    });
    assert.equal(event.ok, true);
    assert.equal(event.entry.title, '评审日历');
    store.close();

    const reopened = createCalendarStore(file);
    const next = reopened.load();
    assert.equal(next.entries.length, 2);
    const savedDiary = next.entries.find((entry) => entry.kind === 'diary');
    assert.equal(savedDiary.body, '把日历窗口写出来');
    reopened.close();
  });
});

test('一天只允许一篇日记，日程可以多条', () => {
  withStore((file) => {
    const store = createCalendarStore(file);
    store.load();
    assert.equal(store.saveEntry({ day: '2026-11-24', kind: 'diary' }).ok, true);
    const duplicate = store.saveEntry({ day: '2026-11-24', kind: 'diary' });
    assert.equal(duplicate.ok, false);
    assert.equal(duplicate.error, 'diary-exists');
    assert.equal(store.saveEntry({ day: '2026-11-24', kind: 'event', title: 'A' }).ok, true);
    assert.equal(store.saveEntry({ day: '2026-11-24', kind: 'event', title: 'B' }).ok, true);
    store.close();
  });
});

test('删除标签会同步从条目上摘掉，改坏的数据被清洗', () => {
  withStore((file) => {
    const store = createCalendarStore(file);
    const state = store.load();
    const [first, second] = state.tags;
    const saved = store.saveEntry({
      day: '2026-11-24',
      kind: 'diary',
      tags: [first.id, second.id],
    });
    assert.equal(saved.ok, true);

    const removed = store.saveTags(state.tags.filter((tag) => tag.id !== first.id));
    assert.equal(removed.ok, true);
    const entry = removed.entries.find((item) => item.kind === 'diary');
    assert.deepEqual(entry.tags, [second.id]);

    // 非法日期与非法类型都写不进去。
    assert.equal(store.saveEntry({ day: '2026-02-31', kind: 'diary' }).ok, false);
    assert.equal(store.saveEntry({ day: '2026-11-24', kind: 'todo' }).ok, false);
    store.close();
  });
});

test('偏好设置会被夹取并持久化', () => {
  withStore((file) => {
    const store = createCalendarStore(file);
    const state = store.load();
    // 旧数据没有新字段时按默认值补齐。
    assert.deepEqual(state.settings, {
      weekStart: 1,
      showHoliday: true,
      showPayday: true,
      paydayDay: 15,
      showTaskDue: true,
      desktop: { visible: false, x: null, y: null, alwaysOnTop: true, clickThrough: false },
    });
    assert.equal(store.saveSettings({ weekStart: 0 }).settings.weekStart, 0);
    assert.equal(store.saveSettings({ weekStart: 9 }).settings.weekStart, 1);
    store.close();

    const reopened = createCalendarStore(file);
    const next = reopened.load();
    assert.equal(next.settings.weekStart, 1);
    reopened.close();
  });
});

test('桌面小窗的位置与开关会持久化，坐标会被取整', () => {
  withStore((file) => {
    const store = createCalendarStore(file);
    store.load();
    // desktop 是子对象，写入时要整体传回。
    const saved = store.saveSettings({
      desktop: { visible: true, x: 1288.7, y: 600.2, alwaysOnTop: false, clickThrough: true },
    });
    assert.deepEqual(saved.settings.desktop, {
      visible: true,
      x: 1289,
      y: 600,
      alwaysOnTop: false,
      clickThrough: true,
    });
    store.close();

    const reopened = createCalendarStore(file);
    const next = reopened.load();
    assert.equal(next.settings.desktop.visible, true);
    assert.equal(next.settings.desktop.x, 1289);
    assert.equal(next.settings.desktop.alwaysOnTop, false);
    assert.equal(next.settings.desktop.clickThrough, true);
    reopened.close();
  });
});

test('发薪日与倒计时开关的清洗与持久化', () => {
  withStore((file) => {
    const store = createCalendarStore(file);
    store.load();
    assert.equal(store.saveSettings({ paydayDay: 40 }).settings.paydayDay, 15);
    const saved = store.saveSettings({ paydayDay: 5, showPayday: false, showHoliday: false });
    assert.equal(saved.settings.paydayDay, 5);
    assert.equal(saved.settings.showPayday, false);
    assert.equal(saved.settings.showHoliday, false);
    assert.equal(store.saveSettings({ showTaskDue: false }).settings.showTaskDue, false);
    store.close();

    const reopened = createCalendarStore(file);
    const next = reopened.load();
    assert.equal(next.settings.paydayDay, 5);
    assert.equal(next.settings.showPayday, false);
    assert.equal(next.settings.showTaskDue, false);
    reopened.close();
  });
});

test('日程提前提醒向后兼容：旧数据默认 15 分钟，显式 null 表示不提醒', () => {
  withStore((file) => {
    const store = createCalendarStore(file);
    store.load();
    const legacy = store.saveEntry({
      day: '2026-12-16',
      kind: 'event',
      title: '旧日程',
      start: '10:00',
    });
    assert.equal(legacy.ok, true);
    assert.equal(legacy.entry.remindBeforeMinutes, 15);

    const custom = store.saveEntry({
      day: '2026-12-16',
      kind: 'event',
      title: '提前半小时',
      start: '11:00',
      remindBeforeMinutes: 30,
    });
    assert.equal(custom.entry.remindBeforeMinutes, 30);

    const silent = store.saveEntry({
      day: '2026-12-16',
      kind: 'event',
      title: '不提醒',
      start: '12:00',
      remindBeforeMinutes: null,
    });
    assert.equal(silent.entry.remindBeforeMinutes, null);
    store.close();

    const reopened = createCalendarStore(file);
    const next = reopened.load();
    assert.equal(next.entries.find((entry) => entry.title === '提前半小时').remindBeforeMinutes, 30);
    assert.equal(next.entries.find((entry) => entry.title === '不提醒').remindBeforeMinutes, null);
    reopened.close();
  });
});
