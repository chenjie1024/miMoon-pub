// 快捷应用大文件夹网格：2×2 / 4×2 目录、3+迷你宫格收纳和完整目录浮层。
// 桌面启动器与看板预览共用；点击应用只发事件，由宿主决定是否打开。

(function () {
  const { computed, ref } = Vue;

  const QuickAppsGrid = {
    props: {
      widget: { type: Object, default: null },
      dense: { type: Boolean, default: false },
    },
    emits: ['open-app'],
    template: `
      <div class="qa-grid-root" :class="{ 'is-dense': dense }">
        <div v-if="!folders.length" class="qa-empty">
          <span v-html="emptyIcon"></span>
          <b>还没有快捷应用</b>
          <span>打开设置，创建一级目录并添加应用</span>
        </div>

        <div v-else class="qa-folder-grid">
          <section
            v-for="folder in folders"
            :key="folder.id"
            class="qa-folder-card"
            :class="{ 'is-wide': folder.size === '4x2' }"
          >
            <div
              class="qa-folder-shell"
              :class="{ 'is-wide': folder.size === '4x2', 'is-empty': !folder.apps.length }"
              @click.self="openFolder(folder)"
            >
              <button
                v-for="app in layoutFor(folder).big"
                :key="folder.id + '-' + app.id"
                class="qa-app"
                type="button"
                :title="appTitle(app)"
                @click.stop="emitOpen(app)"
              >
                <span class="qa-app-icon" :style="appStyle(app)">
                  <img v-if="app.icon" :src="app.icon" alt="" draggable="false" />
                  <i v-else>{{ initial(appTitle(app)) }}</i>
                </span>
                <span class="qa-app-name">{{ appTitle(app) }}</span>
              </button>

              <button
                v-if="layoutFor(folder).overflow.length"
                class="qa-overflow"
                type="button"
                :title="'查看「' + folder.name + '」全部应用'"
                @click.stop="openFolder(folder)"
              >
                <span
                  v-for="app in layoutFor(folder).overflow"
                  :key="folder.id + '-mini-' + app.id"
                  class="qa-mini"
                  :style="appStyle(app)"
                >
                  <img v-if="app.icon" :src="app.icon" alt="" draggable="false" />
                  <i v-else>{{ initial(appTitle(app)) }}</i>
                </span>
                <span v-if="layoutFor(folder).hidden" class="qa-more">+{{ layoutFor(folder).hidden }}</span>
              </button>

              <span v-if="!folder.apps.length" class="qa-empty-folder">空目录</span>
            </div>
            <button class="qa-folder-caption" type="button" @click="openFolder(folder)">
              <b>{{ folder.name }}</b>
              <span>{{ folder.apps.length }} 个应用</span>
              <span class="qa-chev">›</span>
            </button>
          </section>
        </div>

        <Transition name="qa-detail">
          <div v-if="activeFolder" class="qa-detail">
            <header class="qa-detail-head">
              <button class="qa-back" type="button" @click="activeFolderId = ''">‹ 返回</button>
              <b>{{ activeFolder.name }}</b>
              <span>{{ activeFolder.apps.length }} 个应用</span>
              <button class="qa-close-detail" type="button" aria-label="关闭目录" @click="activeFolderId = ''">×</button>
            </header>
            <div class="qa-detail-grid">
              <button
                v-for="app in activeFolder.apps"
                :key="'detail-' + app.id"
                class="qa-app"
                type="button"
                @click="emitOpen(app)"
              >
                <span class="qa-app-icon" :style="appStyle(app)">
                  <img v-if="app.icon" :src="app.icon" alt="" draggable="false" />
                  <i v-else>{{ initial(appTitle(app)) }}</i>
                </span>
                <span class="qa-app-name">{{ appTitle(app) }}</span>
              </button>
              <p v-if="!activeFolder.apps.length" class="qa-detail-empty">这个目录还没有应用</p>
            </div>
          </div>
        </Transition>
      </div>
    `,
    setup(props, { emit }) {
      const activeFolderId = ref('');
      const folders = computed(() => {
        if (!window.MiQuickApps) return [];
        return window.MiQuickApps.sanitizeConfig(props.widget && props.widget.config).folders;
      });
      const activeFolder = computed(
        () => folders.value.find((folder) => folder.id === activeFolderId.value) || null
      );
      const emptyIcon = (window.HeroIcons && window.HeroIcons.square2Stack) || '';

      function layoutFor(folder) {
        return window.MiQuickApps
          ? window.MiQuickApps.slotLayout(folder)
          : { big: folder.apps || [], overflow: [], hidden: 0 };
      }

      function appTitle(app) {
        return window.MiQuickApps ? window.MiQuickApps.appLabel(app) : (app && app.name) || '应用';
      }

      function initial(name) {
        return window.MiAppIcon ? window.MiAppIcon.fallbackText(name) : String(name || '?').trim().slice(0, 1);
      }

      function appStyle(app) {
        if (app && app.background) {
          return { background: app.background, color: '#fff' };
        }
        // 没有图标时用纯色背景 + 首字/首字母，作为最后兜底。
        return window.MiAppIcon
          ? window.MiAppIcon.fallbackStyle(appTitle(app), app && app.path)
          : {};
      }

      function openFolder(folder) {
        activeFolderId.value = folder.id;
      }

      function emitOpen(app) {
        if (!app) return;
        // 事件由宿主发给主进程；网格本身不直接开程序。
        emit('open-app', app);
      }

      return {
        folders,
        activeFolder,
        activeFolderId,
        emptyIcon,
        layoutFor,
        appTitle,
        initial,
        appStyle,
        openFolder,
        emitOpen,
      };
    },
  };

  window.MiQuickAppsGrid = QuickAppsGrid;
})();
