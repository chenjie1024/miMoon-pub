// 周报文本生成的单元测试：工时开关，以及单任务 / 总任务两种显示模式。
const test = require('node:test');
const assert = require('node:assert/strict');
const weekly = require('../../src/shared/weekly-report.js');

const NOW = new Date('2026-12-11T12:00:00+08:00').getTime();

// 两个本周任务（含人工工时）与一个下周 todo。
function makeTasks() {
  return [
    {
      id: 'a',
      title: '梳理周报规则',
      status: 'done',
      startedAt: NOW - 4 * 3600000,
      completedAt: NOW,
      workHours: 2,
    },
    {
      id: 'b',
      title: '补齐工时展示',
      status: 'doing',
      startedAt: NOW - 8 * 3600000,
      workHours: 3.2,
    },
    {
      id: 'c',
      title: '下周继续',
      status: 'todo',
      workHours: 100,
    },
  ];
}

test('默认输出为每个任务显示单任务工时', () => {
  const text = weekly.buildReportText(makeTasks(), new Set(['a', 'b']), NOW);
  assert.match(text, /状态：✅ 已完成 工时 2小时/);
  assert.match(text, /状态：🔄 推进中 工时 3\.2小时/);
  assert.doesNotMatch(text, /总工时/);
});

test('关闭显示工时后不输出任何工时信息', () => {
  const text = weekly.buildReportText(makeTasks(), new Set(['a', 'b']), NOW, {
    showWork: false,
    workMode: 'total',
  });
  assert.doesNotMatch(text, / 工时 |总工时：/);
});

test('总任务时长模式只在段尾输出一行合计', () => {
  const text = weekly.buildReportText(makeTasks(), new Set(['a', 'b']), NOW, {
    workMode: 'total',
  });
  assert.doesNotMatch(text, /状态：[^\n]*工时/);
  assert.match(text, /总工时：5\.2小时/);
  assert.ok(text.indexOf('总工时：') < text.indexOf('下周计划:'));
});

test('总任务时长只统计本周工作段，不含下周 todo', () => {
  const text = weekly.buildReportText(makeTasks(), new Set(['a', 'b', 'c']), NOW, {
    workMode: 'total',
  });
  assert.match(text, /总工时：5\.2小时/);
});

test('选项清洗：未知模式回落到单任务显示', () => {
  assert.deepEqual(weekly.normalizeReportOptions(), { showWork: true, workMode: 'task' });
  assert.deepEqual(weekly.normalizeReportOptions({ workMode: 'nope' }), {
    showWork: true,
    workMode: 'task',
  });
  assert.deepEqual(weekly.normalizeReportOptions({ showWork: false }), {
    showWork: false,
    workMode: 'task',
  });
});

test('总工时汇总忽略没有工时的任务', () => {
  assert.equal(weekly.totalWorkMs([{ id: 'x', title: '无开始时间' }], NOW), null);
  assert.equal(weekly.totalWorkMs([{ workHours: 1.5 }, {}], NOW), 1.5 * 3600000);
});
