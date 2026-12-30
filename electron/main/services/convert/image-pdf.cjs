// 图片生成 PDF 的排版：单图按图片比例出一页，多图按列表顺序一图一页。
// 打印页直接引用磁盘上的图片文件（file:// URL），不再把图片转成 base64 data URL：
// 一张 10MB 的图转 data URL 会多出约 13MB 字符串，并在主进程与打印窗口里各存一份。

const { pathToFileURL } = require('node:url');

// 兜底用：只有在图片在流水线里被重新编码过（没有原文件）时才退回 data URL。
const MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
  gif: 'image/gif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
};

// 本机图片路径 → 打印页可用的 file:// URL（自动转义空格与中文）。
function fileUrlOf(filePath) {
  return pathToFileURL(String(filePath || '')).href;
}

// 内存里的图片 → data URL；只给没有原文件的兜底路径用。
function imageDataUrl(buffer, ext) {
  const mime = MIME[String(ext || '').toLowerCase()] || 'application/octet-stream';
  return `data:${mime};base64,${Buffer.from(buffer).toString('base64')}`;
}

// 按 96dpi 估算页面英寸尺寸；极端长宽比返回 null，由调用方退回 A4。
function pageSizeFor(width, height) {
  const pxWidth = Number(width);
  const pxHeight = Number(height);
  if (!Number.isFinite(pxWidth) || !Number.isFinite(pxHeight) || pxWidth < 1 || pxHeight < 1) {
    return null;
  }
  let inWidth = pxWidth / 96;
  let inHeight = pxHeight / 96;
  const longSide = Math.max(inWidth, inHeight);
  if (!Number.isFinite(longSide) || longSide <= 0) return null;
  let scale = 1;
  if (longSide > 11.69) scale = 11.69 / longSide;
  else if (longSide < 2) scale = 2 / longSide;
  const shortSide = Math.min(inWidth, inHeight) * scale;
  // 太窄的页面阅读与打印意义不大，直接退回 A4 居中显示。
  if (shortSide < 0.8) return null;
  const round = (value) => Math.round(value * 100) / 100;
  return {
    width: Math.max(1, round(inWidth * scale)),
    height: Math.max(1, round(inHeight * scale)),
  };
}

// 单图 PDF：页面比例跟随图片，零页边距铺满。
function singleImagePdfHtml(src) {
  return [
    '<!doctype html>',
    '<html lang="zh-CN"><head><meta charset="utf-8" />',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data: file:; style-src \'unsafe-inline\'" />',
    '<style>',
    'html,body{margin:0;padding:0;width:100%;height:100%;background:#fff;}',
    'img{display:block;width:100%;height:100%;object-fit:contain;}',
    '</style></head><body>',
    `<img src="${src}" alt="" />`,
    '</body></html>',
  ].join('');
}

// 多图合并：A4 纵向，一图一页，页面内等比缩放居中。
function mergedPdfHtml(images) {
  const pages = images
    .map(
      (image) =>
        `<section class="pdf-page"><img src="${image.src}" alt="第 ${image.index} 张" /></section>`
    )
    .join('');
  return [
    '<!doctype html>',
    '<html lang="zh-CN"><head><meta charset="utf-8" />',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data: file:; style-src \'unsafe-inline\'" />',
    '<style>',
    'html,body{margin:0;padding:0;background:#fff;}',
    '.pdf-page{display:flex;align-items:center;justify-content:center;',
    'width:100%;height:10.1in;page-break-after:always;break-after:page;overflow:hidden;}',
    '.pdf-page:last-child{page-break-after:auto;break-after:auto;}',
    '.pdf-page img{display:block;max-width:100%;max-height:100%;object-fit:contain;}',
    '</style></head><body>',
    pages,
    '</body></html>',
  ].join('');
}

// 合并输出的文件名主体：以第一张图片为基准，便于在文件夹里认出来。
function mergeBaseName(firstBase, count) {
  const base = String(firstBase || '').trim();
  if (!base) return `合并图片-${count}张`;
  return `${base}-合并`;
}

module.exports = {
  MIME,
  imageDataUrl,
  fileUrlOf,
  pageSizeFor,
  singleImagePdfHtml,
  mergedPdfHtml,
  mergeBaseName,
};
