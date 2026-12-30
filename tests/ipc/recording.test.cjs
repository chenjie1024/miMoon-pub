const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createIpcMain } = require('./helpers.cjs');

function harness(options = {}) {
  const { ipcMain, handles } = createIpcMain();
  const events = [];
  const keys = new Map();
  const windows = [];
  let request;
  const source = { id: 'screen:7:0', display_id: '7' };
  const electron = {
    desktopCapturer: { getSources: async () => [source] },
    globalShortcut: {
      isRegistered: (key) => keys.has(key),
      register: (key, fn) => {
        keys.set(key, fn);
        return true;
      },
      unregister: (key) => keys.delete(key),
    },
    session: {
      defaultSession: {
        setDisplayMediaRequestHandler: (handler) => {
          request = handler;
        },
      },
    },
    screen: { screenToDipPoint: ({ x, y }) => ({ x: x / 2, y: y / 2 }) },
    shell: { showItemInFolder: (target) => events.push(['reveal', target]) },
  };
  const original = Module._load;
  let registerRecording;
  try {
    Module._load = function (name, ...rest) {
      return name === 'electron' ? electron : original.call(this, name, ...rest);
    };
    ({ registerRecording } = require('../../electron/main/ipc/recording.cjs'));
  } finally {
    delete require.cache[require.resolve('../../electron/main/ipc/recording.cjs')];
    Module._load = original;
  }
  const sender = { mainFrame: {}, send: (channel, data) => events.push([channel, data]) };
  const entry = {
    win: {
      webContents: sender,
      isDestroyed: () => false,
      setShape: (shape) => windows.push(['shape', shape]),
      hide: () => windows.push('hide'),
      setFocusable: (enabled) => windows.push(['focusable', enabled]),
      setBounds: (bounds) => windows.push(bounds),
      showInactive: () => windows.push('inactive'),
      focus: () => windows.push('focus'),
    },
    display: { id: 7, bounds: { x: -100, y: 0, width: 100, height: 100 } },
  };
  const shot = { overlays: new Map([[7, entry]]) };
  const service = registerRecording(ipcMain, {
    captureEntryForSender: (target) => (target === sender ? entry : null),
    current: () => shot,
    foreground: () => ({ name: 'Example', title: 'Test' }),
    shotSaveDir: options.shotSaveDir,
    recordingSaveDir: options.recordingSaveDir,
    screenshot: {
      physicalSize: () => ({ width: 200, height: 200 }),
      sanitizeShotRect: (rect) => rect,
      ...(options.savePng ? { savePng: options.savePng } : {}),
    },
    startShot: options.startShot,
    panel: options.panel,
  });
  function authorize(frame) {
    let result;
    request({ frame, videoRequested: true, audioRequested: true }, (streams) => {
      result = streams;
    });
    return result;
  }
  return { service, handles, sender, source, events, authorize, keys, windows };
}

test('采集限当前主 frame 使用一次，步骤录制不授权音频，控制区和屏幕外的点击不记录', async () => {
  const { service, handles, sender, source, events, authorize } = harness();
  const prepare = handles.get('recording:prepare');
  assert.equal(await prepare({ sender: {} }, { mode: 'steps' }), false);
  assert.equal(await prepare({ sender }, { mode: 'steps', audio: true }), true);
  assert.equal(await prepare({ sender }, { mode: 'scroll' }), false);
  assert.equal(authorize({}), null);
  assert.deepEqual(authorize(sender.mainFrame), { video: source });
  assert.equal(authorize(sender.mainFrame), null);
  const control = handles.get('recording:control');
  await control({ sender }, 'shape', { x: 0, y: 0, width: 20, height: 20 });
  for (const x of [-210, -190, -100, 10])
    service.pointer({ phase: 'down', type: 'right', x, y: 24 });
  assert.deepEqual(events, [
    ['recording:pointer', { type: 'right', x: 100, y: 24, app: 'Example', title: 'Test' }],
  ]);
  assert.equal(await control({ sender: {} }, 'dispose'), false);
  await control({ sender }, 'dispose');
  service.pointer({ phase: 'down', type: 'right', x: -100, y: 24 });
  assert.equal(events.length, 1);
});

