// 一句话记下：任务字段解析与 /f、/t 命令。
const test = require('node:test');
const assert = require('node:assert/strict');

const quickAdd = require('../src/shared/quick-add.js');

// 固定为 2026-11-26（周四）09:00。
const NOW = new Date(2026, 10, 26, 9, 0, 0);

function parse(text) {
  return quickAdd.parse(text, { now: NOW });
}

test('明天10点 见客户 #工作 !高：拆出标题、截止日期、时间、标签与优先级', () => {
  const result = parse('明天10点 见客户 #工作 !高');
  assert.equal(result.kind, 'task');
  assert.equal(result.title, '见客户');
  assert.equal(result.due, '2026-11-27');
  assert.equal(result.dueTime, '10:00');
  assert.equal(result.priority, 'high');
  assert.deepEqual(result.tags, ['工作']);
  assert.deepEqual(result.matched, { date: true, time: true, priority: true, tags: true });
});

test('日期与时间分开写也能合并', () => {
  const result = parse('明天 10:30 复盘');
  assert.equal(result.title, '复盘');
  assert.equal(result.due, '2026-11-27');
  assert.equal(result.dueTime, '10:30');
});

test('只写时间按今天处理', () => {
  const result = parse('10点 见客户');
  assert.equal(result.due, '2026-11-26');
  assert.equal(result.dueTime, '10:00');
  assert.equal(result.title, '见客户');
});

test('下午、晚上与半点', () => {
  const afternoon = parse('周五下午3点半 评审');
  assert.equal(afternoon.due, '2026-11-27');
  assert.equal(afternoon.dueTime, '15:30');

  const evening = parse('明天晚上8点 跑步');
  assert.equal(evening.dueTime, '20:00');
});

test('相对日期：今天 / 后天 / 下周', () => {
  assert.equal(parse('今天 18:30 收尾').due, '2026-11-26');
  assert.equal(parse('后天交报告').due, '2026-11-28');

  const nextMonday = parse('下周一 站会');
  assert.equal(nextMonday.due, '2026-11-30');
  assert.equal(nextMonday.title, '站会');
});

test('月日与绝对日期；今年的日期已过就顺延到明年', () => {
  assert.equal(parse('12月1日 交材料').due, '2026-12-01');
  assert.equal(parse('1月5日 年会').due, '2027-01-05');
  assert.equal(parse('10月1日 国庆').due, '2027-10-01');
  assert.equal(parse('2027-03-08 妇女节').due, '2027-03-08');
});

test('普通数字不会被吞掉', () => {
  const result = parse('对齐 3 个需求 版本 2.0');
  assert.equal(result.title, '对齐 3 个需求 版本 2.0');
  assert.equal(result.due, '');
  assert.equal(result.dueTime, '');
  assert.equal(result.matched.date, false);
});

test('标签去重、优先级别名', () => {
  const result = parse('#工作 见客户 #工作 #客户 !急');
  assert.deepEqual(result.tags, ['工作', '客户']);
  assert.equal(result.priority, 'high');
  assert.equal(parse('复盘 !低').priority, 'low');
  assert.equal(parse('复盘 !中').priority, 'normal');
});

test('/f 与 /t 命令', () => {
  const search = parse('/f 报表');
  assert.equal(search.kind, 'search');
  assert.equal(search.query, '报表');

  const emptySearch = parse('/f');
  assert.equal(emptySearch.kind, 'search');
  assert.equal(emptySearch.query, '');

  const focus = parse('/t 25');
  assert.equal(focus.kind, 'focus');
  assert.equal(focus.minutes, 25);

  assert.equal(parse('/t').minutes, 25);
  assert.equal(parse('/t 999').minutes, 120);
  assert.equal(parse('/t 1').minutes, 5);
  assert.equal(parse('/t abc').minutes, 25);
});

test('空输入、只有日期、只有命令关键字', () => {
  assert.equal(parse('   ').kind, 'empty');
  const onlyDate = parse('明天');
  assert.equal(onlyDate.kind, 'task');
  assert.equal(onlyDate.title, '');
  assert.equal(onlyDate.due, '2026-11-27');
  // /x 不是已知命令，按普通任务处理。
  const unknown = parse('/x 随便写点');
  assert.equal(unknown.kind, 'task');
  assert.equal(unknown.title, '/x 随便写点');
});

test('时间写错时不会被误解析', () => {
  const result = parse('明天25点 见客户');
  assert.equal(result.due, '');
  assert.equal(result.title, '明天25点 见客户');
});

test('parseDate / parseTime 可单独复用', () => {
  assert.equal(quickAdd.parseTime('下午3点').hour, 15);
  assert.equal(quickAdd.parseTime('12:05').minute, 5);
  assert.equal(quickAdd.parseTime('25:00'), null);
  assert.equal(quickAdd.parseDate('明天', NOW).getDate(), 27);
  assert.equal(quickAdd.parseDate('2026-02-31', NOW), null);
});
