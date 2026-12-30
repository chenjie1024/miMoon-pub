// 格式转换目录：只维护源格式、可输出格式、别名、展示名与“为什么不行”的兜底原因。
// 能不能从 A 转到 B 由 route.cjs 判断；本模块保持纯数据，避免与路由循环依赖。

// 目标格式的展示顺序，也是选择“默认目标”时的优先级参考。
const TARGET_ORDER = ['png', 'jpg', 'webp', 'pdf', 'html', 'md', 'txt', 'csv', 'tsv', 'json'];

// 可以生成的格式；label 直接用于界面。
const TARGETS = {
  png: { ext: 'png', label: 'PNG', kind: 'image' },
  jpg: { ext: 'jpg', label: 'JPG', kind: 'image' },
  webp: { ext: 'webp', label: 'WebP', kind: 'image' },
  pdf: { ext: 'pdf', label: 'PDF', kind: 'pdf' },
  html: { ext: 'html', label: 'HTML', kind: 'text' },
  md: { ext: 'md', label: 'Markdown', kind: 'text' },
  txt: { ext: 'txt', label: 'TXT', kind: 'text' },
  csv: { ext: 'csv', label: 'CSV', kind: 'table' },
  tsv: { ext: 'tsv', label: 'TSV', kind: 'table' },
  json: { ext: 'json', label: 'JSON', kind: 'data' },
};

// 源格式：kind 决定限额、默认目标与路由起点；aliases 只做扩展名归一化。
const SOURCE_LIST = [
  { ext: 'png', kind: 'image', label: 'PNG 图片' },
  { ext: 'jpg', kind: 'image', label: 'JPEG 图片', aliases: ['jpeg', 'jpe', 'jfif'] },
  { ext: 'webp', kind: 'image', label: 'WebP 图片' },
  { ext: 'avif', kind: 'image', label: 'AVIF 图片' },
  { ext: 'gif', kind: 'image', label: 'GIF 图片' },
  { ext: 'apng', kind: 'image', label: 'APNG 动图' },
  { ext: 'bmp', kind: 'image', label: 'BMP 图片' },
  { ext: 'ico', kind: 'image', label: 'ICO 图标' },
  { ext: 'svg', kind: 'image', label: 'SVG 矢量图' },
  { ext: 'txt', kind: 'text', label: '纯文本', aliases: ['log'] },
  { ext: 'md', kind: 'text', label: 'Markdown', aliases: ['markdown'] },
  { ext: 'html', kind: 'text', label: 'HTML 网页', aliases: ['htm'] },
  { ext: 'csv', kind: 'table', label: 'CSV 表格' },
  { ext: 'tsv', kind: 'table', label: 'TSV 表格' },
  { ext: 'json', kind: 'data', label: 'JSON 数据' },
  { ext: 'docx', kind: 'doc', label: 'Word 文档', aliases: ['docm', 'dotx'] },
  { ext: 'xlsx', kind: 'sheet', label: 'Excel 工作簿', aliases: ['xlsm', 'xltx'] },
  { ext: 'pptx', kind: 'slides', label: 'PowerPoint', aliases: ['pptm', 'potx', 'ppsx'] },
  { ext: 'epub', kind: 'ebook', label: 'EPUB 电子书' },
];

// 每个源格式的默认目标；不在可转换列表里时退回列表第一项。
const DEFAULT_TARGETS = {
  png: 'jpg',
  jpg: 'png',
  webp: 'png',
  avif: 'png',
  gif: 'png',
  apng: 'png',
  bmp: 'png',
  ico: 'png',
  svg: 'png',
  txt: 'pdf',
  md: 'html',
  html: 'md',
  csv: 'json',
  tsv: 'csv',
  json: 'csv',
  docx: 'pdf',
  xlsx: 'csv',
  pptx: 'pdf',
  epub: 'pdf',
};

