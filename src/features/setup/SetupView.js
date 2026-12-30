// 安装窗口视图：声明 → 位置 → 安装 → 完成，以及已安装后的维护入口。

(function () {
  const { reactive, ref, computed, onMounted, onBeforeUnmount } = Vue;
  const api = window.mimoon;

  const STEPS = ['prepare', 'copy', 'swap', 'launch', 'finalize', 'done'];
  const STEP_LABELS = {
    prepare: '检查安装目录',
    copy: '复制程序文件',
    swap: '切换安装目录',
    launch: '启动新版本验证',
    finalize: '写入快捷方式与卸载信息',
    done: '安装完成',
  };

  const SetupView = {
    template: `
      <div class="mi-shell">
        <div class="mi-card setup-card" :class="{ visible }">
          <header class="mi-head">
            <div class="mi-brand">
              <span class="mi-mark">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M20 14.2A8.2 8.2 0 0 1 9.8 4a8.2 8.2 0 1 0 10.2 10.2Z" />
                </svg>
              </span>
              <b>miMoon 月伴</b>
              <span class="mi-tag">v{{ state.version }}</span>
            </div>
            <button
              v-if="page !== 'installing'"
              class="mi-icon-btn"
              @click="close"
              aria-label="关闭"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </header>

          <div v-if="state.preview" class="setup-preview">安装窗口预览：不会真正写入磁盘或注册表。</div>

          <div v-if="page === 'welcome' || page === 'location'" class="mi-steps">
            <span class="mi-step" :class="{ active: page === 'welcome', done: page === 'location' }"><i>1</i>声明</span>
            <span class="mi-step-line">·</span>
            <span class="mi-step" :class="{ active: page === 'location' }"><i>2</i>位置</span>
            <span class="mi-step-line">·</span>
            <span class="mi-step"><i>3</i>安装</span>
            <span class="mi-step-line">·</span>
            <span class="mi-step"><i>4</i>完成</span>
          </div>

          <main class="mi-body">
            <template v-if="page === 'welcome'">
              <h1 class="mi-title">安装 miMoon 月伴</h1>
              <p class="mi-sub">本地优先的桌面 TODO 工作台。默认安装到当前用户目录，不需要管理员权限；也可以安装到其它磁盘或中文路径。</p>

              <pre class="setup-statement">{{ state.statement }}</pre>

              <label class="setup-agree">
                <input type="checkbox" v-model="accepted" />
                <span>我已阅读并同意上述使用声明</span>
              </label>
            </template>

            <template v-else-if="page === 'location'">
              <h1 class="mi-title">选择安装位置</h1>
              <p class="mi-sub">可以安装到任意当前用户有写权限的文件夹，支持中文路径与其它磁盘；任务与设置始终保存在你的用户数据目录，不受影响。</p>

              <section class="setup-field">
                <span class="setup-label">安装目录</span>
                <div class="setup-dir">
                  <input v-model="dirInput" spellcheck="false" @blur="checkDir" />
                  <button class="mi-btn ghost" @click="chooseDir">浏览…</button>
                </div>
                <div v-if="drives.length > 1" class="setup-drives">
                  <button
                    v-for="drive in drives"
                    :key="drive.root"
                    type="button"
                    class="setup-drive"
                    :class="{ active: activeDrive === drive.root }"
                    @click="chooseDrive(drive.root)"
                  >
                    <b>{{ drive.root }}</b>
                    <span>{{ drive.freeText }}</span>
                  </button>
                </div>
                <div class="setup-disk">
                  <span>可用空间 {{ spaceText || state.freeText }}</span>
                  <span>{{ dirHint }}</span>
                </div>
                <p v-if="dirError" class="mi-error">{{ dirError }}</p>
                <p v-if="dirError && dirHintText" class="mi-note mi-selectable">{{ dirHintText }}</p>
                <div v-if="dirWarnings.length" class="mi-warn">
                  <div v-for="warning in dirWarnings" :key="warning">· {{ warning }}</div>
                </div>
              </section>

              <div v-if="state.legacy.found" class="mi-warn">
                检测到旧版 miMoon 月伴{{ state.legacy.version ? ' ' + state.legacy.version : '' }}。
                安装到同一目录会替换旧版本，任务与设置会保留。
              </div>
              <div v-else-if="dirUnknown" class="mi-warn">
                该文件夹不为空，且看起来不是 miMoon 月伴 的安装目录。继续安装会把现有内容移入备份目录。
              </div>

              <div class="setup-option">
                <div class="setup-option-text">
                  <b>桌面快捷方式</b>
                  <span>在桌面创建 miMoon 月伴 图标</span>
                </div>
                <input class="mi-toggle" type="checkbox" v-model="options.desktop" />
              </div>

              <div class="setup-option">
                <div class="setup-option-text">
                  <b>开始菜单快捷方式</b>
                  <span>在开始菜单的“程序”中创建入口</span>
                </div>
                <input class="mi-toggle" type="checkbox" v-model="options.startMenu" />
              </div>
            </template>

            <template v-else-if="page === 'installing'">
              <h1 class="mi-title">正在安装</h1>
              <p class="mi-sub">{{ progress.detail || '正在准备…' }}</p>

              <div class="setup-progress" aria-hidden="true">
                <i :style="{ width: progress.percent + '%' }"></i>
              </div>
              <div class="setup-progress-meta">
                <span>{{ progress.percent }}%</span>
                <span>{{ STEP_LABELS[progress.step] || '' }}</span>
              </div>

              <div class="setup-steps-list">
                <div
                  v-for="step in steps"
                  :key="step"
                  class="setup-step-row"
                  :class="{ active: progress.step === step, done: stepDone(step) }"
                >
                  <i>{{ stepDone(step) ? '✓' : '' }}</i>
                  <span>{{ STEP_LABELS[step] }}</span>
                </div>
              </div>

              <p class="mi-note">安装过程中请不要关闭窗口。安装完成后 miMoon 月伴 会自动启动。</p>
            </template>

            <template v-else-if="page === 'done'">
              <div class="setup-done">
                <span class="setup-done-icon" :class="{ error: !result || !result.ok }">
                  <svg v-if="result && result.ok" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                  <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M12 8v5" />
                    <path d="M12 16.5h.01" />
                    <circle cx="12" cy="12" r="8.5" />
                  </svg>
                </span>

                <h3 v-if="result && result.ok">miMoon 月伴 已安装</h3>
                <h3 v-else-if="result && result.code === 'app-running'">miMoon 月伴 正在运行</h3>
                <h3 v-else-if="result && result.code === 'need-admin'">需要管理员权限</h3>
                <h3 v-else-if="result && result.code === 'no-drive'">找不到目标磁盘</h3>
                <h3 v-else-if="result && result.code === 'not-writable'">没有写入权限</h3>
                <h3 v-else>安装没有完成</h3>

                <p v-if="result && result.ok">新版本已启动。快捷方式与“应用和功能”条目已写入，任务数据保持不变。</p>
                <p v-else-if="result && result.code === 'app-running'">
                  需要先退出正在运行的 miMoon 月伴，才能替换程序文件。你的任务与设置已经保存。
                </p>
                <p v-else>{{ (result && result.message) || '请重试，或换一个安装目录。' }}</p>
                <p v-if="result && !result.ok && result.hint" class="mi-note mi-selectable">{{ result.hint }}</p>

                <ul v-if="result && result.warnings && result.warnings.length" class="setup-warnings">
                  <li v-for="warning in result.warnings" :key="warning">· {{ warning }}</li>
                </ul>

                <p v-if="result && result.ok && result.targetDir" class="mi-note mi-selectable">{{ result.targetDir }}</p>
              </div>
            </template>

            <template v-else-if="page === 'maintain'">
              <h1 class="mi-title">miMoon 月伴 已安装</h1>
              <p class="mi-sub">可以打开已安装版本，或修复快捷方式与卸载信息。</p>

              <dl class="setup-maintain-list">
                <div>
                  <dt>版本</dt>
                  <dd>{{ state.marker && state.marker.version ? state.marker.version : state.version }}</dd>
                </div>
                <div>
                  <dt>位置</dt>
                  <dd>{{ state.marker ? state.marker.installDir : state.installDir }}</dd>
                </div>
                <div>
                  <dt>模式</dt>
                  <dd>已安装</dd>
                </div>
              </dl>

              <p class="mi-note">修复安装会先确认使用声明，然后重新校验程序文件并重建快捷方式与卸载信息，不会删除任务与设置。</p>
            </template>
          </main>

          <footer class="mi-foot">
            <template v-if="page === 'welcome'">
              <button class="mi-btn ghost left" @click="close">退出</button>
              <button class="mi-btn primary" :disabled="!accepted" @click="goLocation">同意并继续</button>
            </template>

            <template v-else-if="page === 'location'">
              <button class="mi-btn ghost left" @click="page = 'welcome'">返回</button>
              <button class="mi-btn primary" :disabled="!dirInput || busy" @click="startInstall">
                {{ busy ? '准备中…' : '安装' }}
              </button>
            </template>

            <template v-else-if="page === 'installing'">
              <button v-if="progress.percent < 78" class="mi-btn ghost left" @click="cancelInstall">取消</button>
              <span v-else class="mi-note left">正在完成，请稍候…</span>
              <span class="mi-note">安装期间窗口不会关闭</span>
            </template>

            <template v-else-if="page === 'done'">
              <button class="mi-btn ghost left" @click="close">关闭</button>
              <template v-if="result && result.ok">
                <button class="mi-btn primary" @click="openInstalled">打开 miMoon 月伴</button>
              </template>
              <template v-else-if="result && result.code === 'app-running'">
                <button class="mi-btn ghost" @click="backToStep">返回</button>
                <button class="mi-btn primary" @click="killAndRetry">关闭 miMoon 月伴 并继续</button>
              </template>
              <template v-else>
                <button class="mi-btn ghost" @click="backToStep">
                  {{ result && result.code === 'statement' ? '返回声明页' : '重试' }}
                </button>
                <button class="mi-btn primary" @click="close">关闭</button>
              </template>
            </template>

            <template v-else-if="page === 'maintain'">
              <button class="mi-btn ghost left" @click="close">关闭</button>
              <button class="mi-btn ghost" @click="repair">修复安装</button>
              <button class="mi-btn primary" @click="openInstalled">打开 miMoon 月伴</button>
            </template>
          </footer>
        </div>
      </div>
    `,
    setup() {
      const state = reactive({
        loaded: false,
        preview: false,
        version: '',
        statement: '',
        defaultDir: '',
        installDir: '',
        freeText: '',
        mode: 'first-run',
        marker: null,
        legacy: { found: false, version: '', installDir: '' },
      });
      const page = ref('welcome');
      const visible = ref(false);
      const accepted = ref(false);
      const dirInput = ref('');
      const dirError = ref('');
      const dirHintText = ref('');
      const dirUnknown = ref(false);
      const dirWarnings = ref([]);
      const spaceText = ref('');
      const drives = ref([]);
      const drivesLoaded = ref(false);
      const busy = ref(false);
      const options = reactive({ desktop: true, startMenu: true });
      const progress = reactive({ percent: 0, step: 'prepare', detail: '' });
      const result = ref(null);
      const steps = STEPS;

      const dirHint = computed(() => {
        if (!state.loaded) return '';
        return dirInput.value && dirInput.value !== state.defaultDir ? '自定义位置' : '默认位置';
      });

      // 当前输入所在的盘符，用于高亮“可用磁盘”里的对应项。
      const activeDrive = computed(() => {
        const match = /^([a-zA-Z]:)/.exec(String(dirInput.value || '').trim());
        return match ? `${match[1].toUpperCase()}\\` : '';
      });

      const stepDone = (step) => {
        const current = STEPS.indexOf(progress.step);
        const index = STEPS.indexOf(step);
        if (current < 0) return false;
        return index < current || (step === 'done' && progress.percent >= 100);
      };

      // 读取安装状态；已安装时直接进入维护页。
      async function load() {
        if (!api) return;
        const value = await api.getSetupState();
        if (!value) {
          dirError.value = '无法读取安装状态';
          return;
        }
        Object.assign(state, value);
        state.loaded = true;
        dirInput.value = value.installDir || value.defaultDir || '';
        if (value.mode === 'maintain') {
          page.value = 'maintain';
        }
        requestAnimationFrame(() => {
          visible.value = true;
        });
      }

      async function chooseDir() {
        const chosen = await api.chooseSetupDir();
        if (chosen) {
          dirInput.value = chosen;
          await checkDir();
        }
      }

      // 读取本机磁盘列表；只拉一次，失败时保持空列表（仍可手动输入路径）。
      async function loadDrives() {
        if (!api || drivesLoaded.value) return;
        drivesLoaded.value = true;
        try {
          const list = await api.listSetupDrives();
          drives.value = Array.isArray(list) ? list : [];
        } catch {
          drives.value = [];
        }
      }

      // 切换盘符时保留已经写好的子目录，减少重复输入。
      function chooseDrive(root) {
        const current = String(dirInput.value || '').trim();
        const hasDrive = /^[a-zA-Z]:[\\/]?/.test(current);
        const rest = hasDrive ? current.replace(/^[a-zA-Z]:[\\/]*/, '') : '';
        dirInput.value = rest ? `${root}${rest}` : `${root}miMoon`;
        checkDir();
      }

      async function checkDir() {
        dirError.value = '';
        dirHintText.value = '';
        dirWarnings.value = [];
        dirUnknown.value = false;
        if (!dirInput.value) {
          spaceText.value = '';
          return false;
        }
        const value = await api.validateSetupDir(dirInput.value);
        if (!value) return false;
        // 盘符不存在或没有权限时不再显示上一个目录的空间，避免误导。
        if (Number.isFinite(value.free) && value.free > 0) spaceText.value = value.freeText;
        else if (!value.ok) spaceText.value = '—';
        if (!value.ok) {
          dirError.value = value.message || '目录不可用';
          dirHintText.value = value.hint || '';
          return false;
        }
        dirWarnings.value = Array.isArray(value.warnings) ? value.warnings : [];
        dirUnknown.value = Boolean(value.unknown);
        return true;
      }

      async function goLocation() {
        if (!accepted.value) return;
        page.value = 'location';
        loadDrives();
        await checkDir();
      }

      async function startInstall() {
        if (busy.value) return;
        // 没有同意声明时先回第 1 步，否则后端会直接拒绝，用户也找不到可修复的入口。
        if (!accepted.value && !state.preview) {
          page.value = 'welcome';
          return;
        }
        if (state.preview) {
          result.value = { ok: false, code: 'preview', message: '预览模式不会执行安装。' };
          page.value = 'done';
          return;
        }
        const valid = await checkDir();
        if (!valid) return;
        busy.value = true;
        progress.percent = 0;
        progress.step = 'prepare';
        progress.detail = '检查安装目录';
        page.value = 'installing';
        try {
          const value = await api.installMiMoon({
            dir: dirInput.value,
            desktopShortcut: options.desktop,
            startMenuShortcut: options.startMenu,
            accepted: accepted.value,
          });
          result.value = value;
          page.value = 'done';
        } catch (error) {
          result.value = { ok: false, code: 'failed', message: String(error) };
          page.value = 'done';
        } finally {
          busy.value = false;
        }
      }

      async function cancelInstall() {
        await api.cancelSetupInstall();
        progress.detail = '正在取消并清理…';
      }

      async function killAndRetry() {
        const processes = (result.value && result.value.processes) || [];
        await api.killRunningMiMoon(processes.map((item) => item.pid));
        result.value = null;
        await startInstall();
      }

      async function openInstalled() {
        await api.openInstalledMiMoon();
      }

      function close() {
        api.closeSetupWindow();
      }

      // 修复/更新安装同样从声明页开始：主进程会校验 accepted，跳过第 1 步会直接报错。
      function repair() {
        dirInput.value = (state.marker && state.marker.installDir) || state.installDir;
        if (accepted.value) {
          page.value = 'location';
          loadDrives();
          checkDir();
          return;
        }
        page.value = 'welcome';
      }

      // 失败后回到还能继续的步骤：没同意声明就回第 1 步，否则回第 2 步。
      function backToStep() {
        if (!accepted.value) {
          page.value = 'welcome';
          return;
        }
        page.value = 'location';
        loadDrives();
        checkDir();
      }

      function onKey(event) {
        if (event.key !== 'Escape') return;
        if (page.value === 'installing') return;
        close();
      }

      onMounted(() => {
        load();
        if (api) {
          api.onSetupProgress((value) => {
            if (!value) return;
            progress.percent = Math.max(0, Math.min(100, Number(value.percent) || 0));
            progress.step = value.step || progress.step;
            progress.detail = value.detail || '';
          });
        }
        window.addEventListener('keydown', onKey);
      });

      onBeforeUnmount(() => {
        window.removeEventListener('keydown', onKey);
      });

      return {
        state,
        page,
        visible,
        accepted,
        dirInput,
        dirError,
        dirHintText,
        dirUnknown,
        dirWarnings,
        spaceText,
        drives,
        activeDrive,
        dirHint,
        busy,
        options,
        progress,
        result,
        steps,
        STEP_LABELS,
        stepDone,
        chooseDir,
        chooseDrive,
        loadDrives,
        checkDir,
        goLocation,
        startInstall,
        cancelInstall,
        killAndRetry,
        openInstalled,
        repair,
        backToStep,
        close,
      };
    },
  };

  window.MiSetupView = SetupView;
})();
