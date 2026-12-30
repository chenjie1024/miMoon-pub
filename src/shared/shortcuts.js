// 快捷键：Electron 快捷键字符串的规范化与展示，以及鼠标侧键的命名。
// 主进程负责注册，设置页负责录制与展示，两边共用同一套规则，避免写入主进程不认的组合。

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MiShortcuts = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  // 规范化后的修饰键顺序，保证同一个组合只有一种写法。
  const MODIFIER_ORDER = ['Ctrl', 'Alt', 'Shift', 'Super'];
  // Electron 认识的具名按键；只保留截图/贴图可能用到的部分。
  const NAMED_KEYS = Object.freeze({
    PRINTSCREEN: 'PrintScreen',
    SPACE: 'Space',
    TAB: 'Tab',
    ENTER: 'Enter',
    RETURN: 'Enter',
    BACKSPACE: 'Backspace',
    DELETE: 'Delete',
    INSERT: 'Insert',
    HOME: 'Home',
    END: 'End',
    PAGEUP: 'PageUp',
    PAGEDOWN: 'PageDown',
    ESCAPE: 'Escape',
    ESC: 'Escape',
    UP: 'Up',
    DOWN: 'Down',
    LEFT: 'Left',
    RIGHT: 'Right',
    ARROWUP: 'Up',
    ARROWDOWN: 'Down',
    ARROWLEFT: 'Left',
    ARROWRIGHT: 'Right',
    MINUS: '-',
    EQUAL: '=',
    COMMA: ',',
    PERIOD: '.',
    SLASH: '/',
    SEMICOLON: ';',
    QUOTE: "'",
    BACKQUOTE: '`',
    BRACKETLEFT: '[',
    BRACKETRIGHT: ']',
    BACKSLASH: '\\',
  });
  // 允许单字符标点键参与组合（Electron 用原字符表示）。
  const PUNCTUATION = new Set(['-', '=', ',', '.', '/', ';', "'", '`', '[', ']', '\\']);
  // 鼠标侧键：Electron 不支持鼠标全局快捷键，由主进程低级钩子映射到这两个值。
  const MOUSE_BUTTONS = Object.freeze({
    xbutton1: '鼠标侧键（后退）',
    xbutton2: '鼠标侧键（前进）',
  });

  // 把单个按键文本规范成 Electron 认可的名称。
  function normalizeKey(raw) {
    const text = String(raw == null ? '' : raw).trim();
    if (!text) return '';
    const upper = text.toUpperCase();
    if (/^[A-Z]$/.test(upper)) return upper;
    if (/^[0-9]$/.test(upper)) return upper;
    if (/^F([1-9]|1\d|2[0-4])$/.test(upper)) return upper;
    if (NAMED_KEYS[upper]) return NAMED_KEYS[upper];
    if (text.length === 1 && PUNCTUATION.has(text)) return text;
    return '';
  }

  // 带修饰键的快捷键是否允许：纯字母/数字必须搭配修饰键，功能键与截图键可单用。
  function acceptsWithoutModifier(key) {
    return /^F([1-9]|1\d|2[0-4])$/.test(key) || key === 'PrintScreen';
  }

  // 规范化快捷键；空字符串表示未绑定，非法组合返回空字符串。
  function normalizeAccelerator(value) {
    const text = String(value == null ? '' : value).trim();
    if (!text) return '';
    const parts = text.split('+').map((part) => part.trim()).filter(Boolean);
    const modifiers = new Set();
    let key = '';
    for (const part of parts) {
      const lower = part.toLowerCase();
      if (lower === 'ctrl' || lower === 'control' || lower === 'cmdorctrl' || lower === 'commandorcontrol') {
        modifiers.add('Ctrl');
        continue;
      }
      if (lower === 'alt' || lower === 'option') {
        modifiers.add('Alt');
        continue;
      }
      if (lower === 'shift') {
        modifiers.add('Shift');
        continue;
      }
      if (lower === 'super' || lower === 'meta' || lower === 'cmd' || lower === 'command' || lower === 'win') {
        modifiers.add('Super');
        continue;
      }
      const normalizedKey = normalizeKey(part);
      if (!normalizedKey) return '';
      if (key) return '';
      key = normalizedKey;
    }
    if (!key) return '';
    if (!modifiers.size && !acceptsWithoutModifier(key)) return '';
    return MODIFIER_ORDER.filter((name) => modifiers.has(name)).concat(key).join('+');
  }

  // 把快捷键转成界面展示文本，例如 Alt + Shift + A。
  function describeAccelerator(value) {
    const normalized = normalizeAccelerator(value);
    if (!normalized) return '';
    return normalized.split('+').join(' + ');
  }

  // 从键盘事件生成快捷键；渲染层录制时使用，必须带修饰键或功能键。
  function acceleratorFromEvent(event) {
    if (!event) return '';
    const modifiers = [];
    if (event.ctrlKey) modifiers.push('Ctrl');
    if (event.altKey) modifiers.push('Alt');
    if (event.shiftKey) modifiers.push('Shift');
    if (event.metaKey) modifiers.push('Super');
    const code = String(event.code || '');
    let key = '';
    if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
    else if (/^Digit[0-9]$/.test(code)) key = code.slice(5);
    else if (/^F([1-9]|1\d|2[0-4])$/.test(code)) key = code;
    else if (code === 'PrintScreen') key = 'PrintScreen';
    else if (NAMED_KEYS[code.toUpperCase()]) key = NAMED_KEYS[code.toUpperCase()];
    else if (code === 'Minus') key = '-';
    else if (code === 'Equal') key = '=';
    else if (code === 'Comma') key = ',';
    else if (code === 'Period') key = '.';
    else if (code === 'Slash') key = '/';
    else if (code === 'Semicolon') key = ';';
    else if (code === 'Quote') key = "'";
    else if (code === 'Backquote') key = '`';
    else if (code === 'BracketLeft') key = '[';
    else if (code === 'BracketRight') key = ']';
    else if (code === 'Backslash') key = '\\';
    else if (event.key && PUNCTUATION.has(event.key)) key = event.key;
    if (!key) return '';
    if (!modifiers.length && !acceptsWithoutModifier(key)) return '';
    return modifyByOrder(modifiers, key);
  }

  // 按固定顺序输出修饰键，保证与 normalizeAccelerator 的写法一致。
  function modifyByOrder(modifiers, key) {
    return MODIFIER_ORDER.filter((name) => modifiers.includes(name)).concat(key).join('+');
  }

  // 规范化鼠标侧键标识；只接受后退与前进两个侧键。
  function normalizeMouseButton(value) {
    const text = String(value == null ? '' : value).trim().toLowerCase();
    return text === 'xbutton1' || text === 'xbutton2' ? text : '';
  }

  // 鼠标侧键的展示文本。
  function mouseButtonLabel(value) {
    const normalized = normalizeMouseButton(value);
    return normalized ? MOUSE_BUTTONS[normalized] : '';
  }

  return {
    normalizeAccelerator,
    describeAccelerator,
    acceleratorFromEvent,
    normalizeMouseButton,
    mouseButtonLabel,
  };
});
