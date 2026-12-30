// 截图服务：抓取每块屏幕、按时间戳保存 PNG、写入剪贴板。
// 只做平台能力，不创建窗口；选区的窗口编排在 index.cjs。

const fs = require('fs');
const path = require('path');
const { desktopCapturer, nativeImage, clipboard, ClipboardItem } = require('electron');

// 读取 PNG 头里的真实像素尺寸，避免 high-DPI 下把 DIP 当成像素。
function pngSize(buffer) {
  if (!buffer || buffer.length < 24) return null;
  if (buffer[0] !== 0x89 || buffer[1] !== 0x50 || buffer[2] !== 0x4e || buffer[3] !== 0x47) {
    return null;
  }
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

// 每块屏幕的物理像素尺寸。
function physicalSize(display) {
  const scale = Number(display.scaleFactor) || 1;
  return {
    width: Math.max(1, Math.round(display.size.width * scale)),
    height: Math.max(1, Math.round(display.size.height * scale)),
  };
}

// 校验选区矩形：取整、收进显示器范围，小于最小尺寸时返回 null。
function sanitizeShotRect(rect, width, height, minSize = 6) {
  if (!rect || typeof rect !== 'object') return null;
  const maxWidth = Math.max(1, Math.round(Number(width) || 0));
  const maxHeight = Math.max(1, Math.round(Number(height) || 0));
  const min = Math.max(1, Math.round(Number(minSize) || 1));
  const x = Number(rect.x);
  const y = Number(rect.y);
  const rectWidth = Number(rect.width);
  const rectHeight = Number(rect.height);
  if (![x, y, rectWidth, rectHeight].every(Number.isFinite)) return null;
  const left = Math.max(0, Math.min(maxWidth, Math.round(x)));
  const top = Math.max(0, Math.min(maxHeight, Math.round(y)));
  const right = Math.max(0, Math.min(maxWidth, Math.round(x + rectWidth)));
  const bottom = Math.max(0, Math.min(maxHeight, Math.round(y + rectHeight)));
  const finalWidth = right - left;
  const finalHeight = bottom - top;
  if (finalWidth < min || finalHeight < min) return null;
  return { x: left, y: top, width: finalWidth, height: finalHeight };
}

// 把显示器物理坐标下的选区映射到抓屏图片的像素坐标。
function mapRectToImage(rect, displayWidth, displayHeight, imageWidth, imageHeight) {
  const sourceWidth = Math.max(1, Number(displayWidth) || 1);
  const sourceHeight = Math.max(1, Number(displayHeight) || 1);
  const targetWidth = Math.max(1, Number(imageWidth) || 1);
  const targetHeight = Math.max(1, Number(imageHeight) || 1);
  const scaleX = targetWidth / sourceWidth;
  const scaleY = targetHeight / sourceHeight;
  const x = Math.max(0, Math.min(targetWidth - 1, Math.round(rect.x * scaleX)));
  const y = Math.max(0, Math.min(targetHeight - 1, Math.round(rect.y * scaleY)));
  const width = Math.max(
    1,
    Math.min(targetWidth - x, Math.round(rect.width * scaleX))
  );
  const height = Math.max(
    1,
    Math.min(targetHeight - y, Math.round(rect.height * scaleY))
  );
  return { x, y, width, height };
}

// 抓取所有屏幕；相同物理尺寸的屏幕共用一次 getSources 调用。
async function captureDisplays(displays) {
  const groups = new Map();
  for (const display of displays) {
    const size = physicalSize(display);
    const key = `${size.width}x${size.height}`;
    if (!groups.has(key)) groups.set(key, { ...size, displays: [] });
    groups.get(key).displays.push(display);
  }

  const shots = new Map();
  for (const group of groups.values()) {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: group.width, height: group.height },
      fetchWindowIcons: false,
    });
    for (const source of sources) {
      const display = group.displays.find(
        (entry) => String(entry.id) === String(source.display_id)
      );
      if (!display || shots.has(display.id)) continue;
      if (!source.thumbnail || source.thumbnail.isEmpty()) continue;
      const buffer = source.thumbnail.toPNG();
      const size = pngSize(buffer);
      if (!size) continue;
      shots.set(display.id, { buffer, width: size.width, height: size.height });
    }
  }

  // 少数驱动不返回 display_id：只有一块屏幕时直接取唯一来源。
  if (displays.length === 1 && !shots.size) {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: physicalSize(displays[0]),
      fetchWindowIcons: false,
    });
    const source = sources[0];
    if (source && source.thumbnail && !source.thumbnail.isEmpty()) {
      const buffer = source.thumbnail.toPNG();
      const size = pngSize(buffer);
      if (size) {
        shots.set(displays[0].id, { buffer, width: size.width, height: size.height });
      }
    }
  }
  return shots;
}

