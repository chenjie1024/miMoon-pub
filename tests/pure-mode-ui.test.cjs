// 纯净模式 UI：设置页独立页签、说明与开关，以及托盘菜单高度适配。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('设置页提供独立的纯净模式页，位于网络与关于之间', () => {
  const view = read('src/features/settings/SettingsView.js');
  assert.match(view, /DEFAULT = \{[\s\S]*?pureMode: false,[\s\S]*?\};/);
  const pages = view.slice(view.indexOf('const PAGES = ['), view.indexOf('const SettingsView = {'));
  const network = pages.indexOf("id: 'network'");
  const pure = pages.indexOf("id: 'pure', name: '纯净模式'");
  const about = pages.indexOf("id: 'about'");
  assert.ok(network >= 0 && pure > network && about > pure, '纯净模式页应位于网络与关于之间');
  const pureEntry = pages.slice(pure, about);
  assert.match(pureEntry, /icon:\s*'[^']+'/);
  assert.doesNotMatch(pureEntry, /separate:\s*true/, '纯净模式不额外加分隔线，保留关于前的分组');
  assert.match(pages.slice(about), /separate:\s*true/, '关于仍保持独立分组');
});

test('纯净模式页包含说明文案与可访问的开关，切换时立即保存', () => {
  const view = read('src/features/settings/SettingsView.js');
  const start = view.indexOf(`<div v-else-if="view === 'pure'"`);
  const end = view.indexOf(`<div v-else-if="view === 'about'"`, start);
  assert.ok(start >= 0 && end > start, '缺少纯净模式页模板');
  assert.match(view, /<div v-else-if="view === 'about'" class="settings-body about">/);
  const page = view.slice(start, end);
  for (const text of [
    '开启后自动窗口全部隐藏，仅保留托盘入口：右键菜单与左键工作台。',
    '开启时保留当前正在使用的窗口；关闭后自动恢复悬浮球、灵动岛、便签等窗口。',
    '悬浮球、灵动岛、通知、便签、日历桌面、快捷应用、上屏组件与消息球等自动窗口不再出现。',
    '从托盘菜单或快捷键打开的功能仍会正常显示。',
    '定时提醒、消息监听、更新检查与划词翻译不再弹出窗口，但会继续在后台工作。',
  ]) {
    assert.ok(page.includes(text), `缺少文案：${text}`);
  }
  assert.match(page, /class="mi-toggle"/);
  assert.match(page, /role="switch"/);
  assert.match(page, /:checked="pureModeOn"/);
  assert.match(page, /:aria-checked="pureModeOn"/);
  assert.match(page, /aria-label="纯净模式"/);
  assert.match(page, /@change="update\(\{ pureMode: \$event\.target\.checked \}\)"/);
  assert.match(view, /const pureModeOn = computed\(\(\) => settings\.pureMode === true\)/);
  const ret = view.slice(view.lastIndexOf('return {'));
  assert.match(ret, /\bpureModeOn,/, 'pureModeOn 需暴露给模板');
  assert.match(view, /if \(view\.value === 'pure'\)/);
});

test('纯净模式样式限定在设置面板内，沿用现有开关与卡片变量', () => {
  const css = read('src/features/settings/settings.css');
  const start = css.indexOf('/* 纯净模式：');
  const end = css.indexOf('@media (max-width: 880px)', start);
  assert.ok(start >= 0 && end > start, '缺少纯净模式样式');
  const block = css.slice(start, end);
  assert.doesNotMatch(block, /@font-face|!important/);
  for (const selector of [
    '.settings-main > .settings-body.pure > .pure-hero',
    '.settings-body.pure > .pure-hero.on',
    '.pure-hero-main',
    '.pure-switch .mi-toggle',
    '.pure-notes.on .pure-note-icon',
    '.pure-note b',
  ]) {
    assert.ok(block.includes(selector), `缺少样式：${selector}`);
  }
  assert.match(block, /var\(--settings-sheet\)/);
  assert.match(block, /var\(--accent-soft\)/);
});

test('托盘菜单窗口高度可容纳新增的纯净模式行', () => {
  const win = read('electron/main/windows/tray-menu-window.cjs');
  const css = read('src/features/tray-menu/tray-menu.css');
  const match = /const TRAY_MENU_HEIGHT = (\d+);/.exec(win);
  assert.ok(match, '缺少 TRAY_MENU_HEIGHT');
  const height = Number(match[1]);
  assert.match(css, /\.tray-item\s*\{[^}]*height:\s*30px;/);
  // 主面板 11 行 × 30 + 2 道分隔 × 11 + 内边距与边框 14 = 366，上下各留至少 16px 阴影空间。
  assert.ok(height >= 366 + 32, `TRAY_MENU_HEIGHT=${height} 会裁剪 11 行菜单`);
});
