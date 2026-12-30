// 划词窗口定位：小球紧贴选区右下角，面板从球展开；全部用 DIP 坐标计算并夹在屏幕工作区内。
// UIA 给的选区矩形是物理像素，所以只取“选区右下角相对鼠标抬起点”的差值，再按缩放比换算，
// 这样不必处理多显示器各自的原点与 DPI。窗口比球体大一圈，定位时用 inset 扣掉留白。

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

// 小球落点：默认光标右下 gap 像素；有可信的选区矩形时，贴到选区真正的右下角。
function computeBallBounds({ cursor, rect, up, scale, workArea, size, inset = 0, gap = 3 }) {
  const ratio = scale > 0 ? scale : 1;
  let dx = 0;
  let dy = 0;
  if (rect && up && Number.isFinite(rect.right) && Number.isFinite(rect.bottom)) {
    const right = (rect.right - up.x) / ratio;
    const bottom = (rect.bottom - up.y) / ratio;
    // 只接受「鼠标抬起点距离选区右下角很近」的情况（双击选词时补到词尾）。
    // 超过一个字宽/半行高就认为矩形不可信（浏览器常返回整段或整窗），直接按鼠标位置贴。
    if (right > -6 && right < 24) dx = Math.max(0, right);
    if (bottom > -12 && bottom < 18) dy = Math.max(0, bottom);
  }

  let x = cursor.x + dx + gap - inset;
  let y = cursor.y + dy + gap - inset;
  // 右/下放不下时翻到光标的左上，避免球被屏幕裁掉。
  if (x + size > workArea.x + workArea.width - 2) x = cursor.x - size - gap;
  if (y + size > workArea.y + workArea.height - 2) y = cursor.y - size - gap;

  return {
    x: Math.round(clamp(x, workArea.x + 2, workArea.x + workArea.width - size - 2)),
    y: Math.round(clamp(y, workArea.y + 2, workArea.y + workArea.height - size - 2)),
  };
}

// 面板落点：从球的正下方展开；下方放不下就翻到球上方，横向也做同样的夹取。
function computePanelBounds({ anchor, workArea, width, height, ballSize, gap = 4 }) {
  let x = anchor.x;
  let y = anchor.y + ballSize - 6;
  if (x + width > workArea.x + workArea.width - 8) x = anchor.x + ballSize - width;
  if (y + height > workArea.y + workArea.height - 8) y = anchor.y - height + 8;

  return {
    x: Math.round(clamp(x, workArea.x + 8, workArea.x + workArea.width - width - 8)),
    y: Math.round(clamp(y, workArea.y + 8, workArea.y + workArea.height - height - 8)),
  };
}

module.exports = { computeBallBounds, computePanelBounds };
