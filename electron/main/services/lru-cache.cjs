// 小型 LRU 缓存：固定容量，命中时刷新新旧顺序，超出容量淘汰最久未用的键。
// 用在“不值得无限记住、但重复计算很贵”的地方（exe 图标、消息应用图标）。

function createLruCache(maxSize) {
  // 上限至少 1；非法值（undefined / 0 / NaN）按 1 处理，避免调用方拿到一个永不缓存的容器。
  const limit = Math.max(1, Math.floor(Number(maxSize) || 1));
  const map = new Map();

  return {
    get size() {
      return map.size;
    },
    limit: () => limit,
    has: (key) => map.has(key),
    // 命中即刷新顺序：Map 的插入顺序就是淘汰顺序。
    get(key) {
      if (!map.has(key)) return undefined;
      const value = map.get(key);
      map.delete(key);
      map.set(key, value);
      return value;
    },
    set(key, value) {
      if (map.has(key)) map.delete(key);
      map.set(key, value);
      if (map.size > limit) {
        const oldest = map.keys().next().value;
        map.delete(oldest);
      }
      return value;
    },
    delete: (key) => map.delete(key),
    clear: () => map.clear(),
    // 调试 / 测试用：按淘汰顺序返回键。
    keys: () => [...map.keys()],
  };
}

module.exports = { createLruCache };
