// 系统监控采样：内存 / CPU / 磁盘 / 开机时长，外加 miMoon 自身占用。
// 不依赖第三方库，也不读隐私数据；只在主进程按需采样，由 index.cjs 广播。

const fs = require('fs');
const os = require('os');
const { createWindowsCounters } = require('./windows-counters.cjs');
const path = require('path');

function safeNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

// 系统盘根目录：优先 SystemDrive，其次用户目录所在盘。
function systemRoot() {
  const drive = process.env.SystemDrive;
  if (drive) return drive.endsWith('\\') || drive.endsWith('/') ? drive : `${drive}\\`;
  const home = process.env.USERPROFILE || os.homedir() || 'C:\\';
  return path.parse(home).root || 'C:\\';
}

// 默认磁盘读取；某些文件系统不支持 statfs 时返回 null。
function defaultDiskStats() {
  try {
    return fs.statfsSync(systemRoot());
  } catch {
    return null;
  }
}

function createSystemMonitor(options = {}) {
  const now = typeof options.now === 'function' ? options.now : Date.now;
  const getMemoryInfo =
    typeof options.getMemoryInfo === 'function'
      ? options.getMemoryInfo
      : () => process.getSystemMemoryInfo();
  const getCpus = typeof options.getCpus === 'function' ? options.getCpus : () => os.cpus();
  const getDiskStats =
    typeof options.getDiskStats === 'function' ? options.getDiskStats : defaultDiskStats;
  const getUptime =
    typeof options.getUptime === 'function' ? options.getUptime : () => os.uptime();

  let previousCpu = null;
  const counters = options.counters || createWindowsCounters();
  let rates = null;
  let timer = null;

  function refresh(needed, publish) {
    if (!needed) {
      counters.stop();
      rates = null;
      publish();
      return;
    }
    counters.read((next) => {
      rates = next;
      publish();
    });
  }

  function readMemory() {
    let raw = null;
    try {
      raw = getMemoryInfo();
    } catch {
      raw = null;
    }
    const total = safeNumber(raw && raw.total) * 1024;
    const free = safeNumber(raw && raw.free) * 1024;
    const used = Math.max(0, total - free);
    return {
      total,
      free: Math.max(0, free),
      used,
      percent: total > 0 ? round1((used / total) * 100) : 0,
    };
  }

  // 用两次 os.cpus() 的时间差算整机 CPU 占用；第一次没有基准，记 0。
  function readCpu() {
    let cpus = [];
    try {
      cpus = getCpus() || [];
    } catch {
      cpus = [];
    }
    let idle = 0;
    let total = 0;
    for (const cpu of cpus) {
      const times = (cpu && cpu.times) || {};
      idle += safeNumber(times.idle);
      total +=
        safeNumber(times.user) +
        safeNumber(times.nice) +
        safeNumber(times.sys) +
        safeNumber(times.idle) +
        safeNumber(times.irq);
    }
    let percent = 0;
    if (previousCpu && total > previousCpu.total) {
      const totalDelta = total - previousCpu.total;
      const idleDelta = idle - previousCpu.idle;
      percent = ((totalDelta - idleDelta) / totalDelta) * 100;
    }
    previousCpu = { idle, total };
    return {
      percent: round1(Math.max(0, Math.min(100, percent))),
      cores: Array.isArray(cpus) ? cpus.length : 0,
    };
  }

  function readDisk() {
    let stats = null;
    try {
      stats = getDiskStats();
    } catch {
      stats = null;
    }
    if (!stats) return null;
    const blockSize = safeNumber(stats.bsize);
    const blocks = safeNumber(stats.blocks);
    const available = safeNumber(stats.bavail) || safeNumber(stats.bfree);
    const total = blockSize * blocks;
    const free = blockSize * available;
    const used = Math.max(0, total - free);
    if (!total) return null;
    return {
      total,
      free,
      used,
      percent: round1((used / total) * 100),
    };
  }

  function readUptime() {
    try {
      return Math.max(0, Math.round(safeNumber(getUptime())));
    } catch {
      return 0;
    }
  }

  function sample() {
    return {
      at: now(),
      memory: readMemory(),
      cpu: readCpu(),
      disk: readDisk(),
      uptime: readUptime(),
      network: rates?.network ?? null,
      gpu: rates?.gpu ?? null,
    };
  }

  return {
    sample,
    refresh,
    start(tick) {
      if (timer) return;
      timer = setInterval(tick, 5000);
      tick();
    },
    stop() {
      clearInterval(timer);
      timer = null;
      this.reset();
    },
    // 重新开始 CPU 基准（应用恢复后避免把休眠时间算成占用）。
    reset() {
      previousCpu = null;
      counters.stop();
      rates = null;
    },
    systemRoot,
  };
}

module.exports = { createSystemMonitor, systemRoot };
