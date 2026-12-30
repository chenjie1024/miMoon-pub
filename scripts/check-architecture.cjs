// 架构门禁：IPC 契约、渲染层隔离、数据库连接边界与主进程入口行数预算。
// 只依赖 Node 内置模块，本地和 CI 使用同一套检查。

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const IPC_CHANNEL = /^[a-z0-9-]+:[a-z0-9-]+$/;
// 只降不升：拆分 electron/main/index.cjs 后同步下调该预算。
const MAIN_ENTRY_LINE_LIMIT = 8618;
const PRELOAD_ENTRY_LINE_LIMIT = 60;

// 只允许两个非应用主库的只读例外；应用业务 store 必须通过 electron/main/db。
const ALLOWED_DIRECT_DATABASE_FILES = new Set([
  // 旧版独立 workbench.db 的历史数据导入只读连接。
  'electron/main/services/workbench-store.cjs',
  // Windows 通知中心外部数据库只读访问，不属于应用数据库。
  'electron/main/services/message-notify-source.cjs',
]);

const errors = [];

function relative(file) {
  return path.relative(ROOT, file).replace(/\\/g, '/');
}

function walk(dir, predicate) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(full, predicate);
    return !predicate || predicate(full) ? [full] : [];
  });
}

function lineCount(text) {
  const normalized = text.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.length;
}

function collectIpc(files, patterns) {
  const records = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    const rel = relative(file);
    for (const { kind, regex } of patterns) {
      regex.lastIndex = 0;
      let match = regex.exec(text);
      while (match) {
        const line = text.slice(0, match.index).split(/\r?\n/).length;
        records.push({ kind, channel: match[1], file: rel, line });
        match = regex.exec(text);
      }
    }
  }
  return records;
}

