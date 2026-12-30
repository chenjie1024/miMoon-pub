// 构建前准备：把运行时文件复制到 .build/app，并去掉我们自己源码里的注释。
// vendor 是第三方构建产物，不处理；docs / tests / scripts 不进入安装包。

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { buildPreload } = require('./build-preload.cjs');

const ROOT = path.resolve(__dirname, '..');
const BUILD_DIR = path.join(ROOT, '.build');
const APP_DIR = path.join(BUILD_DIR, 'app');
const TEXT_EXTENSIONS = new Set(['.js', '.cjs', '.css', '.html']);

// 正则字面量前面可能出现的字符与关键字：用来判断 `/` 是正则开头还是除号。
// 判断错时只会少删一段注释，不会改写代码，因此宁可从宽。
const REGEX_PREFIX_CHARS = new Set([
  '', '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '~', '^', '<', '>', '/',
]);
const REGEX_PREFIX_WORDS = new Set([
  'return', 'typeof', 'case', 'in', 'of', 'instanceof', 'new', 'delete', 'void',
  'do', 'else', 'yield', 'await', 'throw',
]);

// 已经输出的内容里，最后一个有效记号（跳过空白与被清空的注释）。
function lastToken(raw) {
  let end = raw.length - 1;
  while (end >= 0 && /\s/.test(raw[end])) end -= 1;
  if (end < 0) return { char: '', word: '' };
  const char = raw[end];
  if (!/[A-Za-z0-9_$]/.test(char)) return { char, word: '' };
  let start = end;
  while (start >= 0 && /[A-Za-z0-9_$]/.test(raw[start])) start -= 1;
  return { char, word: raw.slice(start + 1, end + 1) };
}

// `/` 出现在这些记号之后时按正则处理。
function regexAllowed(raw) {
  const { char, word } = lastToken(raw);
  if (word && REGEX_PREFIX_WORDS.has(word)) return true;
  return REGEX_PREFIX_CHARS.has(char);
}

// 删除 JS/CJS 注释；保留字符串、模板字符串、正则字面量与换行，避免改变行号。
function stripJs(source) {
  let output = '';
  let index = 0;
  let removed = 0;
  const length = source.length;
  while (index < length) {
    const char = source[index];
    const next = source[index + 1];

    // 正则字面量：整段原样保留，避免把里面的 `\/`、`//` 误当成注释。
    if (char === '/' && next !== '/' && next !== '*' && regexAllowed(output)) {
      output += char;
      index += 1;
      let inClass = false;
      let closed = false;
      while (index < length) {
        const current = source[index];
        output += current;
        index += 1;
        if (current === '\\' && index < length) {
          output += source[index];
          index += 1;
          continue;
        }
        if (current === '\n') break;
        if (current === '[') inClass = true;
        else if (current === ']') inClass = false;
        else if (current === '/' && !inClass) {
          closed = true;
          break;
        }
      }
      // 只在真正闭合时吃掉 flags，避免误判时把下一行的代码当成 flag 跳过。
      if (closed) {
        while (index < length && /[a-z]/i.test(source[index])) {
          output += source[index];
          index += 1;
        }
      }
      continue;
    }

    if (char === '/' && next === '/') {
      output += '  ';
      index += 2;
      removed += 2;
      while (index < length && source[index] !== '\n') {
        output += ' ';
        index += 1;
        removed += 1;
      }
      continue;
    }

    if (char === '/' && next === '*') {
      output += '  ';
      index += 2;
      removed += 2;
      while (index < length) {
        if (source[index] === '*' && source[index + 1] === '/') {
          output += '  ';
          index += 2;
          removed += 2;
          break;
        }
        output += source[index] === '\n' ? '\n' : ' ';
        index += 1;
        removed += 1;
      }
      continue;
    }

    if (char === "'" || char === '"') {
      const quote = char;
      output += char;
      index += 1;
      while (index < length) {
        const current = source[index];
        output += current;
        if (current === '\\' && index + 1 < length) {
          output += source[index + 1];
          index += 2;
          continue;
        }
        index += 1;
        if (current === quote) break;
      }
      continue;
    }

    if (char === '`') {
      output += char;
      index += 1;
      while (index < length) {
        const current = source[index];
        output += current;
        if (current === '\\' && index + 1 < length) {
          output += source[index + 1];
          index += 2;
          continue;
        }
        index += 1;
        if (current === '`') break;
      }
      continue;
    }

    output += char;
    index += 1;
  }
  return { output, removed };
}

// 删除 CSS 注释；保留字符串。
function stripCss(source) {
  let output = '';
  let index = 0;
  const length = source.length;
  while (index < length) {
    const char = source[index];
    const next = source[index + 1];
    if (char === '/' && next === '*') {
      output += '  ';
      index += 2;
      while (index < length) {
        if (source[index] === '*' && source[index + 1] === '/') {
          output += '  ';
          index += 2;
          break;
        }
        output += source[index] === '\n' ? '\n' : ' ';
        index += 1;
      }
      continue;
    }
    if (char === "'" || char === '"') {
      const quote = char;
      output += char;
      index += 1;
      while (index < length) {
        const current = source[index];
        output += current;
        if (current === '\\' && index + 1 < length) {
          output += source[index + 1];
          index += 2;
          continue;
        }
        index += 1;
        if (current === quote) break;
      }
      continue;
    }
    output += char;
    index += 1;
  }
  return output;
}

