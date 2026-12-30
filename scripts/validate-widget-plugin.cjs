// 开发用插件校验：复用主进程的清单、资产与发布安全规则。
// 用法：node scripts/validate-widget-plugin.cjs <插件文件夹> [--publisher 名称] [--json]

const fs = require('fs');
const os = require('os');
const path = require('path');
const publish = require('../electron/main/services/widget-repository/publish.cjs');
const { BUILTIN_WIDGETS } = require('../electron/main/services/widget-plugins/builtin.cjs');

function parseArgs(argv) {
  const args = { folder: '', publisher: '', json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--json') {
      args.json = true;
      continue;
    }
    if (value === '--publisher') {
      args.publisher = String(argv[index + 1] || '');
      index += 1;
      continue;
    }
    if (!value.startsWith('-') && !args.folder) args.folder = value;
  }
  return args;
}

// 模板目录名与 manifest.id 不一致；复制到同名临时目录再校验，保持发布规则严格。
function normalizeFolder(folder) {
  const target = path.resolve(folder);
  let manifest = null;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(target, 'widget.json'), 'utf8'));
  } catch (error) {
    return { folder: target, temp: '', error: `无法读取 widget.json：${error.message}` };
  }
  const id = String(manifest && manifest.id ? manifest.id : '');
  if (!id || path.basename(target) === id) return { folder: target, temp: '', error: '' };
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-plugin-check-'));
  const tempFolder = path.join(tempRoot, id);
  fs.cpSync(target, tempFolder, { recursive: true });
  return { folder: tempFolder, temp: tempRoot, error: '' };
}

function printHuman(result) {
  const summary = result.summary || {};
  console.log(`插件：${summary.name || '--'}（${summary.id || '--'}）`);
  console.log(`版本：${summary.version || '--'}  文件：${summary.files || 0} 个  ${summary.bytes || 0} 字节`);
  console.log(`说明：${summary.readme ? 'README.md 已包含' : '缺少 README.md'}  图标：${summary.icon ? '有' : '无'}  预览图：${summary.preview ? '有' : '无'}`);
  if (result.warnings.length) {
    console.log(`\n警告（${result.warnings.length}）：`);
    for (const item of result.warnings) {
      console.log(`  [warn] ${item.file || '插件'}${item.line ? ':' + item.line : ''} ${item.message}`);
    }
  }
  if (result.errors.length) {
    console.log(`\n阻断错误（${result.errors.length}）：`);
    for (const item of result.errors) {
      console.log(`  [error] ${item.file || '插件'}${item.line ? ':' + item.line : ''} ${item.message}`);
    }
  } else {
    console.log('\n校验通过，可以发布。');
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.folder) {
    console.error('用法：node scripts/validate-widget-plugin.cjs <插件文件夹> [--publisher 名称] [--json]');
    process.exit(2);
  }
  const normalized = normalizeFolder(args.folder);
  if (normalized.error) {
    console.error(normalized.error);
    process.exit(1);
  }
  const result = publish.validatePublishFolder(normalized.folder, {
    hostApiVersion: 1,
    builtinTypes: BUILTIN_WIDGETS.map((widget) => widget.type),
    publisherName: args.publisher,
  });
  const output = {
    ok: result.ok,
    errors: result.errors,
    warnings: result.warnings,
    summary: {
      id: result.manifest ? result.manifest.id : '',
      name: result.manifest ? result.manifest.name : '',
      version: result.manifest ? result.manifest.version : '',
      files: result.files.length,
      bytes: result.totalBytes,
      readme: Boolean(result.readmePath),
      preview: Boolean(result.previewPath),
      icon: Boolean(result.manifest && result.manifest.icon),
    },
  };
  if (normalized.temp) {
    try {
      fs.rmSync(normalized.temp, { recursive: true, force: true });
    } catch {
      // 临时目录清理失败不影响结果。
    }
  }
  if (args.json) console.log(JSON.stringify(output, null, 2));
  else printHuman(output);
  process.exit(output.ok ? 0 : 1);
}

main();
