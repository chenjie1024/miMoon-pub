// 快捷应用设置：管理一级大文件夹和应用快捷方式。
// 只保存路径与本地图标；不执行脚本，不读取应用内容。

(function () {
  const { computed, nextTick, onBeforeUnmount, onMounted, ref } = Vue;

  const QuickAppsConfigView = {
    template: `
      <div class="qc-stage" :class="'theme-' + theme">
        <form class="qc-card" @submit.prevent="save">
          <header class="qc-head">
            <span class="qc-mark" v-html="launcherIcon" aria-hidden="true"></span>
            <div>
              <h1>快捷应用设置</h1>
              <p>一级目录 · 2×2 / 4×2 大文件夹 · 只保存在本机</p>
            </div>
            <button class="qc-close" type="button" title="关闭" aria-label="关闭" @click="closeWindow">×</button>
          </header>

          <div class="qc-body">
            <aside class="qc-folders">
              <div class="qc-side-head">
                <b>一级目录</b>
                <span>{{ folders.length }} / 12</span>
              </div>
              <div class="qc-folder-list">
                <button
                  v-for="(folder, index) in folders"
                  :key="folder.id"
                  type="button"
                  class="qc-folder-row"
                  :class="{ active: folder.id === activeId }"
                  @click="selectFolder(folder.id)"
                >
                  <span class="qc-folder-icon"></span>
                  <span class="qc-folder-main">
                    <b>{{ folder.name || '未命名目录' }}</b>
                    <i>{{ folder.apps.length }} 个应用 · {{ folder.size === '4x2' ? '4×2' : '2×2' }}</i>
                  </span>
                  <span class="qc-folder-chev">›</span>
                </button>
                <p v-if="!folders.length" class="qc-side-empty">还没有一级目录</p>
              </div>
              <button class="qc-add-folder" type="button" :disabled="folders.length >= 12" @click="addFolder">
                <span>＋</span> 新建一级目录
              </button>
            </aside>

            <main v-if="activeFolder" class="qc-editor">
              <div class="qc-editor-head">
                <label class="qc-name-field">
                  <span>目录名称</span>
                  <input v-model="activeFolder.name" type="text" maxlength="40" placeholder="例如：工作" />
                </label>
                <div class="qc-size-field">
                  <span>文件夹尺寸</span>
                  <div class="qc-size-pills">
                    <button
                      v-for="size in ['2x2', '4x2']"
                      :key="size"
                      type="button"
                      :class="{ active: activeFolder.size === size }"
                      @click="activeFolder.size = size"
                    >{{ size === '4x2' ? '4×2' : '2×2' }}</button>
                  </div>
                </div>
                <div class="qc-order-field">
                  <button type="button" title="上移目录" :disabled="!canMove(-1)" @click="moveFolder(-1)">↑</button>
                  <button type="button" title="下移目录" :disabled="!canMove(1)" @click="moveFolder(1)">↓</button>
                  <button type="button" class="qc-delete-folder" title="删除目录" @click="removeFolder">删除目录</button>
                </div>
              </div>

              <div class="qc-app-head">
                <div>
                  <b>目录内应用</b>
                  <span>{{ activeFolder.apps.length }} / 60</span>
                </div>
                <button class="qc-pick" type="button" @click="pickApp">选择 .exe / .lnk</button>
              </div>

              <div class="qc-apps">
                <div
                  v-for="app in activeFolder.apps"
                  :key="app.id"
                  class="qc-app"
                  role="button"
                  tabindex="0"
                  :title="'编辑 ' + appLabel(app)"
                  @click="editApp(app)"
                  @keydown.enter.prevent="editApp(app)"
                >
                  <span class="qc-app-icon" :style="iconStyle(app)">
                    <img v-if="app.icon" :src="app.icon" alt="" />
                    <i v-else>{{ initial(appLabel(app)) }}</i>
                  </span>
                  <span class="qc-app-name" :title="app.path">{{ appLabel(app) }}</span>
                  <button type="button" class="qc-remove" title="移出目录" @click.stop="removeApp(app)">×</button>
                </div>
                <div v-if="!activeFolder.apps.length" class="qc-apps-empty">
                  <span>还没有应用</span>
                  <p>从下方搜索已安装应用，或手动选择 .exe / .lnk。</p>
                </div>
              </div>

              <section class="qc-search-box">
                <div class="qc-search-line">
                  <span class="qc-search-icon">⌕</span>
                  <input
                    v-model="query"
                    type="text"
                    placeholder="搜索已安装应用，例如「微信」"
                    @input="queueSearch"
                  />
                  <span v-if="searching" class="qc-search-spin"></span>
                </div>
                <div v-if="results.length" class="qc-results">
                  <button
                    v-for="item in results"
                    :key="item.id"
                    type="button"
                    class="qc-result"
                    @click="addApp(item)"
                  >
                    <span class="qc-result-icon" :style="iconStyle(item)">
                      <img v-if="item.icon" :src="item.icon" alt="" />
                      <i v-else>{{ initial(item.name) }}</i>
                    </span>
                    <span class="qc-result-main">
                      <b>{{ item.name }}</b>
                      <i>{{ item.description ? item.description + ' · ' + item.path : item.path }}</i>
                    </span>
                    <span class="qc-result-add">＋</span>
                  </button>
                </div>
                <p v-else-if="query.trim() && !searching" class="qc-search-hint">没有找到匹配的应用</p>
                <p v-else class="qc-search-hint">输入应用名搜索；也可以直接选择快捷方式文件。</p>
              </section>
            </main>

            <main v-else class="qc-editor qc-editor-empty">
              <span class="qc-big-folder"></span>
              <b>先创建一个一级目录</b>
              <p>目录会显示为 2×2 或 4×2 大文件夹，应用直接放在里面。</p>
              <button type="button" class="qc-primary" @click="addFolder">新建一级目录</button>
            </main>
          </div>

          <div v-if="editingApp" class="qc-app-editor-layer" @click.self="cancelEditApp">
            <section class="qc-app-editor" role="dialog" aria-modal="true" aria-label="编辑应用">
              <header class="qc-ae-head">
                <div>
                  <b>编辑应用</b>
                  <span>{{ editingApp.name }}</span>
                </div>
                <button type="button" class="qc-ae-close" aria-label="关闭" @click="cancelEditApp">×</button>
              </header>

              <div class="qc-ae-body">
                <div class="qc-ae-preview">
                  <span class="qc-ae-icon" :style="editPreviewStyle">
                    <img v-if="draftIcon" :src="draftIcon" alt="" />
                    <i v-else>{{ initial(draftTitle || editingApp.name) }}</i>
                  </span>
                  <div class="qc-ae-preview-info">
                    <b>{{ draftTitle.trim() || editingApp.name }}</b>
                    <span>{{ editingApp.path }}</span>
                  </div>
                </div>

                <label class="qc-field">
                  <span>显示标题</span>
                  <input
                    v-model="draftTitle"
                    type="text"
                    maxlength="40"
                    placeholder="留空则显示应用原名"
                    @keydown.enter.prevent="saveAppEdit"
                  />
                </label>

                <div class="qc-ae-row">
                  <span class="qc-ae-label">自定义图标</span>
                  <div class="qc-ae-actions">
                    <button type="button" class="qc-ae-btn" @click="chooseIcon">
                      {{ draftIcon ? '更换图片' : '选择图片' }}
                    </button>
                    <button v-if="draftIcon || draftIconCustom" type="button" class="qc-ae-link" @click="resetCustomIcon">
                      恢复自动图标
                    </button>
                  </div>
                  <input ref="iconInput" class="qc-hidden-input" type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/x-icon" @change="onIconFile" />
                </div>

                <div class="qc-ae-row qc-ae-bg-row">
                  <span class="qc-ae-label">图标背景</span>
                  <div class="qc-ae-bg-tools">
                    <div class="qc-bg-tabs">
                      <button
                        v-for="item in backgroundOptions"
                        :key="item.value"
                        type="button"
                        :class="{ active: draftBackgroundType === item.value }"
                        @click="draftBackgroundType = item.value"
                      >{{ item.label }}</button>
                    </div>
                    <label v-if="draftBackgroundType === 'solid'" class="qc-color-field">
                      <input v-model="draftSolidColor" type="color" />
                      <span>{{ draftSolidColor }}</span>
                    </label>
                    <div v-if="draftBackgroundType === 'gradient'" class="qc-gradient-fields">
                      <label class="qc-color-field">
                        <input v-model="draftGradientFrom" type="color" />
                        <span>起始</span>
                      </label>
                      <label class="qc-color-field">
                        <input v-model="draftGradientTo" type="color" />
                        <span>结束</span>
                      </label>
                    </div>
                  </div>
                </div>
              </div>

              <footer class="qc-ae-foot">
                <button type="button" class="qc-cancel" @click="cancelEditApp">取消</button>
                <button type="button" class="qc-primary" @click="saveAppEdit">保存应用</button>
              </footer>
            </section>
          </div>

          <footer class="qc-foot">
            <span class="qc-error">{{ error }}</span>
            <button type="button" class="qc-cancel" @click="closeWindow">取消</button>
            <button type="submit" class="qc-primary" :disabled="saving">{{ saving ? '保存中…' : '保存设置' }}</button>
          </footer>
        </form>
      </div>
    `,
    setup() {
      const api = window.mimoon;
      const folders = ref([]);
      const windowConfig = ref({ width: 480, height: 520, topmost: true });
      const activeId = ref('');
      const query = ref('');
      const results = ref([]);
      const searching = ref(false);
      const saving = ref(false);
      const error = ref('');
      const theme = ref('light');
      const launcherIcon = (window.HeroIcons && window.HeroIcons.square2Stack) || '';
      let searchTimer = 0;
      let searchSeq = 0;
      let unsubscribeConfig = null;

      const activeFolder = computed(
        () => folders.value.find((folder) => folder.id === activeId.value) || null
      );
      const editingApp = ref(null);
      const iconInput = ref(null);
      const draftTitle = ref('');
      const draftIcon = ref('');
      const draftIconCustom = ref(false);
      const draftBackgroundType = ref('auto');
      const draftSolidColor = ref('#4f7fe8');
      const draftGradientFrom = ref('#6b5cf0');
      const draftGradientTo = ref('#4f9dff');
      const backgroundOptions = [
        { value: 'auto', label: '自动' },
        { value: 'solid', label: '纯色' },
        { value: 'gradient', label: '渐变' },
      ];

      function appLabel(app) {
        return window.MiQuickApps ? window.MiQuickApps.appLabel(app) : (app && app.name) || '应用';
      }

      function initial(name) {
        return window.MiAppIcon
          ? window.MiAppIcon.fallbackText(name)
          : String(name || '?').trim().slice(0, 1);
      }

      function iconStyle(app) {
        if (app && app.background) return { background: app.background, color: '#fff' };
        return window.MiAppIcon
          ? window.MiAppIcon.fallbackStyle(appLabel(app), app && app.path)
          : {};
      }

      const editPreviewStyle = computed(() => {
        if (draftBackgroundType.value === 'solid') {
          return { background: draftSolidColor.value, color: '#fff' };
        }
        if (draftBackgroundType.value === 'gradient') {
          return {
            background: `linear-gradient(135deg, ${draftGradientFrom.value}, ${draftGradientTo.value})`,
            color: '#fff',
          };
        }
        return window.MiAppIcon
          ? window.MiAppIcon.fallbackStyle(
              draftTitle.value.trim() || (editingApp.value && editingApp.value.name),
              editingApp.value && editingApp.value.path
            )
          : {};
      });

      function apply(next) {
        if (!next || !next.widget) return;
        const config =
          window.MiQuickApps && window.MiQuickApps.sanitizeConfig
            ? window.MiQuickApps.sanitizeConfig(next.widget.config)
            : { folders: [], window: { width: 480, height: 520, topmost: true } };
        folders.value = config.folders;
        windowConfig.value = config.window;
        if (!folders.value.some((folder) => folder.id === activeId.value)) {
          activeId.value = folders.value[0] ? folders.value[0].id : '';
        }
        theme.value =
          (next.settings && next.settings.theme) === 'dark' ? 'dark' : 'light';
        if (window.MiTheme) window.MiTheme.apply((next.settings && next.settings.theme) || 'light');
      }

      async function load() {
        try {
          const state = await api.getQuickAppsConfig();
          apply(state);
        } catch (cause) {
          error.value = '读取设置失败';
        }
      }

      function selectFolder(id) {
        activeId.value = id;
      }

      function newId(prefix) {
        return window.MiQuickApps && window.MiQuickApps.newId
          ? window.MiQuickApps.newId(prefix)
          : `${prefix}-${Date.now()}`;
      }

      function addFolder() {
        if (folders.value.length >= 12) return;
        const folder = {
          id: newId('folder'),
          name: `目录 ${folders.value.length + 1}`,
          size: '2x2',
          apps: [],
        };
        folders.value.push(folder);
        activeId.value = folder.id;
        nextTick(() => {
          const input = document.querySelector('.qc-name-field input');
          if (input) input.focus();
        });
      }

      function canMove(delta) {
        const index = folders.value.findIndex((folder) => folder.id === activeId.value);
        return index >= 0 && index + delta >= 0 && index + delta < folders.value.length;
      }

      function moveFolder(delta) {
        const index = folders.value.findIndex((folder) => folder.id === activeId.value);
        const target = index + delta;
        if (index < 0 || target < 0 || target >= folders.value.length) return;
        const [folder] = folders.value.splice(index, 1);
        folders.value.splice(target, 0, folder);
      }

      function removeFolder() {
        const index = folders.value.findIndex((folder) => folder.id === activeId.value);
        if (index < 0) return;
        folders.value.splice(index, 1);
        activeId.value = folders.value[Math.min(index, folders.value.length - 1)]
          ? folders.value[Math.min(index, folders.value.length - 1)].id
          : '';
      }

      function addApp(item) {
        if (!activeFolder.value || !item) return;
        if (activeFolder.value.apps.some((app) => app.path === item.path)) return;
        activeFolder.value.apps.push({
          id: newId('app'),
          name: String(item.name || '应用').slice(0, 80),
          title: '',
          path: String(item.path || ''),
          icon: String(item.icon || ''),
          iconCustom: false,
          background: '',
          source:
            item.source === 'running'
              ? 'running'
              : item.source === 'system'
                ? 'system'
                : 'shortcut',
        });
      }

      function removeApp(app) {
        if (!activeFolder.value) return;
        activeFolder.value.apps = activeFolder.value.apps.filter((entry) => entry.id !== app.id);
      }

      function editApp(app) {
        if (!app) return;
        editingApp.value = app;
        draftTitle.value = app.title || '';
        draftIcon.value = app.icon || '';
        draftIconCustom.value = Boolean(app.iconCustom);
        const background = String(app.background || '');
        const gradient = background.match(
          /^linear-gradient\(\s*135deg\s*,\s*(#[0-9a-f]{6})\s*,\s*(#[0-9a-f]{6})\s*\)$/i
        );
        if (gradient) {
          draftBackgroundType.value = 'gradient';
          draftGradientFrom.value = gradient[1];
          draftGradientTo.value = gradient[2];
        } else if (/^#[0-9a-f]{6}$/i.test(background)) {
          draftBackgroundType.value = 'solid';
          draftSolidColor.value = background;
        } else {
          draftBackgroundType.value = 'auto';
        }
        error.value = '';
      }

      function cancelEditApp() {
        editingApp.value = null;
        draftIcon.value = '';
        draftTitle.value = '';
        draftIconCustom.value = false;
      }

      function chooseIcon() {
        if (iconInput.value) iconInput.value.click();
      }

      function readImageIcon(file) {
        return new Promise((resolve) => {
          const reader = new FileReader();
          reader.onerror = () => resolve('');
          reader.onload = () => {
            const image = new Image();
            image.onerror = () => resolve('');
            image.onload = () => {
              try {
                const size = 128;
                const canvas = document.createElement('canvas');
                canvas.width = size;
                canvas.height = size;
                const context = canvas.getContext('2d');
                const scale = Math.max(size / image.width, size / image.height);
                const width = image.width * scale;
                const height = image.height * scale;
                context.drawImage(
                  image,
                  (size - width) / 2,
                  (size - height) / 2,
                  width,
                  height
                );
                resolve(canvas.toDataURL('image/png'));
              } catch {
                resolve('');
              }
            };
            image.src = String(reader.result || '');
          };
          reader.readAsDataURL(file);
        });
      }

      async function onIconFile(event) {
        const file = event.target && event.target.files && event.target.files[0];
        if (event.target) event.target.value = '';
        const imageLike =
          /^image\//i.test(file && file.type ? file.type : '') ||
          /\.(?:png|jpe?g|webp|gif|ico)$/i.test(file && file.name ? file.name : '');
        if (!file || !imageLike) {
          error.value = '请选择图片文件';
          return;
        }
        const icon = await readImageIcon(file);
        if (!icon) {
          error.value = '读取图片失败';
          return;
        }
        draftIcon.value = icon;
        draftIconCustom.value = true;
        error.value = '';
      }

      function resetCustomIcon() {
        draftIcon.value = '';
        draftIconCustom.value = false;
      }

      function draftBackground() {
        if (draftBackgroundType.value === 'solid') return draftSolidColor.value;
        if (draftBackgroundType.value === 'gradient') {
          return `linear-gradient(135deg, ${draftGradientFrom.value}, ${draftGradientTo.value})`;
        }
        return '';
      }

      function saveAppEdit() {
        const app = editingApp.value;
        if (!app) return;
        app.title = draftTitle.value.trim().slice(0, 40);
        app.icon = draftIcon.value;
        app.iconCustom = Boolean(draftIcon.value) && Boolean(draftIconCustom.value);
        app.background = draftBackground();
        editingApp.value = null;
      }

      function queueSearch() {
        window.clearTimeout(searchTimer);
        const text = query.value.trim();
        if (!text) {
          results.value = [];
          searching.value = false;
          return;
        }
        searchTimer = window.setTimeout(() => runSearch(text), 180);
      }

      async function runSearch(text) {
        const seq = ++searchSeq;
        searching.value = true;
        try {
          const list = await api.searchQuickApps(text);
          if (seq !== searchSeq) return;
          results.value = Array.isArray(list) ? list : [];
        } catch (cause) {
          if (seq === searchSeq) results.value = [];
        } finally {
          if (seq === searchSeq) searching.value = false;
        }
      }

      async function pickApp() {
        try {
          const result = await api.pickQuickApp();
          if (result && result.ok && result.app) {
            addApp({ ...result.app, source: 'shortcut' });
          } else if (result && result.error) {
            error.value = result.error;
          }
        } catch (cause) {
          error.value = '选择应用失败';
        }
      }

      async function save() {
        if (saving.value) return;
        saving.value = true;
        error.value = '';
        try {
          const config =
            window.MiQuickApps && window.MiQuickApps.sanitizeConfig
              ? window.MiQuickApps.sanitizeConfig({
                  folders: folders.value,
                  window: windowConfig.value,
                })
              : { folders: folders.value, window: windowConfig.value };
          const result = await api.saveQuickAppsConfig(config);
          if (result && result.ok) {
            api.closeQuickAppsConfig();
          } else {
            error.value = (result && result.error) || '保存失败';
          }
        } catch (cause) {
          error.value = '保存失败，请重试';
        } finally {
          saving.value = false;
        }
      }

      function closeWindow() {
        api.closeQuickAppsConfig();
      }

      onMounted(() => {
        load();
        unsubscribeConfig = api.onQuickAppsConfigChanged
          ? api.onQuickAppsConfigChanged((next) => apply(next))
          : null;
      });

      onBeforeUnmount(() => {
        window.clearTimeout(searchTimer);
        if (typeof unsubscribeConfig === 'function') unsubscribeConfig();
      });

      return {
        folders,
        activeId,
        activeFolder,
        query,
        results,
        searching,
        saving,
        error,
        theme,
        launcherIcon,
        addFolder,
        selectFolder,
        canMove,
        moveFolder,
        removeFolder,
        appLabel,
        initial,
        iconStyle,
        editingApp,
        iconInput,
        draftTitle,
        draftIcon,
        draftIconCustom,
        draftBackgroundType,
        draftSolidColor,
        draftGradientFrom,
        draftGradientTo,
        backgroundOptions,
        editPreviewStyle,
        editApp,
        cancelEditApp,
        chooseIcon,
        onIconFile,
        resetCustomIcon,
        saveAppEdit,
        addApp,
        removeApp,
        queueSearch,
        pickApp,
        save,
        closeWindow,
      };
    },
  };

  window.MiQuickAppsConfigView = QuickAppsConfigView;
})();
