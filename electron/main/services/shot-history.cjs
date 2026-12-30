const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

// 缩略图独立读取。以成图作为提交标记，历史操作串行，避免清空和写入交错。
function createShotHistory(root, thumbnail) {
  let queue = Promise.resolve();
  const file = (id, ext) => path.join(root, id + ext);
  const extensions = ['.png', '.thumb', '.base', '.json'];
  const idPattern = /^\d{13}-[a-f0-9-]{36}$/;
  async function ids() {
    await fs.mkdir(root, { recursive: true });
    const names = new Set(await fs.readdir(root));
    const records = new Set();
    for (const name of names) {
      const ext = path.extname(name);
      const id = name.slice(0, -ext.length);
      if (!extensions.includes(ext) || !idPattern.test(id)) continue;
      if (names.has(id + '.png') && names.has(id + '.thumb')) records.add(id);
      else await fs.rm(file(id, ext), { force: true });
    }
    return [...records].sort().reverse();
  }
  async function remove(id) {
    for (const ext of extensions) await fs.rm(file(id, ext), { force: true });
  }
  async function trim(limit) {
    for (const id of (await ids()).slice(limit)) await remove(id);
  }
  async function add(buffer, layers, limit) {
    if (!limit) return;
    await fs.mkdir(root, { recursive: true });
    const id = Date.now() + '-' + randomUUID();
    try {
      await fs.writeFile(file(id, '.thumb'), thumbnail(buffer));
      if (layers) {
        await fs.writeFile(file(id, '.base'), layers.buffer);
        await fs.writeFile(file(id, '.json'), JSON.stringify(layers.items));
      }
      await fs.writeFile(file(id, '.png'), buffer);
      await trim(limit);
    } catch (error) {
      await remove(id);
      throw error;
    }
  }
  async function get(id) {
    if (!idPattern.test(id)) throw Error('无效截图编号');
    const buffer = await fs.readFile(file(id, '.png'));
    let layers;
    try {
      const items = JSON.parse(await fs.readFile(file(id, '.json'), 'utf8'));
      layers = { items, buffer: await fs.readFile(file(id, '.base')) };
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    return { buffer, layers };
  }
  async function list() {
    const entries = [];
    for (const id of await ids()) {
      const thumb = await fs.readFile(file(id, '.thumb'));
      entries.push({
        id,
        time: Number(id.slice(0, 13)),
        thumb: 'data:image/png;base64,' + thumb.toString('base64'),
      });
    }
    return entries;
  }
  function enqueue(operation) {
    return (...args) => {
      const result = queue.then(() => operation(...args));
      queue = result.catch((error) => console.error('shot history', error.message));
      return result;
    };
  }
  return {
    add: enqueue(add),
    trim: enqueue(trim),
    list: enqueue(list),
    get: enqueue(get),
    remove: enqueue(async (id) => {
      if (!idPattern.test(id)) throw Error('无效截图编号');
      const latest = (await ids())[0] === id;
      await remove(id);
      return latest;
    }),
  };
}
module.exports = { createShotHistory };