// 明确不支持的扩展名与原因；界面会原样展示，避免用户以为文件被忽略。
const UNSUPPORTED = {
  pdf: '暂不支持读取 PDF（后续版本再加入）',
  doc: '旧版 Word 二进制格式，请先另存为 DOCX',
  xls: '旧版 Excel 二进制格式，请先另存为 XLSX',
  ppt: '旧版 PowerPoint 二进制格式，请先另存为 PPTX',
  odt: '暂不支持 OpenDocument 格式，请先另存为 Office 格式',
  ods: '暂不支持 OpenDocument 格式，请先另存为 Office 格式',
  odp: '暂不支持 OpenDocument 格式，请先另存为 Office 格式',
  rtf: '暂不支持 RTF',
  heic: '暂不支持 HEIC/HEIF，请先转换为 JPG/PNG',
  heif: '暂不支持 HEIC/HEIF，请先转换为 JPG/PNG',
  tif: '暂不支持 TIFF',
  tiff: '暂不支持 TIFF',
  dng: '暂不支持相机 RAW 文件',
  cr2: '暂不支持相机 RAW 文件',
  cr3: '暂不支持相机 RAW 文件',
  nef: '暂不支持相机 RAW 文件',
  arw: '暂不支持相机 RAW 文件',
  mp4: '暂不支持音视频转换（需要 FFmpeg 外部引擎）',
  mov: '暂不支持音视频转换（需要 FFmpeg 外部引擎）',
  mkv: '暂不支持音视频转换（需要 FFmpeg 外部引擎）',
  webm: '暂不支持音视频转换（需要 FFmpeg 外部引擎）',
  avi: '暂不支持音视频转换（需要 FFmpeg 外部引擎）',
  wmv: '暂不支持音视频转换（需要 FFmpeg 外部引擎）',
  flv: '暂不支持音视频转换（需要 FFmpeg 外部引擎）',
  m4v: '暂不支持音视频转换（需要 FFmpeg 外部引擎）',
  mp3: '暂不支持音视频转换（需要 FFmpeg 外部引擎）',
  wav: '暂不支持音视频转换（需要 FFmpeg 外部引擎）',
  flac: '暂不支持音视频转换（需要 FFmpeg 外部引擎）',
  aac: '暂不支持音视频转换（需要 FFmpeg 外部引擎）',
  ogg: '暂不支持音视频转换（需要 FFmpeg 外部引擎）',
  opus: '暂不支持音视频转换（需要 FFmpeg 外部引擎）',
  m4a: '暂不支持音视频转换（需要 FFmpeg 外部引擎）',
  zip: '暂不支持压缩包',
  rar: '暂不支持压缩包',
  '7z': '暂不支持压缩包',
  tar: '暂不支持压缩包',
  gz: '暂不支持压缩包',
  exe: '不支持可执行文件',
  msi: '不支持安装包',
  bat: '不支持脚本文件',
  cmd: '不支持脚本文件',
  ps1: '不支持脚本文件',
  vbs: '不支持脚本文件',
};

const SOURCES = new Map();
const ALIASES = new Map();

for (const item of SOURCE_LIST) {
  SOURCES.set(item.ext, {
    ext: item.ext,
    kind: item.kind,
    label: item.label,
    aliases: Array.isArray(item.aliases) ? item.aliases.slice() : [],
  });
  for (const alias of item.aliases || []) ALIASES.set(alias, item.ext);
}

// 去掉点号、转小写，并把 jpeg/markdown 等别名收敛到规范扩展名。
function normalizeExtension(value) {
  const ext = String(value == null ? '' : value)
    .trim()
    .toLowerCase()
    .replace(/^\./, '');
  if (!ext) return '';
  return ALIASES.get(ext) || ext;
}

// 取源格式描述；不支持或未知返回 null。
function sourceFor(value) {
  return SOURCES.get(normalizeExtension(value)) || null;
}

// 取目标格式描述；未知返回 null。
function targetInfo(value) {
  return TARGETS[normalizeExtension(value)] || null;
}

// 所有源扩展名（规范名 去重）。
function allSourceExtensions() {
  return Array.from(SOURCES.keys());
}

// 文件选择器用的扩展名：规范名 + 别名，用户选 .jpeg/.markdown 也能看到。
function allSourceFilterExtensions() {
  const set = new Set();
  for (const item of SOURCE_LIST) {
    set.add(item.ext);
    for (const alias of item.aliases || []) set.add(alias);
  }
  return Array.from(set);
}

// 只按扩展名判断类型；探测文件内容时仍以魔数为准。
function sourceKind(value) {
  const item = sourceFor(value);
  return item ? item.kind : 'unknown';
}

// 给不支持的文件一个可读原因；未知扩展名也返回兜底文案。
function unsupportedReason(value) {
  const ext = normalizeExtension(value);
  if (UNSUPPORTED[ext]) return UNSUPPORTED[ext];
  return '不支持该文件类型';
}

module.exports = {
  TARGET_ORDER,
  TARGETS,
  SOURCE_LIST,
  SOURCES,
  DEFAULT_TARGETS,
  UNSUPPORTED,
  normalizeExtension,
  sourceFor,
  targetInfo,
  allSourceExtensions,
  allSourceFilterExtensions,
  sourceKind,
  unsupportedReason,
};
