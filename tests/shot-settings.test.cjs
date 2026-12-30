// 截图设置校验：快捷键规范化、侧键白名单、数值范围与保存目录。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createSettingsStore } = require('../electron/main/services/settings-store.cjs');
const { DEFAULTS } = require('../electron/main/constants.cjs');

test('截图设置的默认值可以直接使用', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-shot-settings-'));
  try {
    const store = createSettingsStore(
      path.join(dir, 'mimoon.db'),
      path.join(dir, 'settings.json')
    );
    const settings = store.load();
    assert.equal(settings.shotHotkey, 'Alt+Shift+A');
    assert.equal(settings.pinHotkey, 'Alt+Shift+V');
    assert.equal(settings.recordingHotkey, 'Ctrl+Alt+R');
    assert.equal(settings.recordingPauseHotkey, 'Ctrl+Alt+P');
    assert.equal(settings.recordingStopHotkey, 'Ctrl+Alt+S');
    assert.equal(settings.recordingSegmentMinutes, 0);
    assert.equal(settings.recordingSaveDir, '');
    assert.equal(settings.recordingShowMouse, false);
    assert.equal(settings.recordingMouseEffect, 'ripple');
    assert.equal(settings.recordingShowKeys, false);
    assert.equal(settings.recordingResolution, 'source');
    assert.equal(settings.recordingFps, 30);
    assert.equal(settings.recordingQuality, 'standard');
    assert.equal(settings.shotMouseButton, '');
    assert.equal(settings.pinMouseButton, '');
    assert.equal(settings.shotAutoSave, false);
    assert.equal(settings.shotHistoryLimit, 10);
    assert.equal(store.set({ ...settings, shotHistoryLimit: 0 }).shotHistoryLimit, 0);
    assert.equal(store.set({ ...settings, shotHistoryLimit: 999 }).shotHistoryLimit, 50);
    assert.equal(settings.shotHideSelf, true);
    assert.equal(settings.shotColor, DEFAULTS.shotColor);
    assert.equal(settings.shotLineWidth, DEFAULTS.shotLineWidth);
    assert.equal(settings.shotMosaicSize, DEFAULTS.shotMosaicSize);
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 });
  }
});

test('快捷键与侧键二选一：侧键优先，键盘组合写入时清空侧键', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-shot-settings-'));
  try {
    const store = createSettingsStore(
      path.join(dir, 'mimoon.db'),
      path.join(dir, 'settings.json')
    );

    const mouseBinding = store.set({
      shotHotkey: 'shift+alt+a',
      shotMouseButton: 'XBUTTON2',
    });
    assert.equal(mouseBinding.shotMouseButton, 'xbutton2');
    assert.equal(mouseBinding.shotHotkey, '');

    const keyboardBinding = store.set({
      ...mouseBinding,
      shotHotkey: 'ctrl+printscreen',
      shotMouseButton: '',
    });
    assert.equal(keyboardBinding.shotHotkey, 'Ctrl+PrintScreen');
    assert.equal(keyboardBinding.shotMouseButton, '');

    const cleared = store.set({ ...keyboardBinding, shotHotkey: '' });
    assert.equal(cleared.shotHotkey, '');
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 });
  }
});

test('快捷键、数值与目录在主进程侧被清洗', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-shot-settings-'));
  try {
    const store = createSettingsStore(
      path.join(dir, 'mimoon.db'),
      path.join(dir, 'settings.json')
    );
    const next = store.set({
      shotHotkey: 'shift+alt+a',
      pinHotkey: '',
      recordingHotkey: 'ctrl+alt+r',
      recordingPauseHotkey: 'ctrl+alt+p',
      recordingStopHotkey: 'alt+ctrl+s',
      recordingSegmentMinutes: 30,
      recordingSaveDir: 'relative-folder',
      recordingShowMouse: true,
      recordingMouseEffect: 'circle',
      recordingShowKeys: true,
      recordingResolution: '4k',
      recordingFps: 60,
      recordingQuality: 'high',
      shotMouseButton: '',
      pinMouseButton: 'middle',
      shotAutoSave: true,
      shotSaveDir: 'relative-folder',
      shotHideSelf: false,
      shotColor: '#00ff88',
      shotLineWidth: 99,
      shotMosaicSize: 200,
    });
    assert.equal(next.shotHotkey, 'Alt+Shift+A');
    assert.equal(next.pinHotkey, '');
    assert.equal(next.recordingHotkey, 'Ctrl+Alt+R');
    assert.equal(next.recordingPauseHotkey, 'Ctrl+Alt+P');
    assert.equal(next.recordingStopHotkey, 'Ctrl+Alt+S');
    assert.equal(next.recordingSegmentMinutes, 30);
    assert.equal(store.set({ ...next, recordingSegmentMinutes: 7 }).recordingSegmentMinutes, 0);
    assert.equal(store.set({ ...next, recordingSegmentMinutes: 60 }).recordingSegmentMinutes, 60);
    assert.equal(next.recordingSaveDir, '');
    assert.equal(next.recordingShowMouse, true);
    assert.equal(next.recordingMouseEffect, 'circle');
    assert.equal(next.recordingShowKeys, true);
    assert.equal(next.recordingResolution, '4k');
    assert.equal(next.recordingFps, 60);
    assert.equal(next.recordingQuality, 'high');
    assert.equal(store.set({ ...next, recordingResolution: '8k' }).recordingResolution, 'source');
    assert.equal(store.set({ ...next, recordingFps: 144 }).recordingFps, 30);
    assert.equal(store.set({ ...next, recordingQuality: 'lossless' }).recordingQuality, 'standard');
    assert.equal(
      store.set({ ...next, recordingMouseEffect: 'sparkles' }).recordingMouseEffect,
      'ripple'
    );
    assert.equal(next.shotMouseButton, '');
    assert.equal(next.pinMouseButton, '');
    assert.equal(next.shotAutoSave, true);
    assert.equal(next.shotSaveDir, '');
    assert.equal(next.shotHideSelf, false);
    assert.equal(next.shotColor, '#00ff88');
    assert.equal(next.shotLineWidth, 12);
    assert.equal(next.shotMosaicSize, 40);

    const absolute = store.set({
      ...next,
      shotSaveDir: '  "D:\\截图\\miMoon"  ',
    });
    assert.equal(absolute.shotSaveDir, 'D:\\截图\\miMoon');
    const recordingDir = store.set({
      ...next,
      recordingSaveDir: '  D:\\录屏\\miMoon  ',
    });
    assert.equal(recordingDir.recordingSaveDir, 'D:\\录屏\\miMoon');
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 });
  }
});
