// 窗口资源加载器：按 ?window= 只注入该窗口需要的样式与脚本，最后再加载入口。
// 拆包前每个窗口都会解析全部 feature（约 1.2MB JS + 0.5MB CSS），包括用不到的工作台与
// 格式转换；这里改成按 src/bootstrap/manifest.js 的子集注入，直接减少每个渲染进程的
// 解析开销与堆占用。
//
// 为什么用 document.write 而不是 createElement + onload 串行：主进程大量使用
// `webContents.once('did-finish-load')` 之后立刻 send 初始数据（天气、快速添加、托盘菜单、
// 截图覆盖层等），渲染层的订阅是在 onMounted 里注册的。异步注入会让 load 事件早于 Vue
// 挂载，这些消息会在没人监听时被丢弃。document.write 是解析期写入，注入的脚本仍是
// 解析器阻塞脚本，load / did-finish-load 依旧发生在挂载之后，时序与拆分前一致。
(function () {
  const manifest = window.MiLoadManifest;
  const kind = (window.mimoon && window.mimoon.kind) || 'ball';
  // 主题与布局的作用域选择器是 body[data-kind=...]，先写好，样式一到就能命中。
  document.body.dataset.kind = kind;

  if (!manifest || !manifest.scriptGroups) {
    console.error('窗口资源清单缺失，无法加载界面');
    return;
  }

  // 未登记的窗口 kind 回退成全部分组，宁可多加载也不能白屏。
  const groups = manifest.kinds[kind] || manifest.groupOrder.slice();
  const order = manifest.groupOrder.filter((group) => group === 'shared' || groups.includes(group));

  // 按 groupOrder 展开分组；同一文件只注入一次。
  function collect(collection) {
    const files = [];
    const seen = new Set();
    for (const group of order) {
      for (const file of collection[group] || []) {
        if (seen.has(file)) continue;
        seen.add(file);
        files.push(file);
      }
    }
    return files;
  }

  const styles = collect(manifest.styleGroups);
  const scripts = collect(manifest.scriptGroups);

  // 解析期写入：脚本按顺序作为解析器阻塞脚本执行，main.js 永远最后一个。
  if (document.readyState === 'loading') {
    const parts = styles.map((href) => `<link rel="stylesheet" href="${href}">`);
    for (const src of scripts) parts.push(`<script src="${src}"></script>`);
    parts.push('<script src="src/main.js"></script>');
    document.write(parts.join('\n'));
    return;
  }

  // 兜底：加载器被放到 defer/async 之外的异常情况下（解析已结束），只能异步补加载，
  // 此时 did-finish-load 可能早于挂载，主进程的首帧消息有丢失风险。
  console.warn('窗口资源加载器未在解析期执行，改为异步加载');
  for (const href of styles) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    document.head.appendChild(link);
  }
  let pending = Promise.resolve();
  for (const src of scripts.concat(['src/main.js'])) {
    pending = pending.then(
      () =>
        new Promise((resolve) => {
          const script = document.createElement('script');
          script.src = src;
          script.async = false;
          script.addEventListener('load', resolve, { once: true });
          script.addEventListener('error', () => {
            console.error('窗口脚本加载失败：' + src);
            resolve();
          });
          document.head.appendChild(script);
        })
    );
  }
})();
