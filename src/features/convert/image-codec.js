// 图片编解码：在渲染进程内完成解码、等比缩放与重编码。
// 主进程只是把文件字节和参数通过 IPC 送进来，这里统一收敛成 { ok, ... } 结果，
// 失败信息一律用中文，避免把 Chromium 的底层异常直接暴露给界面。

(function () {
  // 目标格式只支持浏览器能无损/有损编码的三种，源格式允许更多。
  const TARGET_MIME = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
  };

  const SOURCE_MIME = Object.assign(
    {
      svg: 'image/svg+xml',
      gif: 'image/gif',
      bmp: 'image/bmp',
      avif: 'image/avif',
      ico: 'image/x-icon',
      tif: 'image/tiff',
      tiff: 'image/tiff',
    },
    TARGET_MIME
  );

  // 64 MP：解码后约 256 MB RGBA，超过就拒绝，避免一个坏文件拖垮整个窗口。
  const MAX_PIXELS = 64 * 1024 * 1024;
  const DEFAULT_QUALITY = 90;
  // JPEG 不支持透明通道，先把画布铺白，否则透明区域会变成黑底。
  const JPEG_BACKGROUND = '#ffffff';

  let connected = false;

  // 统一扩展名：去掉前导点并转小写。
  function normalizeExt(value) {
    return String(value || '')
      .trim()
      .replace(/^\./, '')
      .toLowerCase();
  }

  // 从文件名里取扩展名，用于执行时没带 sourceExt 的兜底。
  function extOf(name) {
    const text = String(name || '');
    const index = text.lastIndexOf('.');
    return index > 0 ? normalizeExt(text.slice(index + 1)) : '';
  }

  // 中文优先的错误信息：自己抛的异常都是中文，DOMException 则回退到固定文案。
  function friendlyMessage(error, fallback) {
    const text =
      typeof error === 'string'
        ? error
        : error && typeof error.message === 'string'
          ? error.message
          : '';
    if (text && /[\u4e00-\u9fa5]/.test(text)) return text;
    return fallback;
  }

  // 把 IPC 传回的字节统一成 Uint8Array。
  function toBytes(value) {
    if (!value) return null;
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) {
      return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    }
    if (Array.isArray(value)) return Uint8Array.from(value);
    return null;
  }

  // 质量参数既接受 0-1 的比例，也接受 60-100 的百分数。
  function qualityRatio(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return DEFAULT_QUALITY / 100;
    if (number > 0 && number <= 1) return Math.min(1, Math.max(0.05, number));
    return Math.min(1, Math.max(0.05, number / 100));
  }

  // <img> 兜底解码（SVG 或环境缺少 createImageBitmap 时使用）。
  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.decoding = 'async';
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('图片解码失败，文件可能已损坏或格式不受支持'));
      image.src = url;
    });
  }

  // 用 <img> + objectURL 解码，并在使用完毕后回收 URL。
  async function decodeWithImage(blob) {
    const url = URL.createObjectURL(blob);
    try {
      const image = await loadImage(url);
      const width = image.naturalWidth || image.width;
      const height = image.naturalHeight || image.height;
      return {
        source: image,
        width,
        height,
        release: () => {
          image.src = '';
          URL.revokeObjectURL(url);
        },
      };
    } catch (error) {
      URL.revokeObjectURL(url);
      throw error;
    }
  }

  // 先按 EXIF 方向解码；部分旧实现不接受该选项，因此再退一次无参调用。
  async function decodeSource(blob, sourceExt) {
    if (typeof createImageBitmap === 'function') {
      try {
        const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          release: () => {
            try {
              bitmap.close();
            } catch (error) {
              // 位图已释放时 close 会抛错，忽略即可。
            }
          },
        };
      } catch (first) {
        try {
          const bitmap = await createImageBitmap(blob);
          return {
            source: bitmap,
            width: bitmap.width,
            height: bitmap.height,
            release: () => {
              try {
                bitmap.close();
              } catch (error) {
                // 同上。
              }
            },
          };
        } catch (second) {
          // SVG 常因缺少固有尺寸被 createImageBitmap 拒绝，改用 <img> 栅格化。
          if (sourceExt === 'svg') return decodeWithImage(blob);
          throw second;
        }
      }
    }
    return decodeWithImage(blob);
  }

  // 优先用 OffscreenCanvas，环境不支持时退回 DOM canvas。
  function createCanvas(width, height) {
    if (typeof OffscreenCanvas === 'function') {
      return { canvas: new OffscreenCanvas(width, height), offscreen: true };
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return { canvas, offscreen: false };
  }

  // 把画布编码成 Blob；PNG 不需要质量参数。
  function canvasToBlob(canvas, offscreen, mime, quality) {
    if (offscreen) {
      const options = mime === 'image/png' ? { type: mime } : { type: mime, quality };
      return canvas.convertToBlob(options);
    }
    return new Promise((resolve, reject) => {
      const callback = (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('图片编码失败，请重试'));
      };
      if (mime === 'image/png') canvas.toBlob(callback, mime);
      else canvas.toBlob(callback, mime, quality);
    });
  }

  // 主入口：action=probe 只探测尺寸，其余按转换处理。
  async function convert(task) {
    const job = task && typeof task === 'object' ? task : {};
    const action = job.action === 'probe' ? 'probe' : 'convert';
    const bytes = toBytes(job.bytes);
    if (!bytes || !bytes.byteLength) return { ok: false, error: '没有可转换的图片数据' };

    const sourceExt = normalizeExt(job.sourceExt) || extOf(job.name);
    const targetExt = normalizeExt(job.targetExt);
    const targetMime = TARGET_MIME[targetExt];
    if (action === 'convert' && !targetMime) {
      return { ok: false, error: '当前环境不支持该输出格式' };
    }

    const sourceMime = SOURCE_MIME[sourceExt] || '';
    let decoded = null;
    try {
      const blob = sourceMime ? new Blob([bytes], { type: sourceMime }) : new Blob([bytes]);
      decoded = await decodeSource(blob, sourceExt);

      const sourceWidth = Math.round(Number(decoded.width) || 0);
      const sourceHeight = Math.round(Number(decoded.height) || 0);
      if (sourceWidth <= 0 || sourceHeight <= 0) {
        return { ok: false, error: '无法读取图片尺寸，文件可能已损坏' };
      }
      if (action === 'probe') {
        return { ok: true, width: sourceWidth, height: sourceHeight };
      }
      if (sourceWidth * sourceHeight > MAX_PIXELS) {
        return {
          ok: false,
          error:
            '图片尺寸过大（' +
            sourceWidth +
            '×' +
            sourceHeight +
            ' 像素，超过 64 MP 上限），暂不支持转换',
        };
      }

      // maxEdge=0 表示保持原尺寸；只在确实超出时等比缩小，不做放大。
      const maxEdge = Math.max(0, Math.round(Number(job.maxEdge) || 0));
      let width = sourceWidth;
      let height = sourceHeight;
      if (maxEdge > 0 && Math.max(width, height) > maxEdge) {
        const scale = maxEdge / Math.max(width, height);
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));
      }

      const { canvas, offscreen } = createCanvas(width, height);
      const context = canvas.getContext('2d');
      if (!context) return { ok: false, error: '当前环境不支持图片编码' };
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      if (targetMime === 'image/jpeg') {
        context.fillStyle = JPEG_BACKGROUND;
        context.fillRect(0, 0, width, height);
      }
      context.drawImage(decoded.source, 0, 0, width, height);

      const outputBlob = await canvasToBlob(
        canvas,
        offscreen,
        targetMime,
        qualityRatio(job.quality)
      );
      // toBlob 在不支持目标类型时会静默回退成 PNG，必须核对实际类型。
      if (!outputBlob || outputBlob.type !== targetMime) {
        return { ok: false, error: '当前环境不支持该输出格式' };
      }
      const output = new Uint8Array(await outputBlob.arrayBuffer());
      return {
        ok: true,
        bytes: output,
        width,
        height,
        type: outputBlob.type,
      };
    } catch (error) {
      return {
        ok: false,
        error: friendlyMessage(error, '图片转换失败，请重试或更换文件'),
      };
    } finally {
      if (decoded && typeof decoded.release === 'function') decoded.release();
    }
  }

  // 注册主进程的编解码请求；重复调用是安全的，保证只注册一次。
  function connect(api) {
    if (connected) return;
    const bridge = api || (typeof window !== 'undefined' ? window.mimoon : null);
    if (!bridge) return;
    if (typeof bridge.onConvertCodecTask !== 'function') return;
    if (typeof bridge.convertCodecResult !== 'function') return;
    connected = true;
    bridge.onConvertCodecTask(async (task) => {
      let result;
      try {
        result = await convert(task);
      } catch (error) {
        result = { ok: false, error: friendlyMessage(error, '图片处理失败') };
      }
      const payload = Object.assign({ taskId: task && task.taskId }, result || {});
      try {
        await bridge.convertCodecResult(payload);
      } catch (error) {
        // 主进程可能已取消任务或窗口已关闭，回传失败无需打扰用户。
      }
    });
  }

  window.MiConvertCodec = {
    convert: convert,
    connect: connect,
    MAX_PIXELS: MAX_PIXELS,
  };
})();