// 截图文件名：miMoon_2026-11-23_14-32-31.png。
function shotFileName(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return [
    'miMoon_',
    date.getFullYear(),
    '-',
    pad(date.getMonth() + 1),
    '-',
    pad(date.getDate()),
    '_',
    pad(date.getHours()),
    '-',
    pad(date.getMinutes()),
    '-',
    pad(date.getSeconds()),
    '.png',
  ].join('');
}

// 写入 PNG；同名时追加序号，绝不覆盖已有文件。
function savePng(buffer, directory, date = new Date()) {
  fs.mkdirSync(directory, { recursive: true });
  const name = shotFileName(date);
  let target = path.join(directory, name);
  let index = 1;
  while (fs.existsSync(target)) {
    target = path.join(directory, name.replace(/\.png$/i, `-${index}.png`));
    index += 1;
  }
  fs.writeFileSync(target, buffer);
  return target;
}

// 默认截图目录：图片库下的 miMoon。
function defaultShotDir(picturesPath) {
  return path.join(picturesPath, 'miMoon');
}

// 解析当前设置里的保存目录；key 让截图与录屏复用同一套目录规则。
function resolveSaveDir(settings, picturesPath, key = 'shotSaveDir') {
  const custom = settings && typeof settings[key] === 'string' ? settings[key].trim() : '';
  return custom || defaultShotDir(picturesPath);
}

// 把 PNG 写入剪贴板。Electron 45 的 clipboard 使用 ClipboardItem + Blob 的异步接口。
async function copyPng(buffer) {
  if (!buffer || !buffer.length) return false;
  try {
    const blob = new Blob([buffer], { type: 'image/png' });
    await clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch (error) {
    console.error('write clipboard image failed', error);
    return false;
  }
}

// 把 OCR 文字写入剪贴板；空文本不覆盖用户已有剪贴板内容。
function copyText(text) {
  const value = typeof text === 'string' ? text : '';
  if (!value) return false;
  try {
    clipboard.writeText(value);
    return true;
  } catch (error) {
    console.error('write clipboard text failed', error);
    return false;
  }
}

// 读取剪贴板里的图片并统一转换成 PNG；没有图片时返回 null。
async function readClipboardPng() {
  try {
    const items = await clipboard.read();
    for (const item of items) {
      const types = Array.isArray(item.types) ? item.types : [];
      const type = types.find((entry) => /^image\//i.test(entry));
      if (!type) continue;
      const data = await item.getType(type);
      const bytes = Buffer.from(await data.arrayBuffer());
      if (/^image\/png$/i.test(type)) return bytes;
      const image = nativeImage.createFromBuffer(bytes);
      if (!image.isEmpty()) return image.toPNG();
    }
  } catch (error) {
    console.error('read clipboard image failed', error);
  }
  return null;
}

// 把渲染层传来的 ArrayBuffer / Uint8Array / Buffer 统一成 Buffer。
function toBuffer(value) {
  if (!value) return null;
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof ArrayBuffer) return Buffer.from(new Uint8Array(value));
  if (ArrayBuffer.isView(value)) {
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  }
  return null;
}

module.exports = {
  pngSize,
  physicalSize,
  sanitizeShotRect,
  mapRectToImage,
  captureDisplays,
  shotFileName,
  savePng,
  resolveSaveDir,
  copyPng,
  copyText,
  readClipboardPng,
  toBuffer,
};
