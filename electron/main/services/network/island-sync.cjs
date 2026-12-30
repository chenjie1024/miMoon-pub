// 网络代理自动上岛：仅在稳定状态切换时同步「网络代理」组件的 onIsland，避免预备/停止中的内部重启造成闪动。
function createNetworkIslandSync(options = {}) {
  const getWidgetStore = typeof options.getWidgetStore === 'function' ? options.getWidgetStore : () => null;
  const onChanged = typeof options.onChanged === 'function' ? options.onChanged : () => {};
  let previousRunning = null;

  function sync(snapshot) {
    const status = snapshot && snapshot.status;
    if (status !== 'running' && status !== 'stopped' && status !== 'error') return false;
    const running = status === 'running';
    if (previousRunning === running) return false;
    previousRunning = running;
    const store = getWidgetStore();
    if (!store) return false;
    const target = store.get().widgets.find((widget) => widget.type === 'network-proxy');
    if (!target || target.onIsland === running) return false;
    const result = store.setIsland(target.id, running);
    if (!result || !result.ok) return false;
    store.save();
    onChanged();
    return true;
  }

  return { sync };
}

module.exports = { createNetworkIslandSync };
