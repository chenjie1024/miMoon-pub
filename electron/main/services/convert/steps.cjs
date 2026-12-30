// 汇总文本 / Office / EPUB 转换步骤。模块缺失时只记录错误并跳过，避免整个应用启动失败；
// 正式打包前所有模块都应存在，测试会覆盖步骤是否齐全。

function tryRequire(file) {
  try {
    return require(file);
  } catch (error) {
    // 并行开发/裁剪构建时模块可能尚未生成；只有“缺这个文件”才静默跳过。
    const missingSelf =
      error &&
      error.code === 'MODULE_NOT_FOUND' &&
      String(error.message || '').includes(`'${file}'`);
    if (!missingSelf) console.error(`加载格式转换模块失败：${file}`, error);
    return null;
  }
}

const textSteps = tryRequire('./steps-text.cjs');
const ooxmlSteps = tryRequire('./steps-ooxml.cjs');
const epubSteps = tryRequire('./steps-epub.cjs');

// 合并所有步骤：键为 `from>to`，值形如 fn(ctx)。
function buildSteps() {
  return Object.assign(
    {},
    textSteps && textSteps.steps ? textSteps.steps : {},
    ooxmlSteps && ooxmlSteps.steps ? ooxmlSteps.steps : {},
    epubSteps && epubSteps.steps ? epubSteps.steps : {}
  );
}

// XLSX 工作表列表；Office 模块不可用时返回空数组，界面不显示工作表下拉。
function listXlsxSheets(zipPath) {
  if (!ooxmlSteps || typeof ooxmlSteps.listXlsxSheets !== 'function') return [];
  return ooxmlSteps.listXlsxSheets(zipPath);
}

// 文本解码优先复用 steps-text 的实现，保证 BOM / GB18030 回退一致。
function decodeText(buffer) {
  if (textSteps && typeof textSteps.decodeText === 'function') {
    return textSteps.decodeText(buffer);
  }
  return Buffer.from(buffer).toString('utf8');
}

module.exports = { buildSteps, listXlsxSheets, decodeText };