// 删除 HTML 注释，保留换行。
function stripHtml(source) {
  return source.replace(/<!--[\s\S]*?-->/g, (match) => match.replace(/[^\n]/g, ' '));
}

function ensureDirectory(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function copyText(sourcePath, destinationPath) {
  const extension = path.extname(sourcePath).toLowerCase();
  const source = fs.readFileSync(sourcePath, 'utf8');
  let output = source;
  if (extension === '.js' || extension === '.cjs') output = stripJs(source).output;
  else if (extension === '.css') output = stripCss(source);
  else if (extension === '.html') output = stripHtml(source);
  ensureDirectory(path.dirname(destinationPath));
  fs.writeFileSync(destinationPath, output, 'utf8');
}

function copyTree(sourceDir, destinationDir, options = {}) {
  const strip = options.strip !== false;
  ensureDirectory(destinationDir);
  for (const entry of fs.readdirSync(sourceDir, { withFileTypes: true })) {
    const sourcePath = path.join(sourceDir, entry.name);
    const destinationPath = path.join(destinationDir, entry.name);
    if (entry.isDirectory()) {
      copyTree(sourcePath, destinationPath, options);
      continue;
    }
    if (!entry.isFile()) continue;
    const extension = path.extname(entry.name).toLowerCase();
    if (strip && TEXT_EXTENSIONS.has(extension)) copyText(sourcePath, destinationPath);
    else fs.copyFileSync(sourcePath, destinationPath);
  }
}

function copySingle(sourcePath, destinationPath, strip) {
  ensureDirectory(path.dirname(destinationPath));
  if (strip) copyText(sourcePath, destinationPath);
  else fs.copyFileSync(sourcePath, destinationPath);
}

function writeMinimalPackage() {
  const original = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const minimal = {
    name: original.name,
    productName: original.productName || 'miMoon',
    version: original.version,
    description: original.description || '',
    author: original.author || '',
    license: original.license || '',
    main: original.main || 'electron/main/index.cjs',
  };
  fs.writeFileSync(path.join(APP_DIR, 'package.json'), `${JSON.stringify(minimal, null, 2)}\n`, 'utf8');
}

// 对所有打包后的 JS/CJS 做语法检查；去注释误伤时退回未去注释的原文。
function validateJavaScript() {
  const failures = [];
  const fallbacks = [];
  let checked = 0;

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const filePath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(filePath);
        continue;
      }
      if (!/\.(js|cjs)$/i.test(entry.name)) continue;
      if (filePath.startsWith(`${path.join(APP_DIR, 'vendor')}${path.sep}`)) continue;
      // 用 inherit 而不是捕获 stdout/stderr：受限沙箱里管道 stdio 会被拒绝，
      // 这里只需要退出码，语法错误交给 node --check 自己打印。
      const result = spawnSync(process.execPath, ['--check', filePath], {
        stdio: 'inherit',
        windowsHide: true,
      });
      checked += 1;
      if (result.status === 0) continue;
      // 兜底：去注释把代码改坏时，用原文覆盖后重新检查，保证打得出版。
      const originalPath = path.join(ROOT, path.relative(APP_DIR, filePath));
      if (fs.existsSync(originalPath)) {
        fs.copyFileSync(originalPath, filePath);
        const retry = spawnSync(process.execPath, ['--check', filePath], {
          stdio: 'inherit',
          windowsHide: true,
        });
        if (retry.status === 0) {
          fallbacks.push(path.relative(APP_DIR, filePath));
          continue;
        }
      }
      failures.push(`${path.relative(APP_DIR, filePath)}（node --check 退出码 ${result.status}）`);
    }
  }

  walk(APP_DIR);
  if (failures.length) {
    console.error('去注释后语法检查失败：');
    failures.forEach((failure) => console.error(failure));
    process.exit(1);
  }
  return { checked, fallbacks };
}

async function main() {
  fs.rmSync(APP_DIR, { recursive: true, force: true });
  ensureDirectory(APP_DIR);

  for (const dir of ['main', 'assets']) {
    copyTree(path.join(ROOT, 'electron', dir), path.join(APP_DIR, 'electron', dir));
  }
  await buildPreload(path.join(APP_DIR, 'electron', 'preload', 'bundle.cjs'));
  copyTree(path.join(ROOT, 'src'), path.join(APP_DIR, 'src'), { strip: true });
  copyTree(path.join(ROOT, 'vendor'), path.join(APP_DIR, 'vendor'), { strip: false });
  copySingle(path.join(ROOT, 'index.html'), path.join(APP_DIR, 'index.html'), true);
  copySingle(
    path.join(ROOT, 'THIRD_PARTY_NOTICES.md'),
    path.join(APP_DIR, 'THIRD_PARTY_NOTICES.md'),
    false
  );
  writeMinimalPackage();

  const { checked, fallbacks } = validateJavaScript();
  if (fallbacks.length) {
    console.warn(
      `以下文件去注释会破坏语法，已退回未去注释的原文：\n  ${fallbacks.join('\n  ')}`
    );
  }
  console.log(`已准备打包目录 .build/app（语法检查 ${checked} 个 JS/CJS，注释已去除）`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
