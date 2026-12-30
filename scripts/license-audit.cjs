// 许可证与字体资产扫描：检查依赖许可证、打包字体文件和 Vue 许可证声明。
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const APP_DIRS = ['src', 'electron', 'vendor', 'build'];
const FONT_EXTENSIONS = new Set(['.woff', '.woff2', '.ttf', '.otf', '.eot', '.ttc']);
const RISKY_LICENSE = /(^|[^a-z])(a?gpl|lgpl|sspl|busl|commons clause)([^a-z]|$)/i;

// 递归收集 node_modules 中的包信息。
function collectPackages(dir, packages, visited) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === '.bin') continue;
    const full = path.join(dir, entry.name);
    if (entry.name.startsWith('@')) {
      collectPackages(full, packages, visited);
      continue;
    }
    const manifestPath = path.join(full, 'package.json');
    if (fs.existsSync(manifestPath)) {
      try {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        const key = `${manifest.name || entry.name}@${manifest.version || 'unknown'}`;
        if (!visited.has(key)) {
          visited.add(key);
          packages.push({
            name: manifest.name || entry.name,
            version: manifest.version || 'unknown',
            license: normalizeLicense(manifest.license || manifest.licenses),
          });
        }
      } catch {
        // 单个损坏的依赖清单不影响整体扫描。
      }
    }
    const nested = path.join(full, 'node_modules');
    if (fs.existsSync(nested)) collectPackages(nested, packages, visited);
  }
}

// 将 package.json 中的 license 字段统一为字符串。
function normalizeLicense(value) {
  if (typeof value === 'string') return value.trim() || 'UNKNOWN';
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === 'string' ? item : item && item.type))
      .filter(Boolean)
      .join(' OR ') || 'UNKNOWN';
  }
  if (value && typeof value === 'object' && typeof value.type === 'string') return value.type;
  return 'UNKNOWN';
}

// 递归扫描应用目录中的字体文件和未使用的字体声明。
function scanFonts(dir, result) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      scanFonts(full, result);
      continue;
    }
    if (FONT_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      result.fontFiles.push(path.relative(ROOT, full));
    }
    if (/\.css$/i.test(entry.name)) {
      const css = fs.readFileSync(full, 'utf8');
      if (/@font-face\s*\{/i.test(css)) result.fontFaces.push(path.relative(ROOT, full));
    }
  }
}

// 执行许可证和字体扫描并输出摘要。
function main() {
  const packages = [];
  collectPackages(path.join(ROOT, 'node_modules'), packages, new Set());
  const licenseCounts = {};
  for (const item of packages) {
    licenseCounts[item.license] = (licenseCounts[item.license] || 0) + 1;
  }
  const risky = packages.filter((item) => RISKY_LICENSE.test(item.license));
  const fonts = { fontFiles: [], fontFaces: [] };
  for (const dir of APP_DIRS) scanFonts(path.join(ROOT, dir), fonts);
  const vue = path.join(ROOT, 'vendor', 'vue.global.prod.js');
  const vueText = fs.existsSync(vue) ? fs.readFileSync(vue, 'utf8') : '';
  const vueLicense = /@license\s+MIT/i.test(vueText) ? 'MIT' : 'NOT_FOUND';
  const packageJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

  console.log(
    JSON.stringify(
      {
        runtimeDependencies: packageJson.dependencies || {},
        devDependencies: packageJson.devDependencies || {},
        packagesScanned: packages.length,
        licenseCounts,
        riskyLicenses: risky,
        bundledFontFiles: fonts.fontFiles,
        bundledFontFaces: fonts.fontFaces,
        vendorVueLicense: vueLicense,
      },
      null,
      2
    )
  );
}

main();