test('长截图按显示器位置缩小预览、放回焦点，更新尺寸不重复抢焦点，退出后还原编辑器', async () => {
  const { handles, sender, events, keys, windows } = harness();
  const control = handles.get('recording:control');
  await handles.get('recording:prepare')({ sender }, { mode: 'scroll' });
  const rect = { x: 12, y: 8, width: 24, height: 40 };
  await control({ sender }, 'shape', rect);
  const escape = keys.get('Escape');
  await control({ sender }, 'shape', { ...rect, height: 55 });
  assert.equal(keys.get('Escape'), escape);
  assert.deepEqual(windows, [
    'hide',
    ['focusable', false],
    { ...rect, x: -88 },
    'inactive',
    { ...rect, x: -88, height: 55 },
  ]);
  escape();
  assert.deepEqual(events, [['shot:action', 'cancel-scroll']]);
  await control({ sender }, 'dispose');
  assert.equal(keys.size, 0);
  assert.deepEqual(windows.slice(-3), [
    { x: -100, y: 0, width: 100, height: 100 },
    ['focusable', true],
    'focus',
  ]);
});

test('关闭整个截图会话时只清理长截图自己注册的快捷键', async () => {
  const { handles, sender, keys, service } = harness();
  const previous = () => {};
  for (const occupied of [false, true]) {
    if (occupied) keys.set('Escape', previous);
    await handles.get('recording:prepare')({ sender }, { mode: 'scroll' });
    await handles.get('recording:control')({ sender }, 'shape', {
      x: 0,
      y: 0,
      width: 40,
      height: 40,
    });
    service.dispose();
    assert.equal(keys.get('Escape'), occupied ? previous : undefined);
  }
});

test('录屏选区在采集开始前就能设置命中形状，其余桌面保持可操作', async () => {
  const { handles, sender, windows } = harness();
  const control = handles.get('recording:control');
  const area = { x: 90, y: 50, width: 42, height: 22 };
  const strips = [
    area,
    { x: area.x, y: area.y, width: area.width, height: 3 },
    { x: area.x, y: area.y + area.height - 3, width: area.width, height: 3 },
  ];
  assert.equal(await control({ sender: {} }, 'shape', strips), false);
  assert.equal(await control({ sender }, 'append', Buffer.from([1, 2, 3])), false);
  await control({ sender }, 'shape', null);
  await control({ sender }, 'shape', strips);
  assert.deepEqual(windows, [['shape', []], 'focus', ['shape', strips]]);
  // 面板可以先于采集取得窗口形状；进入采集时再次同步不会丢形状。
  await handles.get('recording:prepare')({ sender }, { mode: 'steps' });
  await control({ sender }, 'shape', strips);
  assert.deepEqual(windows[windows.length - 1], ['shape', strips]);
});

test('录屏窗口形状条目数量受限，空数组退出录屏时让窗口重新获得焦点', async () => {
  const { handles, sender, windows } = harness();
  const control = handles.get('recording:control');
  const many = Array.from({ length: 30 }, (_, index) => ({
    x: index,
    y: 0,
    width: 3,
    height: 3,
  }));
  await control({ sender }, 'shape', many);
  const shaped = windows.find((item) => Array.isArray(item) && item[0] === 'shape');
  assert.equal(shaped[1].length, 24);
  await control({ sender }, 'shape', []);
  assert.deepEqual(windows.slice(-2), [['shape', []], 'focus']);
});

test('录屏快捷键命令只转发给正在录制的窗口，非录屏与无效命令不发送', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-recording-command-'));
  try {
    const { handles, sender, events, service } = harness({ shotSaveDir: () => dir });
    assert.equal(service.command('toggle'), false);
    await handles.get('recording:prepare')({ sender }, { mode: 'steps' });
    assert.equal(service.command('toggle'), false);
    service.dispose();
    await handles.get('recording:prepare')({ sender }, { mode: 'video' });
    assert.equal(service.command('bogus'), false);
    assert.equal(service.command('toggle'), true);
    assert.equal(service.command('stop'), true);
    assert.deepEqual(events, [
      ['recording:command', 'toggle'],
      ['recording:command', 'stop'],
    ]);
    service.dispose();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 });
  }
});

