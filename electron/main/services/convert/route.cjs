// 转换路由：把源格式到目标格式解析成一条最多 3 步的转换链。
// 借鉴 Filee 的 RoutePlanner：格式是有向边的节点，优先直连与少跳数，找不到就明确不可达。

const catalog = require('./catalog.cjs');

const MAX_HOPS = 3;

// 图片目标格式；图片之间可以一步互转，图片到 PDF 也是一步（PDF 内部按图排版）。
const IMAGE_TARGETS = ['png', 'jpg', 'webp'];

// 显式边：docx/xlsx/pptx/epub 先转 HTML，再复用 HTML 的文本/PDF 能力。
const EDGES = [
  { from: 'md', to: 'html' },
  { from: 'html', to: 'md' },
  { from: 'html', to: 'txt' },
  { from: 'html', to: 'pdf', kind: 'html-pdf' },
  { from: 'txt', to: 'html' },
  { from: 'csv', to: 'json' },
  { from: 'csv', to: 'tsv' },
  { from: 'csv', to: 'html' },
  { from: 'tsv', to: 'csv' },
  { from: 'tsv', to: 'json' },
  { from: 'tsv', to: 'html' },
  { from: 'json', to: 'csv' },
  { from: 'json', to: 'txt' },
  { from: 'json', to: 'html' },
  { from: 'docx', to: 'html' },
  { from: 'xlsx', to: 'html' },
  { from: 'xlsx', to: 'csv' },
  { from: 'xlsx', to: 'tsv' },
  { from: 'xlsx', to: 'json' },
  { from: 'pptx', to: 'html' },
  { from: 'epub', to: 'html' },
];

const EDGE_MAP = new Map();
for (const edge of EDGES) {
  if (!EDGE_MAP.has(edge.from)) EDGE_MAP.set(edge.from, []);
  EDGE_MAP.get(edge.from).push({
    from: edge.from,
    to: edge.to,
    kind: edge.kind || 'step',
  });
}

// 当前格式下一步能到哪些格式；图片走通配，文本/Office 走显式边。
function nextFormats(ext) {
  const item = catalog.sourceFor(ext);
  if (!item) return [];
  const list = [];
  if (item.kind === 'image') {
    for (const target of IMAGE_TARGETS) {
      if (target === ext) continue;
      list.push({ from: ext, to: target, kind: 'image' });
    }
    list.push({ from: ext, to: 'pdf', kind: 'image-pdf' });
  }
  for (const edge of EDGE_MAP.get(ext) || []) list.push({ ...edge });
  return list;
}

// 广度优先找出最少跳数的转换链；同跳数时按 EDGES 声明顺序稳定选择。
function plan(sourceExt, targetExt) {
  const source = catalog.normalizeExtension(sourceExt);
  const target = catalog.normalizeExtension(targetExt);
  if (!source || !target || source === target) return null;
  if (!catalog.sourceFor(source)) return null;
  if (!catalog.targetInfo(target)) return null;

  const queue = [{ ext: source, steps: [] }];
  const seen = new Set([source]);
  while (queue.length) {
    const current = queue.shift();
    if (current.steps.length >= MAX_HOPS) continue;
    for (const edge of nextFormats(current.ext)) {
      const next = edge.to;
      if (seen.has(next)) continue;
      const steps = current.steps.concat(edge);
      if (next === target) return { source, target, steps };
      seen.add(next);
      queue.push({ ext: next, steps });
    }
  }
  return null;
}

// 目标格式上的额外说明，界面按行显示。
function noteFor(sourceExt, targetExt) {
  const item = catalog.sourceFor(sourceExt);
  if (!item) return '';
  const target = catalog.normalizeExtension(targetExt);
  if (target === 'pdf' && ['doc', 'sheet', 'slides'].includes(item.kind)) {
    return '简化排版';
  }
  if (target === 'pdf' && item.kind === 'image') return '单图一页';
  return '';
}

// 某个源格式可用的目标列表；按 TARGET_ORDER 排序，便于界面稳定展示。
function targetsFor(sourceExt) {
  const item = catalog.sourceFor(sourceExt);
  if (!item) return [];
  const list = [];
  for (const ext of catalog.TARGET_ORDER) {
    if (ext === item.ext) continue;
    if (!plan(item.ext, ext)) continue;
    const info = catalog.TARGETS[ext];
    if (!info) continue;
    list.push({
      ext,
      label: info.label,
      note: noteFor(item.ext, ext),
    });
  }
  return list;
}

// 默认目标：优先 DEFAULT_TARGETS，其次第一个可用目标；没有就返回空串。
function defaultTargetFor(sourceExt) {
  const item = catalog.sourceFor(sourceExt);
  if (!item) return '';
  const targets = targetsFor(item.ext);
  if (!targets.length) return '';
  const preferred = catalog.DEFAULT_TARGETS[item.ext];
  if (preferred && targets.some((target) => target.ext === preferred)) return preferred;
  return targets[0].ext;
}

// 把目录转成渲染层需要的快照，避免前端重复维护格式表。
function catalogSnapshot() {
  return {
    sources: catalog.allSourceExtensions().map((ext) => {
      const item = catalog.sourceFor(ext);
      return {
        ext,
        label: item.label,
        kind: item.kind,
        targets: targetsFor(ext),
        defaultTarget: defaultTargetFor(ext),
      };
    }),
  };
}

module.exports = {
  MAX_HOPS,
  IMAGE_TARGETS,
  EDGES,
  plan,
  targetsFor,
  defaultTargetFor,
  noteFor,
  catalogSnapshot,
};
