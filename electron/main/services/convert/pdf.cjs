// 隐藏窗口 + Chromium printToPDF：格式转换唯一的 PDF 生成方式。
// 安全边界：不执行页面 JS、独立内存分区、拦截 http(s)、只加载本地生成的临时 HTML，
// 生成完成或失败都销毁窗口并删除临时文件。

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { BrowserWindow, session } = require('electron');
const { harden } = require('../../windows/harden.cjs');
const paths = require('../runtime/paths.cjs');

const PARTITION = 'convert-pdf';
const DEFAULT_TIMEOUT = 60000;
const LOAD_RETRY_DELAY = 250;
const FOOTER_TEMPLATE =
  '<div style="font-size:9px;width:100%;text-align:center;color:#888;">第 ' +
  '<span class="pageNumber"></span> / <span class="totalPages"></span> 页</div>';

let guardReady = false;
let cancelEpoch = 0;
const activeWindows = new Set();

// 给 PDF 分区加网络与权限拦截；只允许本地文件与 data: 图片。
function ensureNetworkGuard() {
  if (guardReady) return;
  guardReady = true;
  try {
    const target = session.fromPartition(PARTITION);
    target.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
      (details, callback) => callback({ cancel: true })
    );
    target.setPermissionRequestHandler((webContents, permission, callback) => callback(false));
  } catch (error) {
    console.error('convert pdf network guard failed', error);
  }
}

// 写临时 HTML 时强制 flush：避免部分安全软件/文件缓存让 Chromium 读到不完整文件。
function writeTempHtml(html) {
  const dir = paths.convertWorkDir();
  fs.mkdirSync(dir, { recursive: true });
  const name = `pdf-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.html`;
  const file = path.join(dir, name);
  const handle = fs.openSync(file, 'w');
  try {
    fs.writeFileSync(handle, html, 'utf8');
    fs.fsyncSync(handle);
  } finally {
    fs.closeSync(handle);
  }
  return file;
}

// 清理超过 24 小时的临时文件，兜住异常退出留下的残留。
function cleanupStaleWorkFiles() {
  const dir = paths.convertWorkDir();
  let entries = [];
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return;
  }
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  for (const name of entries) {
    const file = path.join(dir, name);
    try {
      if (fs.statSync(file).mtimeMs < cutoff) fs.unlinkSync(file);
    } catch {
      // 清理失败不影响正常转换。
    }
  }
}

// 用一次隐藏窗口打印指定文件；loadFile 偶发 ERR_FAILED 时由 renderPdf 重试。
function renderFile(file, options, timeoutMs) {
  return new Promise((resolve, reject) => {
    let win = null;
    let timer = null;
    let settled = false;

    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (win) activeWindows.delete(win);
      try {
        if (win && !win.isDestroyed()) win.destroy();
      } catch {
        // 窗口已销毁时忽略。
      }
      callback(value);
    };

    try {
      win = new BrowserWindow({
        show: false,
        width: 900,
        height: 1200,
        backgroundColor: '#ffffff',
        title: 'miMoon 格式转换',
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          javascript: false,
          spellcheck: false,
          partition: PARTITION,
        },
      });
      activeWindows.add(win);
      harden(win);
      timer = setTimeout(() => {
        const error = new Error('PDF 生成超时');
        error.code = 'pdf-timeout';
        finish(reject, error);
      }, timeoutMs);

      win.webContents.once('did-finish-load', async () => {
        try {
          const buffer = await win.webContents.printToPDF({
            printBackground: true,
            pageSize: options.pageSize || 'A4',
            landscape: options.landscape === true,
            margins: options.margins || {
              top: 0.6,
              bottom: 0.6,
              left: 0.55,
              right: 0.55,
            },
            displayHeaderFooter: options.footer !== false,
            headerTemplate: '<div></div>',
            footerTemplate: FOOTER_TEMPLATE,
            generateDocumentOutline: options.outline !== false,
          });
          const valid =
            Buffer.isBuffer(buffer) &&
            buffer.length > 100 &&
            buffer.subarray(0, 5).toString('ascii') === '%PDF-';
          if (!valid) {
            const error = new Error('PDF 生成失败');
            error.code = 'pdf-failed';
            finish(reject, error);
            return;
          }
          finish(resolve, buffer);
        } catch (error) {
          const failure = new Error('PDF 生成失败');
          failure.code = 'pdf-failed';
          failure.cause = error;
          finish(reject, failure);
        }
      });

      win.webContents.once('did-fail-load', (event, code, description) => {
        const error = new Error(`PDF 页面加载失败：${description || code}`);
        error.code = 'pdf-load-failed';
        finish(reject, error);
      });

      win.loadFile(file).catch((error) => {
        const failure = new Error('PDF 页面加载失败');
        failure.code = 'pdf-load-failed';
        failure.cause = error;
        finish(reject, failure);
      });
    } catch (error) {
      finish(reject, error);
    }
  });
}

// 打印一段 HTML；pageSize 支持 A4 等预设或 {width,height} 英寸对象。
// 偶发的 file:// ERR_FAILED 在 Windows + 安全软件环境下出现过，冷却后重试一次。
async function renderPdf(options = {}) {
  ensureNetworkGuard();
  const html = String(options.html || '');
  if (!html) {
    const error = new Error('PDF 内容为空');
    error.code = 'pdf-empty';
    throw error;
  }
  const timeoutMs = Math.max(5000, Number(options.timeoutMs) || DEFAULT_TIMEOUT);
  const file = writeTempHtml(html);
  const epoch = cancelEpoch;

  try {
    let lastError = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        return await renderFile(file, options, timeoutMs);
      } catch (error) {
        lastError = error;
        const retryable = error && error.code === 'pdf-load-failed';
        if (!retryable || attempt === 1 || cancelEpoch !== epoch) throw error;
        await new Promise((resolve) => setTimeout(resolve, LOAD_RETRY_DELAY));
      }
    }
    throw lastError || new Error('PDF 生成失败');
  } finally {
    try {
      fs.unlinkSync(file);
    } catch {
      // 临时文件可能已经被清理。
    }
  }
}

// 取消所有正在生成的 PDF；窗口销毁会让 printToPDF 的 Promise 失败。
function cancelAll() {
  cancelEpoch += 1;
  for (const win of Array.from(activeWindows)) {
    try {
      if (!win.isDestroyed()) win.destroy();
    } catch {
      // 忽略重复销毁。
    }
  }
  activeWindows.clear();
}

module.exports = {
  PARTITION,
  renderPdf,
  cancelAll,
  cleanupStaleWorkFiles,
};
