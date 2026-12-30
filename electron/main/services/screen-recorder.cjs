const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');

// 临时视频只由当前截图会话持有，预览和保存都不需要将整个视频读回 JS。
function createRecording(directory) {
  const temp = path.join(directory, '.mimoon-' + randomUUID() + '.webm');
  let handle;
  let saved;
  let pending = Promise.resolve();
  return {
    async begin() {
      await fs.mkdir(directory, { recursive: true });
      handle = await fs.open(temp, 'wx');
    },
    append(bytes) {
      if (!handle || !ArrayBuffer.isView(bytes) || !bytes.byteLength) throw Error('无效录屏数据');
      pending = pending.then(() => handle.writeFile(bytes));
      return pending;
    },
    async finish() {
      await pending;
      await handle.close();
      handle = null;
      if (!(await fs.stat(temp)).size) throw Error('录屏为空');
      return pathToFileURL(temp).href;
    },
    async save(name) {
      if (saved) return saved;
      const target = path.join(
        directory,
        typeof name === 'string' && name ? name : 'miMoon_' + Date.now() + '.webm'
      );
      await fs.copyFile(temp, target, fs.constants.COPYFILE_EXCL);
      saved = target;
      return saved;
    },
    async dispose() {
      try {
        await pending;
      } finally {
        await handle?.close();
        await fs.rm(temp, { force: true, maxRetries: 3, retryDelay: 100 });
      }
    },
  };
}
module.exports = { createRecording };
