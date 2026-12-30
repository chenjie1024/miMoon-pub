// IPC 领域测试共享桩：收集 handler 并构造最小 Electron 事件对象。
const assert = require('node:assert/strict');

function createIpcMain() {
  const handles = new Map();
  const listeners = new Map();
  const ipcMain = {
    handle(channel, handler) {
      assert.equal(handles.has(channel), false, `重复 handle: ${channel}`);
      handles.set(channel, handler);
    },
    on(channel, listener) {
      assert.equal(listeners.has(channel), false, `重复 on: ${channel}`);
      listeners.set(channel, listener);
    },
  };
  return { ipcMain, handles, listeners };
}

function eventFrom(sender) {
  return { sender };
}

module.exports = { createIpcMain, eventFrom };
