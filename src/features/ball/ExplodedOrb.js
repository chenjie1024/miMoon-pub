// 五层透明图取自 landing/showcase/product.js 的同一视角，从前到后排列。
(function () {
  const parts = ['glass', 'face', 'frame', 'board', 'rear'];
  const middle = (parts.length - 1) / 2;
  const stepX = 0.73;
  const stepY = -0.22;

  // 贴边时小球的透明窗口有一部分在屏幕外，只在窗口与工作区的交集内展开。
  function assemblyLayout(ballSize) {
    const { screen, innerWidth, innerHeight, screenX: x, screenY: y } = window;
    const left = Math.max(0, screen.availLeft - x) + 5;
    const top = Math.max(0, screen.availTop - y) + 5;
    const right = Math.min(innerWidth, screen.availLeft + screen.availWidth - x) - 5;
    const bottom = Math.min(innerHeight, screen.availTop + screen.availHeight - y) - 5;
    const spanX = 1 + (parts.length - 1) * stepX;
    const spanY = 1 + (parts.length - 1) * Math.abs(stepY);
    const size = Math.min(
      68, Math.max(38, ballSize + 12), (right - left) / spanX, (bottom - top) / spanY
    );
    const halfW = size * spanX / 2;
    const halfH = size * spanY / 2;
    const cx = Math.max(left + halfW, Math.min(innerWidth / 2, right - halfW));
    const cy = Math.max(top + halfH, Math.min(innerHeight / 2, bottom - halfH));
    return {
      '--part-size': size + 'px',
      '--start-scale': Math.min(0.85, ballSize / size),
      '--center-x': cx - innerWidth / 2 + 'px',
      '--center-y': cy - innerHeight / 2 + 'px',
    };
  }

  window.MiExplodedOrb = {
    props: {
      active: Boolean,
      settings: { type: Object, required: true },
    },
    template: `
      <div class="exploded-orb" :class="{ active }" :style="layout" aria-hidden="true">
        <span v-for="part in layers" :key="part.name" class="orb-part"
          :class="'orb-part--' + part.name" :style="part.style"></span>
      </div>
    `,
    setup(props) {
      const layers = parts.map((name, index) => ({
        name,
        style: {
          zIndex: parts.length - index,
          backgroundPosition: (index * 100) / (parts.length - 1) + '% 50%',
          '--dx': (index - middle) * stepX,
          '--dy': (index - middle) * stepY,
          '--delay': (middle - Math.abs(index - middle)) * 55 + 'ms',
        },
      }));
      // 小球会在挂载后吸附到屏幕边缘，展开时再按当前窗口位置测量，合拢期间保留原布局。
      const layout = Vue.shallowRef(assemblyLayout(props.settings.size));
      Vue.watch(
        () => [props.active, props.settings.size, props.settings.x, props.settings.y],
        ([active, size]) => {
          if (active) layout.value = assemblyLayout(size);
        }
      );
      return { layers, layout };
    },
  };
})();