test('录屏分段在同一会话保存多个文件，录屏列表可重命名、显示并删除', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-recording-library-'));
  try {
    const { handles, sender, events, service } = harness({ shotSaveDir: () => dir });
    const control = handles.get('recording:control');
    const library = handles.get('recording:library');
    await handles.get('recording:prepare')({ sender }, { mode: 'video' });
    await control({ sender }, 'append', Buffer.from('first'));
    assert.equal(await control({ sender }, 'segment'), true);
    await control({ sender }, 'append', Buffer.from('second'));
    const paths = await control({ sender }, 'save', false);
    assert.equal(paths.length, 2);
    assert.match(path.basename(paths[0]), /^miMoon_\d+_1\.webm$/);
    assert.match(path.basename(paths[1]), /^miMoon_\d+_2\.webm$/);
    assert.equal(fs.readFileSync(paths[0], 'utf8'), 'first');
    assert.equal(fs.readFileSync(paths[1], 'utf8'), 'second');
    assert.deepEqual(await control({ sender }, 'save', false), paths);

    const listed = await library({ sender }, 'list');
    assert.equal(listed.length, 2);
    assert.deepEqual(
      listed.map((item) => item.name).sort(),
      paths.map((item) => path.basename(item)).sort()
    );
    const renamed = await library({ sender }, 'rename', {
      name: path.basename(paths[0]),
      nextName: '周末录屏',
    });
    assert.equal(renamed.ok, true);
    assert.equal(fs.existsSync(path.join(dir, '周末录屏.webm')), true);
    assert.equal(fs.existsSync(paths[0]), false);
    assert.equal(
      (
        await library({ sender }, 'rename', {
          name: '周末录屏.webm',
          nextName: '..\\逃逸',
        })
      ).ok,
      false
    );
    assert.equal(
      await library({ sender }, 'reveal', { name: '周末录屏.webm' }).then((r) => r.ok),
      true
    );
    assert.deepEqual(events.at(-1), ['reveal', path.join(dir, '周末录屏.webm')]);
    assert.equal(
      await library({ sender }, 'remove', { name: '周末录屏.webm' }).then((r) => r.ok),
      true
    );
    assert.equal(fs.existsSync(path.join(dir, '周末录屏.webm')), false);
    assert.equal((await library({ sender }, 'list')).length, 1);
    assert.deepEqual(await library({ sender: {} }, 'list'), []);
    assert.equal((await library({ sender: {} }, 'remove', { name: 'x.webm' })).ok, false);
    service.dispose();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 });
  }
});

test('录屏工具箱截图与多格式导出只接受合法数据，不覆盖已有副本', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-recording-export-'));
  const shotPng = path.join(dir, 'shot.png');
  try {
    const { handles, sender, service } = harness({
      shotSaveDir: () => dir,
      savePng: (bytes) => {
        fs.writeFileSync(shotPng, bytes);
        return shotPng;
      },
    });
    const control = handles.get('recording:control');
    const library = handles.get('recording:library');
    await handles.get('recording:prepare')({ sender }, { mode: 'video' });
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(8)]);
    const shot = await control({ sender }, 'screenshot', png);
    assert.equal(shot.ok, true);
    assert.equal(shot.path, shotPng);
    assert.deepEqual(fs.readFileSync(shotPng), png);
    assert.equal(
      (await control({ sender }, 'screenshot', Buffer.from('not-png'))).error,
      '截图数据无效'
    );
    await control({ sender }, 'append', Buffer.from('video'));
    const paths = await control({ sender }, 'save', false);
    const name = path.basename(paths[0]);
    const first = await library({ sender }, 'export-save', {
      name,
      format: 'mp4',
      bytes: Buffer.from('mp4-bytes'),
    });
    assert.equal(first.ok, true);
    assert.equal(first.name, name.replace(/\.webm$/, '.mp4'));
    assert.equal(fs.readFileSync(first.path, 'utf8'), 'mp4-bytes');
    const second = await library({ sender }, 'export-save', {
      name,
      format: 'mp4',
      bytes: Buffer.from('second'),
    });
    assert.equal(second.name, name.replace(/\.webm$/, '-1.mp4'));
    assert.equal(
      (await library({ sender }, 'export-save', { name, format: 'avi', bytes: Buffer.from('x') }))
        .error,
      '导出数据无效'
    );
    assert.equal(
      (
        await library({ sender }, 'export-save', {
          name: '..\\逃逸.webm',
          format: 'mp4',
          bytes: Buffer.from('x'),
        })
      ).error,
      '导出数据无效'
    );
    service.dispose();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 });
  }
});

