const { nativeImage } = require('electron');
const { createShotHistory } = require('../services/shot-history.cjs');

function registerShotHistory(
  ipcMain,
  {
    screenshot,
    root,
    limit,
    forgetLast,
    panel,
    startShot,
    captureEntryForSender,
    pins,
    shotSaveDir,
    cancelShot,
    notifyUser,
  }
) {
  const { pngSize, copyPng, savePng } = screenshot;
  const history = createShotHistory(root, (buffer) => {
    const image = nativeImage.createFromBuffer(buffer);
    const { width, height } = image.getSize();
    return image.resize(width >= height ? { width: 300 } : { height: 300 }).toPNG();
  });
  ipcMain.handle('shot-history:open', (event) => {
    if (event.sender !== panel()?.webContents) return false;
    return startShot({ history: true });
  });
  ipcMain.handle('shot-history:action', async (event, action, id) => {
    if (!captureEntryForSender(event.sender)) return null;
    if (action === 'list') return { entries: await history.list(), limit: limit() };
    if (action === 'clear') {
      forgetLast();
      return history.trim(0);
    }
    if (typeof id !== 'string') return null;
    if (action === 'remove') {
      if (await history.remove(id)) forgetLast();
      return true;
    }
    const shot = await history.get(id);
    if (!captureEntryForSender(event.sender)) return null;
    if (action === 'preview') return shot.buffer;
    if (action === 'edit') return shot;
    if (action === 'copy') return copyPng(shot.buffer);
    if (action === 'save') return savePng(shot.buffer, shotSaveDir());
    if (action === 'pin') {
      if (!pins()?.create({ ...shot, ...pngSize(shot.buffer) })) return false;
      cancelShot();
      return true;
    }
    return null;
  });
  function trim() {
    if (!limit()) forgetLast();
    history.trim(limit()).catch(() => notifyUser('截图历史清理失败，请检查目录权限'));
  }
  trim();
  return {
    trim,
    add(buffer, layers) {
      history.add(buffer, layers, limit()).catch(() => notifyUser('截图已完成，历史写入失败'));
    },
  };
}
module.exports = { registerShotHistory };