function checkIpcContract() {
  const mainFiles = walk(path.join(ROOT, 'electron', 'main'), (file) => file.endsWith('.cjs'));
  const preloadFiles = walk(path.join(ROOT, 'electron', 'preload'), (file) =>
    file.endsWith('.cjs')
  );
  const mainCalls = collectIpc(mainFiles, [
    { kind: 'handle', regex: /\bipcMain\.(?:handle|handleOnce)\(\s*['"`]([^'"`]+)['"`]/g },
    { kind: 'on', regex: /\bipcMain\.(?:on|once)\(\s*['"`]([^'"`]+)['"`]/g },
  ]);
  const preloadCalls = collectIpc(preloadFiles, [
    { kind: 'invoke', regex: /\bipcRenderer\.(?:invoke)\(\s*['"`]([^'"`]+)['"`]/g },
    { kind: 'send', regex: /\bipcRenderer\.(?:send|sendSync)\(\s*['"`]([^'"`]+)['"`]/g },
  ]);

  const groups = {
    handle: mainCalls.filter((item) => item.kind === 'handle'),
    on: mainCalls.filter((item) => item.kind === 'on'),
    invoke: preloadCalls.filter((item) => item.kind === 'invoke'),
    send: preloadCalls.filter((item) => item.kind === 'send'),
  };

  for (const [kind, items] of Object.entries(groups)) {
    const seen = new Map();
    for (const item of items) {
      if (!IPC_CHANNEL.test(item.channel)) {
        errors.push(`非法 IPC 通道名 ${item.channel}（${item.file}:${item.line}）`);
      }
      const key = item.channel;
      if (seen.has(key)) {
        const first = seen.get(key);
        errors.push(
          `重复注册 ${kind} 通道 ${key}（${first.file}:${first.line} 与 ${item.file}:${item.line}）`
        );
      } else {
        seen.set(key, item);
      }
    }
  }

  function compare(leftName, rightName) {
    const left = new Set(groups[leftName].map((item) => item.channel));
    const right = new Set(groups[rightName].map((item) => item.channel));
    for (const channel of left) {
      if (!right.has(channel)) {
        errors.push(`主进程 ${leftName} 通道 ${channel} 缺少对应的 preload ${rightName} 调用`);
      }
    }
    for (const channel of right) {
      if (!left.has(channel)) {
        errors.push(`preload ${rightName} 通道 ${channel} 缺少对应的主进程 ${leftName} 处理`);
      }
    }
  }

  compare('handle', 'invoke');
  compare('on', 'send');

  return {
    main: mainCalls.length,
    preload: preloadCalls.length,
    handle: groups.handle.length,
    on: groups.on.length,
  };
}

function checkRendererIsolation() {
  const files = walk(path.join(ROOT, 'src'), (file) => file.endsWith('.js'));
  let violations = 0;
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    const rel = relative(file);
    const forbidden = [
      { regex: /\bipcRenderer\b/, message: '直接使用 ipcRenderer' },
      {
        regex:
          /\brequire\s*\(\s*['"](?:electron|node:[^'"]+|fs|path|os|crypto|child_process)['"]\s*\)/,
        message: '加载 Electron 或 Node 内置模块',
      },
    ];
    // shared 下的 UMD 模块为 Node 测试保留了受 module 守卫的 require，允许复用。
    if (rel.startsWith('src/features/')) {
      forbidden.push({
        regex: /\brequire\s*\(/,
        message: '功能视图使用 require',
      });
    }
    for (const rule of forbidden) {
      const match = rule.regex.exec(text);
      if (match) {
        violations += 1;
        const line = text.slice(0, match.index).split(/\r?\n/).length;
        errors.push(`渲染层隔离违规：${rel}:${line} ${rule.message}`);
      }
    }
  }
  return { files: files.length, violations };
}

function checkDatabaseBoundary() {
  const files = walk(path.join(ROOT, 'electron', 'main'), (file) => file.endsWith('.cjs'));
  const legacy = [];
  for (const file of files) {
    const rel = relative(file);
    if (rel.startsWith('electron/main/db/')) continue;
    const text = fs.readFileSync(file, 'utf8');
    if (!/\bnew\s+DatabaseSync\s*\(/.test(text)) continue;
    if (ALLOWED_DIRECT_DATABASE_FILES.has(rel)) {
      legacy.push(rel);
    } else {
      errors.push(`数据库边界违规：${rel} 直接打开 DatabaseSync，应通过 electron/main/db`);
    }
  }
  return { legacy };
}

function checkHotspots() {
  const entryPath = path.join(ROOT, 'electron', 'main', 'index.cjs');
  const preloadPath = path.join(ROOT, 'electron', 'preload', 'index.cjs');
  const entryText = fs.readFileSync(entryPath, 'utf8');
  const entryLines = lineCount(entryText);
  const preloadLines = lineCount(fs.readFileSync(preloadPath, 'utf8'));
  if (/\bipcMain\.(?:handle|handleOnce|on|once)\(/.test(entryText)) {
    errors.push(
      'electron/main/index.cjs 不再直接注册 IPC handler；请放到 electron/main/ipc/<domain>.cjs'
    );
  }
  if (entryLines > MAIN_ENTRY_LINE_LIMIT) {
    errors.push(
      `electron/main/index.cjs 已达 ${entryLines} 行，超过预算 ${MAIN_ENTRY_LINE_LIMIT} 行；请拆到领域模块`
    );
  }
  if (preloadLines > PRELOAD_ENTRY_LINE_LIMIT) {
    errors.push(
      `electron/preload/index.cjs 已达 ${preloadLines} 行，超过预算 ${PRELOAD_ENTRY_LINE_LIMIT} 行；API 请放到 electron/preload/api/`
    );
  }
  const largeViews = walk(
    path.join(ROOT, 'src', 'features'),
    (file) => file.endsWith('.js') && file.endsWith('View.js')
  )
    .map((file) => ({ file: relative(file), lines: lineCount(fs.readFileSync(file, 'utf8')) }))
    .filter((item) => item.lines >= 2000)
    .sort((left, right) => right.lines - left.lines);
  return { entryLines, preloadLines, largeViews };
}

const ipc = checkIpcContract();
const renderer = checkRendererIsolation();
const database = checkDatabaseBoundary();
const hotspots = checkHotspots();

if (errors.length) {
  console.error(`架构检查失败（${errors.length} 项）：`);
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('架构检查通过');
console.log(
  `- IPC 契约：主进程 ${ipc.main}（handle ${ipc.handle} / on ${ipc.on}），preload ${ipc.preload}`
);
console.log(`- 渲染层隔离：${renderer.files} 个文件，0 个违规`);
console.log(`- 数据库边界：${database.legacy.length} 个允许的只读例外，0 个业务直连`);
console.log(
  `- 入口预算：electron/main/index.cjs ${hotspots.entryLines}/${MAIN_ENTRY_LINE_LIMIT} 行，preload ${hotspots.preloadLines}/${PRELOAD_ENTRY_LINE_LIMIT} 行`
);
if (hotspots.largeViews.length) {
  console.log(
    `- 大视图提示：${hotspots.largeViews.map((item) => `${item.file}(${item.lines})`).join('、')}`
  );
}
