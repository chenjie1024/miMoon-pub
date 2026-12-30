// 全局键盘钩子：动画模式只上报“有按键/空格”；显示键盘模式附带物理键值和修饰键。
// 钩子不再单独起进程：脚本片段由 windows-helper.cjs 拼进同一个常驻 PowerShell 辅助进程。
// labels 决定 C# 里是否输出物理键值；合并宿主固定输出键值，由主进程按设置决定是否用于键帽。
// 按键事件只用于小球和录屏的可视提示。

// 键盘钩子的 C# 与安装代码；不包含进程保活循环（由合并宿主的前台轮询循环负责），
// 也不在失败时退出进程（合并宿主还托管着前台轮询与消息监听）。
function buildSetup(labels) {
  return [
  'try {',
  'Add-Type @"',
  'using System;',
  'using System.Collections.Generic;',
  'using System.Runtime.InteropServices;',
  'using System.Threading;',
  'public static class MiMoonKeyboardHook {',
  '  delegate IntPtr LowLevelKeyboardProc(int nCode, IntPtr wParam, IntPtr lParam);',
  '  [StructLayout(LayoutKind.Sequential)]',
  '  public struct KBDLLHOOKSTRUCT { public uint vkCode; public uint scanCode; public uint flags; public uint time; public IntPtr dwExtraInfo; }',
  '  [StructLayout(LayoutKind.Sequential)]',
  '  public struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public int ptX; public int ptY; public uint lPrivate; }',
  '  [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetWindowsHookEx(int idHook, LowLevelKeyboardProc lpfn, IntPtr hMod, uint dwThreadId);',
  '  [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);',
  '  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);',
  '  [DllImport("kernel32.dll", CharSet = CharSet.Auto)] static extern IntPtr GetModuleHandle(string lpModuleName);',
  '  [DllImport("user32.dll")] static extern bool GetMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);',
  '  [DllImport("user32.dll")] static extern bool TranslateMessage(ref MSG lpMsg);',
  '  [DllImport("user32.dll")] static extern IntPtr DispatchMessage(ref MSG lpMsg);',
  '  static LowLevelKeyboardProc proc = Hook;',
  '  static readonly HashSet<int> pressed = new HashSet<int>();',
  '  public static bool Labels = ' + (labels ? 'true' : 'false') + ';',
  '  static bool IsModifier(int vk) {',
  '    switch (vk) {',
  '      case 0x10: case 0x11: case 0x12: case 0x5B: case 0x5C:',
  '      case 0x14: case 0x90: case 0x91:',
  '      case 0xA0: case 0xA1: case 0xA2: case 0xA3: case 0xA4: case 0xA5:',
  '        return true;',
  '      default:',
  '        return false;',
  '    }',
  '  }',
  '  static bool IsDown(int vk) { return (GetAsyncKeyState(vk) & 0x8000) != 0; }',
  '  static int Modifiers(uint flags) {',
  '    return (IsDown(0x11) ? 1 : 0) | (IsDown(0x12) || (flags & 0x20) != 0 ? 2 : 0)',
  '      | (IsDown(0x10) ? 4 : 0) | (IsDown(0x5B) || IsDown(0x5C) ? 8 : 0);',
  '  }',
  '  static IntPtr Hook(int nCode, IntPtr wParam, IntPtr lParam) {',
  '    if (nCode >= 0) {',
  '      int message = wParam.ToInt32();',
  '      KBDLLHOOKSTRUCT data = (KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(KBDLLHOOKSTRUCT));',
  '      int vk = (int)data.vkCode;',
  '      bool injected = (data.flags & 0x10) != 0;',
  '      if (!injected && !IsModifier(vk)) {',
  '        if (message == 0x0100 || message == 0x0104) {',
  '          if (pressed.Add(vk)) {',
  '            if (Labels) {',
  '              int modifiers = Modifiers(data.flags);',
  '              Console.WriteLine("KEY " + vk + (modifiers == 0 ? "" : " " + modifiers));',
  '            }',
  '            else { Console.WriteLine(vk == 0x20 ? "KEY SPACE" : "KEY"); }',
  '          }',
  '        } else if (message == 0x0101 || message == 0x0105) {',
  '          pressed.Remove(vk);',
  '        }',
  '      }',
  '    }',
  '    return CallNextHookEx(IntPtr.Zero, nCode, wParam, lParam);',
  '  }',
  '  public static bool Start() {',
  '    bool installed = false;',
  '    var thread = new Thread(delegate() {',
  '      IntPtr handle = SetWindowsHookEx(13, proc, GetModuleHandle(null), 0);',
  '      installed = handle != IntPtr.Zero;',
  '      if (!installed) return;',
  '      MSG message;',
  '      while (GetMessage(out message, IntPtr.Zero, 0, 0)) {',
  '        TranslateMessage(ref message);',
  '        DispatchMessage(ref message);',
  '      }',
  '    });',
  '    thread.IsBackground = true;',
  '    thread.SetApartmentState(ApartmentState.STA);',
  '    thread.Start();',
  '    Thread.Sleep(200);',
  '    return installed;',
  '  }',
  '}',
  '"@',
  '$installed = [MiMoonKeyboardHook]::Start()',
  'if (-not $installed) { "KEY hook failed" }',
  '} catch { "KEY hook failed" }',
  ].join('\n');
}

// 解析 KEY <vk> [修饰键位掩码]，兼容单键和旧的动画事件。
function parseKeyLine(line) {
  const text = String(line || '').trim();
  if (text === 'KEY SPACE') return { space: true, vkCode: null };
  if (text === 'KEY') return { space: false, vkCode: null };
  const match = /^KEY (\d{1,5})(?: (\d{1,2}))?$/.exec(text);
  if (!match) return null;
  const vk = Number(match[1]);
  const modifierMask = Number(match[2] || 0);
  if (vk <= 0 || vk > 0xffff || modifierMask > 15) return null;
  return modifierMask ? { space: vk === 0x20, vkCode: vk, modifierMask } : { space: vk === 0x20, vkCode: vk };
}

module.exports = { buildSetup, parseKeyLine };
