// 全局快捷键：每个动作只有一个绑定，可以是键盘组合，也可以是鼠标侧键。
// 录制期间先注销已有快捷键，避免按到旧组合时误触发截图。

const { globalShortcut } = require('electron');
const { normalizeAccelerator, normalizeMouseButton } = require('../../../src/shared/shortcuts.js');

const ACTIONS = [
  'shot',
  'pin',
  'search',
  'recording',
  'recordingPause',
  'recordingStop',
];
const ACTION_LABELS = {
  shot: '截图',
  pin: '贴图',
  search: '搜索',
  recording: '录屏',
  recordingPause: '暂停/继续录屏',
  recordingStop: '停止录屏',
};
const TRIGGER_COOLDOWN = 350;

// 快捷键服务：把当前绑定注册到系统，并把侧键事件映射到同一个动作。
function createShortcutService({ getSettings, onAction, onMouseCaptured, onStatus, isBusy }) {
  const registered = {
    shot: { kind: 'none', accelerator: '', mouse: '', ok: false, error: '' },
    pin: { kind: 'none', accelerator: '', mouse: '', ok: false, error: '' },
    search: { kind: 'none', accelerator: '', mouse: '', ok: false, error: '' },
    recording: { kind: 'none', accelerator: '', mouse: '', ok: false, error: '' },
    recordingPause: { kind: 'none', accelerator: '', mouse: '', ok: false, error: '' },
    recordingStop: { kind: 'none', accelerator: '', mouse: '', ok: false, error: '' },
  };
  let active = [];
  let recording = null;
  let lastTriggerAt = 0;

  // 每个动作对应的设置字段；本地搜索、录屏与录屏控制只支持键盘组合。
  function actionKeys(action) {
    if (action === 'search') return { hotkey: 'fileSearchHotkey', mouse: '' };
    if (action === 'recording') return { hotkey: 'recordingHotkey', mouse: '' };
    if (action === 'recordingPause') return { hotkey: 'recordingPauseHotkey', mouse: '' };
    if (action === 'recordingStop') return { hotkey: 'recordingStopHotkey', mouse: '' };
    return action === 'shot'
      ? { hotkey: 'shotHotkey', mouse: 'shotMouseButton' }
      : { hotkey: 'pinHotkey', mouse: 'pinMouseButton' };
  }

  // 当前注册状态快照。
  function status() {
    return {
      registered: {
        shot: { ...registered.shot },
        pin: { ...registered.pin },
        search: { ...registered.search },
        recording: { ...registered.recording },
        recordingPause: { ...registered.recordingPause },
        recordingStop: { ...registered.recordingStop },
      },
    };
  }

  // 触发一次动作；同一次按键只处理一次。截图进行中默认忽略，
  // 但贴图动作需要放行，让截图编辑界面直接通过贴图快捷键完成贴图。
  function trigger(action) {
    if (recording) return;
    if (typeof isBusy === 'function' && isBusy(action)) return;
    const now = Date.now();
    if (now - lastTriggerAt < TRIGGER_COOLDOWN) return;
    lastTriggerAt = now;
    onAction(action);
  }

  // 键盘组合注册失败时给出能看懂的描述。
  // globalShortcut.isRegistered 只表示“本应用是否已注册”，无法判断是谁占用；
  // 应用内重复已由 occupied 先拦截，其余失败统一提醒可能被其他程序或系统占用。
  function registerError(accelerator, action) {
    const settings = getSettings();
    const other = ACTIONS.find(
      (name) =>
        name !== action &&
        normalizeAccelerator(settings[actionKeys(name).hotkey]) === accelerator
    );
    if (other) return `与「${ACTION_LABELS[other]}」快捷键重复`;
    return '无法注册，可能已被其他程序或系统占用';
  }

  // 按当前绑定重新注册；录制期间只记录状态、不占用系统快捷键。
  function apply() {
    for (const accelerator of active) {
      try {
        globalShortcut.unregister(accelerator);
      } catch {
        // 组合键可能已被系统回收，忽略即可。
      }
    }
    active = [];
    const settings = getSettings();
    const bindings = ACTIONS.map((action) => {
      const keys = actionKeys(action);
      const mouse = keys.mouse ? normalizeMouseButton(settings[keys.mouse]) : '';
      // 侧键优先：有侧键绑定时键盘组合不再注册。
      const accelerator = mouse ? '' : normalizeAccelerator(settings[keys.hotkey]);
      return { action, mouse, accelerator };
    });
    // 应用内的动作不能共用同一个组合：先占者生效，后者明确报冲突，
    // 不能把系统注册失败笼统说成“被其他程序占用”。
    const occupied = new Map();
    for (const { action, mouse, accelerator } of bindings) {
      const record = { kind: 'none', accelerator, mouse, ok: false, error: '' };
      registered[action] = record;
      if (recording) {
        record.error = '录制中';
        continue;
      }
      if (mouse) {
        record.kind = 'mouse';
        record.ok = true;
        continue;
      }
      if (!accelerator) continue;
      record.kind = 'keyboard';
      const owner = occupied.get(accelerator);
      if (owner) {
        record.error = `与「${ACTION_LABELS[owner]}」快捷键重复`;
        continue;
      }
      let ok = false;
      try {
        ok = globalShortcut.register(accelerator, () => trigger(action));
      } catch {
        record.error = '组合键无效';
      }
      if (!ok && !record.error) {
        record.error = registerError(accelerator, action);
      }
      if (ok) {
        record.ok = true;
        active.push(accelerator);
        occupied.set(accelerator, action);
      }
    }
    emit();
    return status();
  }

  // 把侧键按下事件映射到动作；录制时只回传识别结果。
  function handleMouse(button, phase) {
    if (phase && phase !== 'down') return;
    const name = normalizeMouseButton(button);
    if (!name) return;
    if (recording) {
      onMouseCaptured(name, recording);
      return;
    }
    const settings = getSettings();
    if (normalizeMouseButton(settings.shotMouseButton) === name) {
      trigger('shot');
      return;
    }
    if (normalizeMouseButton(settings.pinMouseButton) === name) {
      trigger('pin');
    }
  }

  // 进入或退出录制；退出后立即按最新绑定恢复注册。
  function setRecording(action) {
    const next = ACTIONS.includes(action) ? action : null;
    if (next === recording) return status();
    recording = next;
    apply();
    return status();
  }

  // 汇总状态并推送给设置页。
  function emit() {
    if (typeof onStatus === 'function') onStatus(status());
  }

  // 退出应用时释放自己注册的快捷键。
  function dispose() {
    for (const accelerator of active) {
      try {
        globalShortcut.unregister(accelerator);
      } catch {
        // 应用退出阶段忽略异常。
      }
    }
    active = [];
    recording = null;
  }

  return { apply, handleMouse, setRecording, status, dispose };
}

module.exports = { createShortcutService };
