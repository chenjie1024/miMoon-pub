// 系统监控：采样服务与共享口径（主指标、分级、格式化）。
const test = require('node:test');
const assert = require('node:assert/strict');

const shared = require('../src/shared/system-monitor.js');
const { createSystemMonitor } = require('../electron/main/services/system-monitor.cjs');

const { counterRates } = require('../electron/main/services/windows-counters.cjs');
const GB = 1024 ** 3;

test('主指标与占用率分级', () => {
  assert.equal(shared.normalizePrimary('cpu'), 'cpu');
  assert.equal(shared.normalizePrimary('disk'), 'disk');
  assert.equal(shared.normalizePrimary('unknown'), 'memory');
  assert.equal(shared.metricLabel('cpu'), 'CPU');

  assert.equal(shared.levelForPercent(null), 'idle');
  assert.equal(shared.levelForPercent(59.9), 'normal');
  assert.equal(shared.levelForPercent(60), 'warn');
  assert.equal(shared.levelForPercent(84.9), 'warn');
  assert.equal(shared.levelForPercent(85), 'danger');
  assert.equal(shared.levelForPercent(100), 'danger');
});

test('格式化字节、开机时长与百分比', () => {
  assert.equal(shared.formatBytes(16 * GB), '16.0 GB');
  assert.equal(shared.formatBytes(1.5 * GB), '1.5 GB');
  assert.equal(shared.formatBytes(512 * 1024 ** 2), '512 MB');
  assert.equal(shared.formatBytes(0), '--');

  assert.equal(shared.formatUptime(90061), '1 天 1 小时');
  assert.equal(shared.formatUptime(5 * 3600 + 12 * 60), '5 小时 12 分');
  assert.equal(shared.formatUptime(12 * 60), '12 分钟');
  assert.equal(shared.formatUptime(0), '--');

  assert.equal(shared.formatPercent(67.6), '68%');
  assert.equal(shared.formatPercent(null), '--');
});

test('metricPercent 读取对应指标并夹在 0–100', () => {
  const snapshot = {
    memory: { percent: 75 },
    cpu: { percent: 120 },
    disk: { percent: 60 },
  };
  assert.equal(shared.metricPercent(snapshot, 'memory'), 75);
  assert.equal(shared.metricPercent(snapshot, 'cpu'), 100);
  assert.equal(shared.metricPercent(snapshot, 'disk'), 60);
  assert.equal(shared.metricPercent(null, 'memory'), null);
  assert.equal(shared.metricPercent({ memory: {} }, 'memory'), null);
});

test('采样内存、磁盘与开机时长', () => {
  const monitor = createSystemMonitor({
    now: () => 123456,
    getMemoryInfo: () => ({ total: 16 * 1024 * 1024, free: 4 * 1024 * 1024 }),
    getCpus: () => [{ times: { user: 100, nice: 0, sys: 50, idle: 850, irq: 0 } }],
    getDiskStats: () => ({
      bsize: 4096,
      blocks: 125000000,
      bavail: 50000000,
      bfree: 50000000,
    }),
    getUptime: () => 90061,
  });
  const snapshot = monitor.sample();
  assert.equal(snapshot.at, 123456);
  assert.equal(snapshot.memory.total, 16 * GB);
  assert.equal(snapshot.memory.free, 4 * GB);
  assert.equal(snapshot.memory.used, 12 * GB);
  assert.equal(snapshot.memory.percent, 75);
  assert.equal(snapshot.cpu.cores, 1);
  assert.equal(snapshot.cpu.percent, 0);
  assert.equal(snapshot.disk.percent, 60);
  assert.equal(snapshot.uptime, 90061);
});

test('CPU 用两次采样的时间差计算，reset 后重新建立基准', () => {
  let ticks = { user: 100, nice: 0, sys: 50, idle: 850, irq: 0 };
  const monitor = createSystemMonitor({
    getMemoryInfo: () => ({ total: 1024 * 1024, free: 512 * 1024 }),
    getCpus: () => [{ times: { ...ticks } }],
    getDiskStats: () => null,
    getUptime: () => 0,
  });
  assert.equal(monitor.sample().cpu.percent, 0);
  ticks = { user: 200, nice: 0, sys: 50, idle: 950, irq: 0 };
  assert.equal(monitor.sample().cpu.percent, 50);
  monitor.reset();
  ticks = { user: 300, nice: 0, sys: 50, idle: 1050, irq: 0 };
  assert.equal(monitor.sample().cpu.percent, 0);
});

test('磁盘不可用时返回 null，不影响其它指标', () => {
  const monitor = createSystemMonitor({
    getMemoryInfo: () => ({ total: 1024 * 1024, free: 512 * 1024 }),
    getCpus: () => [{ times: { user: 1, idle: 1 } }],
    getDiskStats: () => {
      throw new Error('unsupported');
    },
    getUptime: () => 10,
  });
  const snapshot = monitor.sample();
  assert.equal(snapshot.disk, null);
  assert.equal(snapshot.memory.percent, 50);
});

test('网速按网卡增量合计，GPU 进程按引擎合并后只取最大值', () => {
  const before = {
    at: 1000,
    network: { lan: [100, 200], wifi: [500, 400], reset: [2000, 2000] },
    gpu: { pid_1_engine1: 5000000 },
  };
  const after = {
    at: 2000,
    network: { lan: [1124, 220], wifi: [1012, 480], reset: [1, 1], new: [9999, 0] },
    gpu: { pid_1_engine1: 8000000, pid_2_engine1: 4000000, pid_2_engine2: 6000000 },
  };
  assert.deepEqual(counterRates(null, before), { network: null, gpu: null });
  const rates = counterRates(before, after);
  assert.equal(shared.metricPercent(rates, 'gpu'), 70);
  assert.equal(shared.metricPercent(rates, 'network'), null);
  assert.deepEqual(shared.formatNetwork(rates.network), { up: '100 B/s', down: '1.5 KB/s' });
  assert.deepEqual(shared.formatNetwork({ down: 0 }), { up: '--', down: '0 B/s' });
});

test('监控不可见时释放计数器并清空旧读数', () => {
  const actions = [];
  const monitor = createSystemMonitor({
    counters: {
      read(done) { actions.push('read'); done({ gpu: { percent: 36 }, network: { up: 12, down: 0 } }); },
      stop() { actions.push('stop'); },
    },
  });
  const publish = () => actions.push(monitor.sample().gpu);
  monitor.refresh(true, publish);
  monitor.refresh(false, publish);
  assert.deepEqual(actions, ['read', { percent: 36 }, 'stop', null]);
  assert.equal(monitor.sample().network, null);
});
