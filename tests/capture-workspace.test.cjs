const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createShotHistory } = require('../electron/main/services/shot-history.cjs');
const { createRecording } = require('../electron/main/services/screen-recorder.cjs');
const { exportGuide } = require('../electron/main/services/step-export.cjs');

async function folder(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mimoon-capture-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

test('历史持久化、图层、队列、淘汰和关闭历史', async (t) => {
  const root = await folder(t);
  const image = Buffer.from('PNG');
  const layers = { buffer: Buffer.from('cropped'), items: [{ type: 'rect' }] };
  const history = createShotHistory(root, () => image);
  await Promise.all(Array.from({ length: 12 }, () => history.add(image, layers, 10)));
  const restored = createShotHistory(root, () => image);
  const entries = await restored.list();
  assert.equal(entries.length, 10);
  assert.deepEqual(await restored.get(entries[0].id), { buffer: image, layers });
  await restored.remove(entries[0].id);
  assert.equal((await restored.list()).length, 9);
  await restored.trim(0);
  await restored.add(image, null, 0);
  assert.deepEqual(await fs.readdir(root), []);
});
test('视频分块按序写入，退出后只保留用户保存的视频', async (t) => {
  const root = await folder(t);
  const file = createRecording(root);
  await file.begin();
  await Promise.all(['test', 'video'].map((part) => file.append(Buffer.from(part))));
  assert.match(await file.finish(), /^file:/);
  const saved = await file.save();
  assert.equal(await file.save(), saved);
  await file.dispose();
  assert.equal(await fs.readFile(saved, 'utf8'), 'testvideo');
  const canceled = createRecording(root);
  await canceled.begin();
  await canceled.dispose();
  assert.deepEqual(await fs.readdir(root), [path.basename(saved)]);
});
test('教程导出转义外部文字，Markdown 图片使用相对路径', async (t) => {
  const root = await folder(t);
  const items = [{ title: '<script>', description: '<img src=x>', image: Buffer.from('PNG') }];
  const html = path.join(root, 'test.html');
  await exportGuide(html, 'html', 'Title', items);
  const body = await fs.readFile(html, 'utf8');
  assert.doesNotMatch(body, /<script>|<img src=x>/);
  assert.match(body, /data:image\/png;base64,UE5H/);
  const md = path.join(root, 'test.md');
  await exportGuide(md, 'md', 'Title', items);
  const image = (await fs.readFile(md, 'utf8')).match(/\((images-.*?\.png)\)/)[1];
  assert.equal(await fs.readFile(path.join(root, image), 'utf8'), 'PNG');
});