test('录屏列表入口只响应截图面板窗口并打开列表视图', async () => {
  const calls = [];
  const { handles, sender } = harness({
    panel: () => ({ webContents: sender }),
    startShot: (value) => {
      calls.push(value);
      return true;
    },
  });
  const open = handles.get('recording:library-open');
  assert.equal(await open({ sender: {} }), false);
  assert.equal(await open({ sender }), true);
  assert.deepEqual(calls, [{ recordings: true }]);
});

test('录屏按设置发送鼠标点击与键盘按键的叠加事件，关闭时不发送', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-recording-input-'));
  try {
    const { handles, sender, events, service } = harness({ shotSaveDir: () => dir });
    const control = handles.get('recording:control');
    await handles.get('recording:prepare')(
      { sender },
      {
        mode: 'video',
        mouseEffect: 'ripple',
        showKeys: true,
      }
    );
    await control({ sender }, 'shape', { x: 0, y: 0, width: 20, height: 20 });
    events.length = 0;
    service.pointer({ phase: 'down', type: 'left', x: -100, y: 24 });
    service.pointer({ phase: 'down', type: 'middle', x: -100, y: 24 });
    service.pointer({ phase: 'up', type: 'left', x: -100, y: 24 });
    assert.equal(service.key({ vkCode: 65 }), true);
    assert.equal(service.key({ vkCode: 32 }), true);
    assert.equal(service.key({ vkCode: 83, modifierMask: 5 }), true);
    assert.equal(service.key({ vkCode: 0 }), false);
    assert.deepEqual(events, [
      ['recording:input', { kind: 'click', x: 100, y: 24 }],
      ['recording:input', { kind: 'key', label: 'A' }],
      ['recording:input', { kind: 'key', label: 'Space' }],
      ['recording:input', { kind: 'key', label: 'Ctrl + Shift + S' }],
    ]);
    service.dispose();

    await handles.get('recording:prepare')({ sender }, { mode: 'video' });
    await control({ sender }, 'shape', { x: 0, y: 0, width: 20, height: 20 });
    events.length = 0;
    service.pointer({ phase: 'down', type: 'left', x: -100, y: 24 });
    assert.equal(service.key({ vkCode: 65 }), false);
    assert.deepEqual(events, []);
    service.dispose();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 });
  }
});

test('录屏保存优先使用独立的录屏目录', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-recording-dir-'));
  const shotDir = path.join(dir, 'shots');
  const recordingDir = path.join(dir, 'recordings');
  try {
    const { handles, sender, service } = harness({
      shotSaveDir: () => shotDir,
      recordingSaveDir: () => recordingDir,
    });
    await handles.get('recording:prepare')({ sender }, { mode: 'video' });
    await handles.get('recording:control')({ sender }, 'append', Buffer.from('video'));
    const paths = await handles.get('recording:control')({ sender }, 'save', false);
    assert.equal(paths.length, 1);
    assert.equal(path.dirname(paths[0]), recordingDir);
    assert.equal(fs.readFileSync(paths[0], 'utf8'), 'video');
    service.dispose();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 });
  }
});
