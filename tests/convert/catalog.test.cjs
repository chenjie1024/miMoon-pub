// 格式转换目录与路由：别名、目标矩阵、默认目标与不可达判断。

const test = require('node:test');
const assert = require('node:assert/strict');

const catalog = require('../../electron/main/services/convert/catalog.cjs');
const route = require('../../electron/main/services/convert/route.cjs');

test('扩展名别名收口到规范格式', () => {
  assert.equal(catalog.normalizeExtension('.JPEG'), 'jpg');
  assert.equal(catalog.normalizeExtension('jpe'), 'jpg');
  assert.equal(catalog.normalizeExtension('markdown'), 'md');
  assert.equal(catalog.normalizeExtension('htm'), 'html');
  assert.equal(catalog.normalizeExtension('docm'), 'docx');
  assert.equal(catalog.normalizeExtension('xlsm'), 'xlsx');
  assert.equal(catalog.normalizeExtension('pptm'), 'pptx');
  assert.equal(catalog.normalizeExtension('log'), 'txt');
  assert.equal(catalog.normalizeExtension(''), '');
});

test('图片目标为 png/jpg/webp/pdf，并排除源格式', () => {
  assert.deepEqual(
    route.targetsFor('png').map((target) => target.ext),
    ['jpg', 'webp', 'pdf']
  );
  assert.deepEqual(
    route.targetsFor('jpeg').map((target) => target.ext),
    ['png', 'webp', 'pdf']
  );
  assert.deepEqual(
    route.targetsFor('svg').map((target) => target.ext),
    ['png', 'jpg', 'webp', 'pdf']
  );
});

test('Office 与文本目标按路由推导', () => {
  assert.deepEqual(
    route.targetsFor('docx').map((target) => target.ext),
    ['pdf', 'html', 'md', 'txt']
  );
  assert.deepEqual(
    route.targetsFor('xlsx').map((target) => target.ext),
    ['pdf', 'html', 'md', 'txt', 'csv', 'tsv', 'json']
  );
  assert.deepEqual(
    route.targetsFor('md').map((target) => target.ext),
    ['pdf', 'html', 'txt']
  );
  assert.deepEqual(
    route.targetsFor('csv').map((target) => target.ext),
    ['pdf', 'html', 'md', 'txt', 'tsv', 'json']
  );
  assert.deepEqual(
    route.targetsFor('epub').map((target) => target.ext),
    ['pdf', 'html', 'md', 'txt']
  );
});

test('默认目标符合交互预期', () => {
  assert.equal(route.defaultTargetFor('png'), 'jpg');
  assert.equal(route.defaultTargetFor('jpg'), 'png');
  assert.equal(route.defaultTargetFor('webp'), 'png');
  assert.equal(route.defaultTargetFor('txt'), 'pdf');
  assert.equal(route.defaultTargetFor('md'), 'html');
  assert.equal(route.defaultTargetFor('html'), 'md');
  assert.equal(route.defaultTargetFor('csv'), 'json');
  assert.equal(route.defaultTargetFor('json'), 'csv');
  assert.equal(route.defaultTargetFor('docx'), 'pdf');
  assert.equal(route.defaultTargetFor('xlsx'), 'csv');
  assert.equal(route.defaultTargetFor('pptx'), 'pdf');
  assert.equal(route.defaultTargetFor('epub'), 'pdf');
  assert.equal(route.defaultTargetFor('nope'), '');
});

test('PDF 目标带排版说明', () => {
  assert.equal(route.noteFor('docx', 'pdf'), '简化排版');
  assert.equal(route.noteFor('xlsx', 'pdf'), '简化排版');
  assert.equal(route.noteFor('pptx', 'pdf'), '简化排版');
  assert.equal(route.noteFor('png', 'pdf'), '单图一页');
  assert.equal(route.noteFor('md', 'pdf'), '');
});

test('路由链：直连、两跳与三跳上限', () => {
  assert.deepEqual(
    route.plan('md', 'html').steps.map((step) => `${step.from}>${step.to}`),
    ['md>html']
  );
  assert.deepEqual(
    route.plan('docx', 'pdf').steps.map((step) => `${step.from}>${step.to}`),
    ['docx>html', 'html>pdf']
  );
  assert.deepEqual(
    route.plan('md', 'txt').steps.map((step) => `${step.from}>${step.to}`),
    ['md>html', 'html>txt']
  );
  assert.deepEqual(
    route.plan('png', 'pdf').steps.map((step) => step.kind),
    ['image-pdf']
  );
  assert.equal(route.plan('png', 'png'), null);
  assert.equal(route.plan('pdf', 'png'), null);
  assert.equal(route.plan('txt', 'docx'), null);
  assert.equal(route.plan('nope', 'txt'), null);
});

test('文件选择器扩展名包含规范名与别名', () => {
  const extensions = catalog.allSourceFilterExtensions();
  assert.ok(extensions.includes('jpg'));
  assert.ok(extensions.includes('jpeg'));
  assert.ok(extensions.includes('markdown'));
  assert.ok(extensions.includes('htm'));
  assert.ok(extensions.includes('docm'));
  assert.ok(extensions.includes('xlsm'));
  assert.ok(extensions.includes('pptm'));
  assert.equal(new Set(extensions).size, extensions.length);
});

test('不支持的扩展名给出可读原因', () => {
  assert.equal(catalog.sourceFor('pdf'), null);
  assert.match(catalog.unsupportedReason('pdf'), /PDF/);
  assert.match(catalog.unsupportedReason('doc'), /DOCX/);
  assert.match(catalog.unsupportedReason('mp4'), /音视频/);
  assert.match(catalog.unsupportedReason('zip'), /压缩包/);
  assert.match(catalog.unsupportedReason('unknown-ext'), /不支持/);
});

test('目录快照包含界面需要的源格式与目标', () => {
  const snapshot = route.catalogSnapshot();
  const png = snapshot.sources.find((source) => source.ext === 'png');
  assert.ok(png);
  assert.equal(png.defaultTarget, 'jpg');
  assert.ok(png.targets.some((target) => target.ext === 'pdf'));
  const docx = snapshot.sources.find((source) => source.ext === 'docx');
  assert.ok(docx);
  assert.ok(docx.targets.some((target) => target.note === '简化排版'));
});
