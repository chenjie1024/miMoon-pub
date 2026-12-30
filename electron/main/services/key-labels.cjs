// 物理键 → 键帽短标签。未知键返回 null，只保留敲击动画、不显示键帽。
// 字母/数字按物理键显示，中文输入法只显示物理键，不读取上屏文字。

const VIRTUAL_KEY_LABELS = new Map([
  [0x08, '⌫'],
  [0x09, 'Tab'],
  [0x0d, '↵'],
  [0x13, 'Pause'],
  [0x1b, 'Esc'],
  [0x20, 'Space'],
  [0x21, 'PgUp'],
  [0x22, 'PgDn'],
  [0x23, 'End'],
  [0x24, 'Home'],
  [0x25, '←'],
  [0x26, '↑'],
  [0x27, '→'],
  [0x28, '↓'],
  [0x2c, 'PrtSc'],
  [0x2d, 'Ins'],
  [0x2e, 'Del'],
  [0x5d, 'Menu'],
  [0x6a, '*'],
  [0x6b, '+'],
  [0x6c, '-'],
  [0x6d, '-'],
  [0x6e, '.'],
  [0x6f, '/'],
  [0xba, ';'],
  [0xbb, '='],
  [0xbc, ','],
  [0xbd, '-'],
  [0xbe, '.'],
  [0xbf, '/'],
  [0xc0, '`'],
  [0xdb, '['],
  [0xdc, '\\'],
  [0xdd, ']'],
  [0xde, "'"],
  [0xe2, '\\'],
]);

function labelForVirtualKey(vk) {
  const code = Number(vk);
  if (!Number.isInteger(code) || code <= 0) return null;
  if (code >= 0x41 && code <= 0x5a) return String.fromCharCode(code);
  if (code >= 0x30 && code <= 0x39) return String.fromCharCode(code);
  if (code >= 0x60 && code <= 0x69) return String(code - 0x60);
  if (code >= 0x70 && code <= 0x7b) return 'F' + (code - 0x6f);
  return VIRTUAL_KEY_LABELS.get(code) || null;
}

function labelForKeyPulse(payload) {
  const key = payload?.space ? 'Space' : labelForVirtualKey(payload?.vkCode);
  if (!key) return null;
  // 位序与 keyboard-watcher 的原生钩子输出一致。
  const mask = payload.modifierMask || 0;
  return ['Ctrl', 'Alt', 'Shift', 'Win']
    .filter((_modifier, index) => mask & (1 << index))
    .concat(key)
    .join(' + ');
}

module.exports = { labelForVirtualKey, labelForKeyPulse, VIRTUAL_KEY_LABELS };
