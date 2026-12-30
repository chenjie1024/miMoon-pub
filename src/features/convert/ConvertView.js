// 格式转换窗口：批量选择/拖入文件，逐项挑选目标格式，交给主进程在本机完成转换。
// 渲染层只负责界面、交互与图片编解码；文件读写、Office/PDF 转换与落盘全部在主进程完成。

(function () {
  const { ref, reactive, computed, onMounted, onBeforeUnmount } = Vue;

  const IMAGE_EXTS = new Set([
    'png',
    'jpg',
    'jpeg',
    'webp',
    'gif',
    'bmp',
    'svg',
    'avif',
    'ico',
    'tif',
    'tiff',
    'heic',
  ]);
  const LOSSY_TARGETS = new Set(['jpg', 'jpeg', 'webp']);

  const STATUS_TEXT = {
    pending: '待转换',
    running: '转换中',
    done: '已完成',
    failed: '失败',
    cancelled: '已取消',
    unsupported: '不支持',
  };

  // 主进程的 job 状态字段目前没有强制枚举，这里做一层宽松映射，避免界面停在“转换中”。
  const JOB_STATUS = {
    pending: 'pending',
    queued: 'pending',
    waiting: 'pending',
    ready: 'pending',
    running: 'running',
    processing: 'running',
    converting: 'running',
    done: 'done',
    completed: 'done',
    success: 'done',
    ok: 'done',
    failed: 'failed',
    error: 'failed',
    cancelled: 'cancelled',
    canceled: 'cancelled',
    skipped: 'cancelled',
  };

  const KIND_GROUPS = [
    ['img', ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'avif', 'ico', 'tif', 'tiff', 'heic']],
    ['pdf', ['pdf']],
    ['sheet', ['xls', 'xlsx', 'csv', 'tsv', 'ods', 'numbers']],
    ['slide', ['ppt', 'pptx', 'odp', 'key']],
    ['doc', ['doc', 'docx', 'rtf', 'odt', 'pages']],
    ['text', ['txt', 'md', 'markdown', 'html', 'htm', 'json', 'xml', 'yaml', 'yml', 'log', 'ini']],
    ['audio', ['mp3', 'wav', 'flac', 'aac', 'ogg', 'm4a']],
    ['video', ['mp4', 'mov', 'mkv', 'avi', 'webm']],
    ['archive', ['zip', '7z', 'rar', 'tar', 'gz']],
  ];

  // 扩展名规范化：去掉前导点、统一小写。
  function normalizeExt(value) {
    return String(value || '')
      .trim()
      .replace(/^\./, '')
      .toLowerCase();
  }

  // 从文件名或路径里取扩展名。
  function extOf(value) {
    const text = String(value || '');
    const index = text.lastIndexOf('.');
    return index > 0 ? normalizeExt(text.slice(index + 1)) : '';
  }

  // 取 Windows / POSIX 路径里的文件名。
  function baseName(filePath) {
    const text = String(filePath || '');
    const index = Math.max(text.lastIndexOf('\\'), text.lastIndexOf('/'));
    return index >= 0 ? text.slice(index + 1) : text;
  }

  // 取文件所在目录，去掉末尾的分隔符。
  function dirName(filePath) {
    const text = String(filePath || '');
    const name = baseName(text);
    if (!name) return '';
    return text
      .slice(0, text.length - name.length)
      .replace(/[\\/]+$/, '');
  }

  // 路径去重键：分隔符统一成反斜杠并忽略大小写（Windows 路径大小写不敏感）。
  function pathKey(value) {
    return String(value || '')
      .replace(/\//g, '\\')
      .toLowerCase();
  }

  // 数值夹取，非数字时回退默认值。
  function clampNumber(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, number));
  }

  // 文件大小展示：保留一位小数，0 或未知显示破折号。
  function formatSize(bytes) {
    const number = Number(bytes);
    if (!Number.isFinite(number) || number <= 0) return '—';
    if (number < 1024) return number + ' B';
    const units = ['KB', 'MB', 'GB', 'TB'];
    let value = number;
    let unit = -1;
    do {
      value /= 1024;
      unit += 1;
    } while (value >= 1024 && unit < units.length - 1);
    return (value >= 100 ? value.toFixed(0) : value.toFixed(1)) + ' ' + units[unit];
  }

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  // 历史时间：当天只显示时分，跨天补上月日。
  function formatTime(value) {
    if (value === undefined || value === null || value === '') return '';
    const date = new Date(typeof value === 'number' ? value : String(value));
    if (Number.isNaN(date.getTime())) return '';
    const now = new Date();
    const hh = pad2(date.getHours()) + ':' + pad2(date.getMinutes());
    const sameDay =
      date.getFullYear() === now.getFullYear() &&
      date.getMonth() === now.getMonth() &&
      date.getDate() === now.getDate();
    if (sameDay) return hh;
    return date.getMonth() + 1 + '-' + pad2(date.getDate()) + ' ' + hh;
  }

  // IPC 错误可能是字符串、Error 或 { code, message }，统一取可读文案。
  function messageOf(error, fallback) {
    if (!error) return fallback || '未知错误';
    if (typeof error === 'string') return error || (fallback || '未知错误');
    if (typeof error.message === 'string' && error.message) return error.message;
    if (typeof error.error === 'string' && error.error) return error.error;
    return fallback || '未知错误';
  }

  // job 条目状态归一化。
  function normalizeJobStatus(status, phase) {
    const value = String(status || '').toLowerCase();
    if (JOB_STATUS[value]) return JOB_STATUS[value];
    if (phase === 'done') return 'done';
    if (phase === 'cancelled') return 'cancelled';
    if (phase === 'failed') return 'failed';
    return 'running';
  }

  // 目录直接出现在拖入的文件列表里时，用扩展名/大小做个粗判断。
  function looksLikeFolder(file) {
    if (!file) return false;
    return !file.size && !file.type && !extOf(file.name);
  }

  const ConvertView = {
    template: `
      <div
        class="cv"
        :class="{ 'is-running': isRunning, 'is-dragging': dragging, 'is-home': step === 'home' }"
        @dragenter.prevent="onDragEnter"
        @dragover.prevent="onDragOver"
        @dragleave="onDragLeave"
        @drop.prevent="onDrop"
      >
        <header class="cv-titlebar">
          <div class="cv-title-left">
            <button
              v-if="step === 'convert'"
              type="button"
              class="cv-back-btn"
              :disabled="isRunning"
              :title="isRunning ? '转换进行中，完成或取消后可返回' : '返回格式转换'"
              aria-label="返回格式转换"
              @click="goHome"
            >
              <span class="cv-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M15 5l-7 7 7 7" />
                </svg>
              </span>
              <span>返回</span>
            </button>
            <div class="cv-brand">
            <span class="cv-brand-mark" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
                <path d="M20 14.2A8.2 8.2 0 0 1 9.8 4a8.2 8.2 0 1 0 10.2 10.2Z" />
              </svg>
            </span>
            <span class="cv-brand-name">miMoon 月伴</span>
            <span class="cv-brand-divider" aria-hidden="true"></span>
            <span class="cv-brand-page">{{ step === 'home' ? '格式转换' : '选择转换' }}</span>
            </div>
          </div>

          <div class="cv-title-tools">
            <span class="cv-privacy" title="所有转换都在本机完成，不会上传文件">
              <span class="cv-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <rect x="4.5" y="10.5" width="15" height="10" rx="2.4" />
                  <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
                </svg>
              </span>
              <span class="cv-privacy-text">全部在本机完成，不上传文件</span>
            </span>

            <div class="cv-window-actions">
              <button
                type="button"
                class="cv-win-btn"
                aria-label="最小化窗口"
                title="最小化"
                @click="minimizeWindow"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
                  <path d="M5 12h14" />
                </svg>
              </button>
              <button
                type="button"
                class="cv-win-btn is-close"
                :aria-label="closeArmed ? '确认关闭窗口，正在转换的任务会被取消' : '关闭窗口'"
                :title="isRunning ? '关闭会取消任务' : '关闭'"
                @click="closeWindow"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6 6 18" />
                </svg>
              </button>
            </div>
          </div>
        </header>

        <main class="cv-body">
          <div v-if="notice" class="cv-notice" :class="'tone-' + notice.tone" role="status">
            <span class="cv-notice-dot" aria-hidden="true"></span>
            <span class="cv-notice-text">{{ notice.text }}</span>
            <button type="button" class="cv-notice-close" aria-label="关闭提示" @click="dismissNotice">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
                <path d="M7 7l10 10M17 7 7 17" />
              </svg>
            </button>
          </div>

          <template v-if="step === 'home'">
            <section class="cv-empty" :class="{ 'has-files': hasItems }" aria-label="格式转换首页">
              <div class="cv-drop" :class="{ 'is-active': dragging }">
                <span class="cv-drop-glow" aria-hidden="true"></span>
                <span class="cv-drop-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="currentColor">
                    <path fill-rule="evenodd" d="M4.755 10.059a7.5 7.5 0 0 1 12.548-3.364l1.903 1.903V4.5h1.5v6.75h-6.75v-1.5h3.814l-1.903-1.903a6 6 0 1 0-.774 8.187.75.75 0 1 1 .971 1.142 7.5 7.5 0 0 1-10.309-10.117Z" clip-rule="evenodd" />
                  </svg>
                </span>
                <h1 class="cv-drop-title">{{ hasItems ? '继续添加文件' : '拖入文件，开始格式转换' }}</h1>
                <p class="cv-drop-sub">{{ hasItems ? '可以继续把文件拖到这里；添加完成后点「转换文件」。' : '文档、表格、演示、图片或纯文本都可以，支持多次拖入。' }}</p>
                <div class="cv-drop-actions">
                  <button
                    type="button"
                    class="cv-btn cv-btn-lg"
                    :class="hasItems ? 'ghost' : 'primary'"
                    :aria-label="hasItems ? '继续添加文件' : '选择要转换的文件'"
                    @click="pickFiles"
                  >
                    {{ hasItems ? '继续添加' : '选择文件' }}
                  </button>
                </div>
                <p class="cv-drop-tip">全部在本机完成，不上传文件</p>
              </div>

              <section v-if="hasItems" class="cv-home-files" aria-label="已添加文件">
                <div class="cv-home-files-head">
                  <span class="cv-home-count">{{ items.length }} 个文件 · {{ formatSize(totalSize) }}</span>
                  <span v-if="unsupportedCount" class="cv-home-warn">{{ unsupportedCount }} 个不支持</span>
                  <span class="cv-tool-spacer"></span>
                  <button type="button" class="cv-btn ghost mini" @click="clearItems">清空</button>
                </div>
                <ul class="cv-home-list">
                  <li
                    v-for="item in items"
                    :key="item.key"
                    class="cv-home-row"
                    :class="{ 'is-error': item.error }"
                  >
                    <span class="cv-badge" :class="'kind-' + rowKind(item)">{{ extLabel(item) }}</span>
                    <span class="cv-home-name" :title="rowTitle(item)">{{ item.name }}</span>
                    <span class="cv-home-meta">{{ formatSize(item.size) }}</span>
                    <span
                      v-if="item.error"
                      class="cv-home-error"
                      :title="item.error.message"
                    >{{ item.error.message }}</span>
                    <span v-else class="cv-home-ready">可转换</span>
                    <button
                      type="button"
                      class="cv-icon-btn"
                      :disabled="isRunning"
                      :aria-label="'移除 ' + item.name"
                      title="移除"
                      @click="removeItem(item)"
                    >
                      <span class="cv-icon" aria-hidden="true">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
                          <path d="M7 7l10 10M17 7 7 17" />
                        </svg>
                      </span>
                    </button>
                  </li>
                </ul>
                <div class="cv-home-actions">
                  <span class="cv-home-tip">还能继续拖入文件；下一步再选目标格式。</span>
                  <button
                    type="button"
                    class="cv-btn primary"
                    :disabled="!canConvert"
                    @click="goToConvertStep"
                  >
                    转换文件
                    <span aria-hidden="true">→</span>
                  </button>
                </div>
                <p v-if="!canConvert" class="cv-home-hint">列表里还没有可转换的文件，请先更换或移除。</p>
              </section>

              <div v-if="!hasItems" class="cv-empty-cards">
                <section class="cv-card cv-supported" aria-labelledby="cv-supported-title">
                  <header class="cv-card-head">
                    <h2 id="cv-supported-title">支持的类型</h2>
                    <span v-if="targetSummary" class="cv-card-note" :title="targetSummary">可输出 {{ targetSummary }}</span>
                  </header>
                  <div v-if="sourceChips.length" class="cv-chips">
                    <span
                      v-for="source in sourceChips"
                      :key="source.key"
                      class="cv-type-chip"
                      :title="source.title"
                    >
                      <b>{{ source.ext }}</b>
                      <span>{{ source.label }}</span>
                    </span>
                  </div>
                  <p v-else class="cv-card-empty">
                    {{ stateLoading ? '正在读取支持类型…' : '打开文件后显示可用目标格式' }}
                  </p>
                </section>

                <section class="cv-card cv-recent" aria-labelledby="cv-recent-title">
                  <header class="cv-card-head">
                    <h2 id="cv-recent-title">最近转换</h2>
                    <span v-if="history.length" class="cv-card-note">{{ history.length }} 条</span>
                  </header>
                  <ul v-if="recent.length" class="cv-recent-list">
                    <li v-for="(entry, index) in recent" :key="index" class="cv-recent-row">
                      <button
                        type="button"
                        class="cv-recent-open"
                        :title="'打开 ' + recentName(entry)"
                        @click="openHistory(entry)"
                      >
                        <span class="cv-recent-name">{{ recentName(entry) }}</span>
                        <span class="cv-recent-target">{{ recentTarget(entry) }}</span>
                        <span class="cv-recent-time">{{ recentTime(entry) }}</span>
                      </button>
                      <button
                        type="button"
                        class="cv-icon-btn"
                        :aria-label="'在文件夹中定位 ' + recentName(entry)"
                        title="在文件夹中定位"
                        @click="revealHistory(entry)"
                      >
                        <span class="cv-icon" aria-hidden="true">
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
                            <path d="M3 7.2A2.2 2.2 0 0 1 5.2 5h3.2c.6 0 1.2.3 1.6.8l1 1.4h6.8A2.2 2.2 0 0 1 20 9.4v8.4A2.2 2.2 0 0 1 17.8 20H5.2A2.2 2.2 0 0 1 3 17.8V7.2Z" />
                          </svg>
                        </span>
                      </button>
                    </li>
                  </ul>
                  <p v-else class="cv-card-empty">本次会话还没有转换记录</p>
                </section>
              </div>
            </section>
          </template>

          <template v-else>
            <section class="cv-files" aria-label="待转换文件">
              <div v-if="mergeResult && mergeResult.path" class="cv-merge-banner" role="status">
                <span class="cv-merge-check" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M5 12.5l4.2 4.2L19 7" />
                  </svg>
                </span>
                <div class="cv-merge-text">
                  <b>已合并为 {{ baseName(mergeResult.path) }}</b>
                  <span>{{ mergeResult.count || totalCount }} 张图片 · 按列表顺序合并</span>
                </div>
                <button type="button" class="cv-btn ghost mini" @click="openOutput(mergeResult.path)">打开</button>
                <button type="button" class="cv-btn ghost mini" @click="revealPath(mergeResult.path)">定位</button>
              </div>

              <section class="cv-toolbar" aria-label="转换设置">
                <div class="cv-tool-row">
                  <label class="cv-control cv-control-unify">
                    <span class="cv-control-label" id="cv-unify-label">统一格式</span>
                    <span class="cv-select">
                      <select
                        :value="uniformTarget"
                        :disabled="isRunning || !commonTargets.length"
                        aria-labelledby="cv-unify-label"
                        @change="applyUniformTarget($event.target.value)"
                      >
                        <option value="">{{ commonTargets.length ? '保持各自格式' : '所选文件没有共同目标格式' }}</option>
                        <option v-for="target in commonTargets" :key="target.ext" :value="target.ext">{{ target.label }}</option>
                      </select>
                    </span>
                  </label>

                  <div class="cv-control">
                    <span class="cv-control-label" id="cv-output-label">输出位置</span>
                    <div class="cv-segment" role="group" aria-labelledby="cv-output-label">
                      <button
                        type="button"
                        :class="{ active: settings.convertOutputMode === 'source' }"
                        :aria-pressed="settings.convertOutputMode === 'source'"
                        :disabled="isRunning"
                        @click="setOutputMode('source')"
                      >
                        源文件旁
                      </button>
                      <button
                        type="button"
                        :class="{ active: settings.convertOutputMode === 'folder' }"
                        :aria-pressed="settings.convertOutputMode === 'folder'"
                        :disabled="isRunning"
                        @click="setOutputMode('folder')"
                      >
                        指定文件夹
                      </button>
                    </div>
                  </div>

                  <div v-if="folderMode" class="cv-folder">
                    <span class="cv-folder-path" :title="settings.convertOutputDir || '未选择输出文件夹'">
                      {{ settings.convertOutputDir || '未选择输出文件夹' }}
                    </span>
                    <button type="button" class="cv-btn ghost mini" :disabled="isRunning" aria-label="选择输出文件夹" @click="chooseFolder">
                      选择
                    </button>
                  </div>
                </div>

                <div v-if="hasImageTarget" class="cv-tool-row cv-tool-row-image">
                  <div v-if="hasLossyTarget" class="cv-control">
                    <span class="cv-control-label">图片质量</span>
                    <input
                      v-model.number="settings.convertQuality"
                      class="cv-range"
                      type="range"
                      min="60"
                      max="100"
                      step="1"
                      :disabled="isRunning"
                      aria-label="图片质量百分比"
                      @change="saveSettings"
                    />
                    <output class="cv-range-value">{{ settings.convertQuality }}%</output>
                  </div>
                  <div class="cv-control">
                    <span class="cv-control-label">最长边</span>
                    <span class="cv-number">
                      <input
                        v-model.number="settings.convertMaxEdge"
                        type="number"
                        min="0"
                        step="100"
                        :disabled="isRunning"
                        aria-label="最长边像素，0 表示保持原尺寸"
                        @change="normalizeMaxEdge"
                      />
                      <span>px</span>
                    </span>
                    <span class="cv-control-hint">0 = 原尺寸</span>
                  </div>
                  <span class="cv-tool-spacer"></span>
                </div>

                <div class="cv-tool-row cv-tool-row-actions">
                  <button type="button" class="cv-btn ghost" :disabled="isRunning" @click="pickFiles">选择文件</button>
                  <button type="button" class="cv-btn ghost" :disabled="isRunning" @click="clearItems">清空</button>
                  <button
                    type="button"
                    class="cv-btn ghost"
                    :disabled="!mergeReady"
                    :title="mergeTitle"
                    @click="startMerge"
                  >
                    合并为 PDF
                  </button>
                  <span v-if="mergeCount >= 2" class="cv-merge-hint">按列表顺序合并 {{ mergeCount }} 张图片</span>
                  <span class="cv-tool-spacer"></span>
                  <button
                    v-if="isRunning"
                    type="button"
                    class="cv-btn ghost"
                    :disabled="cancelling"
                    @click="cancelJob"
                  >
                    {{ cancelling ? '正在取消…' : '取消' }}
                  </button>
                  <button
                    type="button"
                    class="cv-btn primary"
                    :disabled="isRunning || starting"
                    @click="startConversion"
                  >
                    {{ starting ? '正在开始…' : '开始转换' }}
                  </button>
                </div>
              </section>

              <div class="cv-list-bar">
                <span><b>{{ items.length }}</b> 个文件</span>
                <span class="cv-list-dot" aria-hidden="true">·</span>
                <span>{{ formatSize(totalSize) }}</span>
                <span v-if="unsupportedCount" class="cv-list-warn">· {{ unsupportedCount }} 个不支持</span>
                <span class="cv-tool-spacer"></span>
                <span class="cv-list-hint">拖入更多文件可继续添加</span>
              </div>

              <div class="cv-list" role="list" aria-live="polite" :aria-busy="isRunning ? 'true' : 'false'">
                <article
                  v-for="item in items"
                  :key="item.key"
                  class="cv-row"
                  :class="'st-' + item.status"
                  role="listitem"
                >
                  <div class="cv-row-main">
                    <span class="cv-badge" :class="'kind-' + rowKind(item)" :title="item.ext ? item.ext.toUpperCase() : '未知格式'">
                      {{ extLabel(item) }}
                    </span>

                    <div class="cv-file">
                      <span class="cv-file-name" :title="item.path">{{ item.name }}</span>
                      <span class="cv-file-dir" :title="item.dir">{{ item.dir || '当前目录' }}</span>
                    </div>

                    <span class="cv-size">{{ formatSize(item.size) }}</span>

                    <div class="cv-target">
                      <span class="cv-from" :title="'源格式 ' + (item.ext || '未知')">{{ (item.ext || '?').toUpperCase() }}</span>
                      <span class="cv-target-arrow" aria-hidden="true">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                          <path d="M4 12h15M14 6l6 6-6 6" />
                        </svg>
                      </span>
                      <span v-if="item.targets.length" class="cv-select cv-select-target">
                        <select
                          :value="item.target"
                          :disabled="isRunning || item.status === 'unsupported'"
                          :aria-label="'目标格式：' + item.name"
                          @change="changeTarget(item, $event.target.value)"
                        >
                          <option v-for="target in item.targets" :key="target.ext" :value="target.ext" :title="target.note">
                            {{ target.label }}
                          </option>
                        </select>
                      </span>
                      <span v-else class="cv-target-fixed">—</span>
                    </div>

                    <span class="cv-state" :class="'state-' + item.status" :title="rowTitle(item)">
                      <i class="cv-dot" aria-hidden="true"></i>{{ rowStatusText(item) }}
                    </span>

                    <div class="cv-row-actions">
                      <button
                        v-if="item.status === 'failed'"
                        type="button"
                        class="cv-icon-btn"
                        :disabled="isRunning"
                        :aria-label="'重试 ' + item.name"
                        title="重试"
                        @click="retryItem(item)"
                      >
                        <span class="cv-icon" aria-hidden="true">
                          <svg viewBox="0 0 24 24" fill="currentColor">
                            <path fill-rule="evenodd" d="M4.755 10.059a7.5 7.5 0 0 1 12.548-3.364l1.903 1.903V4.5h1.5v6.75h-6.75v-1.5h3.814l-1.903-1.903a6 6 0 1 0-.774 8.187.75.75 0 1 1 .971 1.142 7.5 7.5 0 0 1-10.309-10.117Z" clip-rule="evenodd" />
                          </svg>
                        </span>
                      </button>
                      <button
                        v-if="item.outputPath"
                        type="button"
                        class="cv-icon-btn"
                        :aria-label="'打开输出文件 ' + item.name"
                        title="打开输出文件"
                        @click="openOutput(item.outputPath)"
                      >
                        <span class="cv-icon" aria-hidden="true">
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                            <path d="M14 4h6v6M20 4l-8 8" />
                            <path d="M18 13.5V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4.5" />
                          </svg>
                        </span>
                      </button>
                      <button
                        v-if="item.outputPath"
                        type="button"
                        class="cv-icon-btn"
                        :aria-label="'在文件夹中定位 ' + item.name"
                        title="在文件夹中定位"
                        @click="revealPath(item.outputPath)"
                      >
                        <span class="cv-icon" aria-hidden="true">
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
                            <path d="M3 7.2A2.2 2.2 0 0 1 5.2 5h3.2c.6 0 1.2.3 1.6.8l1 1.4h6.8A2.2 2.2 0 0 1 20 9.4v8.4A2.2 2.2 0 0 1 17.8 20H5.2A2.2 2.2 0 0 1 3 17.8V7.2Z" />
                          </svg>
                        </span>
                      </button>
                      <button
                        v-if="!isRunning"
                        type="button"
                        class="cv-icon-btn is-danger"
                        :aria-label="'从列表移除 ' + item.name"
                        title="移除"
                        @click="removeItem(item)"
                      >
                        <span class="cv-icon" aria-hidden="true">
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
                            <path d="M4.5 7h15M9.5 7V4.8h5V7M6.8 7l.9 12.2h8.6L17.2 7" />
                            <path d="M10.2 10.5v5.6M13.8 10.5v5.6" />
                          </svg>
                        </span>
                      </button>
                    </div>
                  </div>

                  <div v-if="item.sheets.length > 1 || (item.error && item.error.message)" class="cv-row-sub">
                    <label v-if="item.sheets.length > 1" class="cv-sheet">
                      <span>工作表</span>
                      <span class="cv-select cv-select-sm">
                        <select
                          :value="item.sheetIndex"
                          :disabled="isRunning"
                          :aria-label="'工作表：' + item.name"
                          @change="changeSheet(item, $event.target.value)"
                        >
                          <option v-for="sheet in item.sheets" :key="sheet.index" :value="sheet.index">{{ sheetLabel(sheet) }}</option>
                        </select>
                      </span>
                    </label>
                    <p v-if="item.error && item.error.message" class="cv-row-error">{{ item.error.message }}</p>
                  </div>
                </article>
              </div>
            </section>
          </template>
        </main>

        <footer class="cv-footer" aria-label="转换状态">
          <div
            v-if="hasItems"
            class="cv-progress"
            role="progressbar"
            aria-label="总进度"
            :aria-valuemin="0"
            :aria-valuemax="100"
            :aria-valuenow="progressPercent"
          >
            <i :class="'phase-' + phaseKey" :style="{ width: progressPercent + '%' }"></i>
          </div>
          <div class="cv-statusbar">
            <span class="cv-phase-dot" :class="'phase-' + phaseKey" aria-hidden="true"></span>
            <span class="cv-status-text" aria-live="polite">{{ statusLine }}</span>
            <span class="cv-tool-spacer"></span>
            <span v-if="job" class="cv-status-count">已完成 {{ completedCount }}/{{ totalCount }}</span>
            <span v-if="isRunning" class="cv-status-warn">关闭会取消任务</span>
          </div>
        </footer>

        <div v-if="dragging" class="cv-drop-overlay" aria-hidden="true">
          <div class="cv-drop-overlay-card">
            <span class="cv-drop-overlay-icon">
              <svg viewBox="0 0 24 24" fill="currentColor">
                <path fill-rule="evenodd" d="M4.755 10.059a7.5 7.5 0 0 1 12.548-3.364l1.903 1.903V4.5h1.5v6.75h-6.75v-1.5h3.814l-1.903-1.903a6 6 0 1 0-.774 8.187.75.75 0 1 1 .971 1.142 7.5 7.5 0 0 1-10.309-10.117Z" clip-rule="evenodd" />
              </svg>
            </span>
            <b>{{ isRunning ? '转换进行中，暂不能添加文件' : '松开即可添加文件' }}</b>
            <span>{{ isRunning ? '如需更换文件，请先取消当前任务' : '文件只在本机处理，不会上传' }}</span>
          </div>
        </div>
      </div>
    `,

    setup() {
      const api = window.mimoon || {};

      const settings = reactive({
        convertOutputMode: 'source',
        convertOutputDir: '',
        convertQuality: 90,
        convertMaxEdge: 0,
        convertAutoOpen: false,
      });
      const catalog = reactive({ sources: [], limits: {} });
      const history = ref([]);
      const items = ref([]);
      const job = ref(null);
      const mergeResult = ref(null);
      const starting = ref(false);
      const cancelling = ref(false);
      const stateLoading = ref(true);
      const dragging = ref(false);
      const notice = ref(null);
      const closeArmed = ref(false);
      // 两步流程：home 只收集文件；convert 才进入目标格式选择与执行。
      const step = ref('home');

      let dragDepth = 0;
      let noticeTimer = 0;
      let closeTimer = 0;
      let saveTimer = 0;
      let jobKeys = [];
      let disposed = false;
      // 终态快照只处理一次，避免重复提示或重复写入历史。
      const finishedJobs = new Set();

      const isRunning = computed(() => {
        return starting.value || Boolean(job.value && job.value.phase === 'running');
      });
      const folderMode = computed(() => settings.convertOutputMode === 'folder');
      const hasItems = computed(() => items.value.length > 0);
      const convertibleItems = computed(() => {
        return items.value.filter((item) => item.status !== 'unsupported' && item.targets.length > 0);
      });
      const canConvert = computed(() => convertibleItems.value.length > 0);
      const unsupportedCount = computed(() => {
        return items.value.filter((item) => item.status === 'unsupported').length;
      });
      const totalSize = computed(() => {
        return items.value.reduce((sum, item) => sum + (Number(item.size) || 0), 0);
      });
      const hasLossyTarget = computed(() => {
        return convertibleItems.value.some((item) => LOSSY_TARGETS.has(normalizeExt(item.target)));
      });
      const hasImageTarget = computed(() => {
        return convertibleItems.value.some((item) => IMAGE_EXTS.has(normalizeExt(item.target)));
      });
      const imageItems = computed(() => {
        return items.value.filter((item) => {
          if (item.status === 'unsupported') return false;
          if (item.kind === 'image') return true;
          return IMAGE_EXTS.has(normalizeExt(item.ext));
        });
      });
      const mergeCount = computed(() => imageItems.value.length);
      const mergeReady = computed(() => !isRunning.value && imageItems.value.length >= 2);
      const mergeTitle = computed(() => {
        if (isRunning.value) return '转换进行中，暂不能合并';
        if (imageItems.value.length < 2) return '至少需要 2 张图片才能合并 PDF';
        return '按列表顺序合并 ' + imageItems.value.length + ' 张图片为 PDF';
      });

      // 统一格式下拉只保留所有可转换文件目标格式的交集。
      const commonTargets = computed(() => {
        const list = convertibleItems.value;
        if (!list.length) return [];
        let result = null;
        for (const item of list) {
          const targets = (item.targets || []).filter((target) => target && target.ext);
          if (!targets.length) return [];
          if (!result) {
            result = targets.slice();
            continue;
          }
          result = result.filter((target) => {
            return targets.some((other) => other.ext === target.ext);
          });
          if (!result.length) return [];
        }
        return result || [];
      });
      const uniformTarget = computed(() => {
        const list = convertibleItems.value;
        if (!list.length) return '';
        const first = normalizeExt(list[0].target);
        if (!first) return '';
        return list.every((item) => normalizeExt(item.target) === first) ? first : '';
      });
      const totalCount = computed(() => {
        if (job.value && Number.isFinite(Number(job.value.total))) {
          return Math.max(0, Number(job.value.total));
        }
        return convertibleItems.value.length;
      });
      const completedCount = computed(() => {
        if (!job.value) return 0;
        if (Number.isFinite(Number(job.value.completed))) {
          return clampNumber(job.value.completed, 0, totalCount.value, 0);
        }
        return items.value.filter((item) => item.status === 'done').length;
      });
      const progressPercent = computed(() => {
        if (job.value && job.value.phase === 'done') return 100;
        if (!totalCount.value) return 0;
        return clampNumber(
          Math.round((completedCount.value / totalCount.value) * 100),
          0,
          100,
          0
        );
      });
      const phaseKey = computed(() => {
        if (isRunning.value) return 'running';
        if (!job.value) return 'idle';
        if (job.value.phase === 'cancelled') return 'cancelled';
        if (job.value.phase === 'failed') return 'failed';
        if (job.value.error || (job.value.state && job.value.state.error)) return 'failed';
        if (job.value.phase === 'done') {
          return Number(job.value.failed) > 0 ? 'failed' : 'done';
        }
        return 'idle';
      });
      const statusLine = computed(() => {
        if (starting.value) return '正在准备转换…';
        if (isRunning.value) {
          if (job.value && job.value.mode === 'merge-pdf') {
            return '正在合并 ' + totalCount.value + ' 张图片…';
          }
          return '正在转换 ' + completedCount.value + '/' + totalCount.value + '…';
        }
        if (job.value && job.value.phase === 'done') {
          if (job.value.error || (job.value.state && job.value.state.error)) return '转换失败';
          if (job.value.mode === 'merge-pdf' && mergeResult.value && mergeResult.value.path) {
            const count = mergeResult.value.count || totalCount.value;
            return '已合并为 ' + baseName(mergeResult.value.path) + '（' + count + ' 张）';
          }
          const failed = Number(job.value.failed) || 0;
          if (failed > 0) {
            return '转换完成：成功 ' + Math.max(0, totalCount.value - failed) + ' 个，失败 ' + failed + ' 个';
          }
          return '转换完成：' + totalCount.value + ' 个文件';
        }
        if (job.value && job.value.phase === 'cancelled') return '任务已取消';
        if (job.value && job.value.phase === 'failed') return '转换失败';
        if (hasItems.value) {
          const text = '准备就绪：' + convertibleItems.value.length + ' 个文件可转换';
          return unsupportedCount.value ? text + '，' + unsupportedCount.value + ' 个不支持' : text;
        }
        return '等待添加文件';
      });
      const sourceChips = computed(() => {
        const sources = Array.isArray(catalog.sources) ? catalog.sources : [];
        return sources
          .filter((source) => source && (source.ext || source.label))
          .slice(0, 12)
          .map((source, index) => {
            const ext = normalizeExt(source.ext);
            const targets = Array.isArray(source.targets) ? source.targets : [];
            return {
              key: (ext || 'source') + '-' + index,
              ext: (ext || '文件').toUpperCase(),
              label: String(source.label || ext.toUpperCase()),
              title:
                String(source.note || '') ||
                targets
                  .map((target) => (target && target.label ? String(target.label) : ''))
                  .filter(Boolean)
                  .join('、'),
            };
          });
      });
      const targetSummary = computed(() => {
        const seen = new Set();
        const labels = [];
        const sources = Array.isArray(catalog.sources) ? catalog.sources : [];
        sources.forEach((source) => {
          const targets = source && Array.isArray(source.targets) ? source.targets : [];
          targets.forEach((target) => {
            if (!target || !target.ext) return;
            const ext = normalizeExt(target.ext);
            if (!ext || seen.has(ext)) return;
            seen.add(ext);
            labels.push(String(target.label || ext.toUpperCase()));
          });
        });
        return labels.slice(0, 12).join('、');
      });
      const recent = computed(() => history.value.slice(0, 6));

      // 行内提示：错误保留到用户处理，信息/成功提示自动淡出。
      function setNotice(tone, text) {
        notice.value = { tone: tone || 'info', text: String(text || '') };
        clearTimeout(noticeTimer);
        if (tone !== 'error') {
          noticeTimer = window.setTimeout(() => {
            notice.value = null;
          }, 6000);
        }
      }

      function dismissNotice() {
        notice.value = null;
        clearTimeout(noticeTimer);
      }

      // 合并主进程/设置页下发的设置字段，忽略类型不对的值。
      function applySettings(source) {
        if (!source || typeof source !== 'object') return;
        if (source.convertOutputMode === 'source' || source.convertOutputMode === 'folder') {
          settings.convertOutputMode = source.convertOutputMode;
        }
        if (typeof source.convertOutputDir === 'string') {
          settings.convertOutputDir = source.convertOutputDir;
        }
        if (Number.isFinite(Number(source.convertQuality))) {
          settings.convertQuality = clampNumber(source.convertQuality, 60, 100, 90);
        }
        if (Number.isFinite(Number(source.convertMaxEdge))) {
          settings.convertMaxEdge = Math.max(0, Math.round(Number(source.convertMaxEdge)));
        }
        if (typeof source.convertAutoOpen === 'boolean') {
          settings.convertAutoOpen = source.convertAutoOpen;
        }
        if (source.theme && window.MiTheme) window.MiTheme.apply(source.theme);
      }

      async function loadState() {
        if (typeof api.getConvertState !== 'function') {
          stateLoading.value = false;
          return;
        }
        try {
          const state = await api.getConvertState();
          if (state && typeof state === 'object') {
            applySettings(state.settings);
            if (state.catalog && typeof state.catalog === 'object') {
              catalog.sources = Array.isArray(state.catalog.sources) ? state.catalog.sources : [];
              // 主进程把 limits 放在顶层，兼容旧结构里的 catalog.limits。
              const limits = state.limits || state.catalog.limits;
              catalog.limits = limits && typeof limits === 'object' ? limits : {};
            }
            if (Array.isArray(state.history)) {
              history.value = state.history
                .filter((entry) => entry && typeof entry === 'object')
                .slice(0, 40);
            }
          }
        } catch (error) {
          setNotice('error', '读取转换设置失败：' + messageOf(error, '未知错误'));
        } finally {
          stateLoading.value = false;
        }
      }

      // 把 descriptor / 错误项转成界面行。
      function createItem(desc) {
        const filePath = String(desc.path || '');
        const ext = normalizeExt(desc.ext) || extOf(filePath);
        const targets = (Array.isArray(desc.targets) ? desc.targets : [])
          .filter((target) => target && target.ext)
          .map((target) => ({
            ext: normalizeExt(target.ext),
            label: String(target.label || normalizeExt(target.ext).toUpperCase()),
            note: target.note ? String(target.note) : '',
          }));
        const sheets = (Array.isArray(desc.sheets) ? desc.sheets : [])
          .filter((sheet) => sheet && Number.isFinite(Number(sheet.index)))
          .map((sheet) => ({
            index: Number(sheet.index),
            name: String(sheet.name || ''),
          }));
        const unsupported = Boolean(desc.error) || targets.length === 0;
        const defaultTarget = normalizeExt(desc.defaultTarget);
        const target = targets.some((entry) => entry.ext === defaultTarget)
          ? defaultTarget
          : targets.length
            ? targets[0].ext
            : '';
        return {
          key: desc.key ? String(desc.key) : 'cv-' + pathKey(filePath) + '-' + ext,
          path: filePath,
          name: String(desc.name || baseName(filePath) || '未命名文件'),
          dir: String(desc.dir || dirName(filePath)),
          size: Math.max(0, Number(desc.size) || 0),
          ext: ext,
          kind: String(desc.kind || ''),
          targets: targets,
          sheets: sheets,
          target: target,
          sheetIndex: sheets.length ? sheets[0].index : null,
          status: unsupported ? 'unsupported' : 'pending',
          error: unsupported
            ? { message: messageOf(desc.error, '暂不支持该文件类型') }
            : null,
          outputPath: '',
          bytes: 0,
          width: 0,
          height: 0,
        };
      }

      // 文件列表变化后，旧的进度与合并结果就不再对应，清掉避免误导。
      function invalidateRunState() {
        if (isRunning.value) return;
        job.value = null;
        mergeResult.value = null;
        cancelling.value = false;
      }

      // 追加 descriptor；返回统计结果供拖拽提示复用。
      function addDescriptors(descriptors, errors) {
        const known = new Set(items.value.map((item) => pathKey(item.path)));
        const maxFiles = Number(catalog.limits && catalog.limits.maxFiles);
        const limit = Number.isFinite(maxFiles) && maxFiles > 0 ? maxFiles : 0;
        let added = 0;
        let duplicates = 0;
        let rejected = 0;

        function append(desc) {
          if (!desc || !desc.path) {
            rejected += 1;
            return;
          }
          const key = pathKey(desc.path);
          if (!key) {
            rejected += 1;
            return;
          }
          if (known.has(key)) {
            duplicates += 1;
            return;
          }
          if (limit && items.value.length >= limit) {
            rejected += 1;
            return;
          }
          known.add(key);
          items.value.push(createItem(desc));
          added += 1;
        }

        (Array.isArray(descriptors) ? descriptors : []).forEach(append);
        (Array.isArray(errors) ? errors : []).forEach((entry) => {
          if (!entry || !entry.path) {
            rejected += 1;
            return;
          }
          append({
            path: entry.path,
            error: { code: entry.code, message: entry.message },
          });
        });

        if (added > 0) invalidateRunState();
        if (limit && rejected > 0) {
          setNotice('error', '一次最多添加 ' + limit + ' 个文件');
        } else if (errors && errors.length) {
          const first = errors[0];
          setNotice(
            'error',
            '有 ' + errors.length + ' 个文件无法读取：' + messageOf(first && first.message, '路径不可用')
          );
        } else if (duplicates > 0 && added === 0) {
          setNotice('info', '这些文件已经在列表里了');
        } else if (added === 0 && rejected > 0) {
          setNotice('error', '没有添加任何文件');
        } else if (added > 0 && duplicates > 0) {
          setNotice('info', '已添加 ' + added + ' 个文件，跳过 ' + duplicates + ' 个重复文件');
        } else if (added > 0) {
          dismissNotice();
        }
        return { added: added, duplicates: duplicates, rejected: rejected };
      }

      // 资源管理器右键菜单把文件交给主进程后，再由这里追加到列表并进入选择页。
      async function applyExternalFiles(payload) {
        if (!payload || typeof payload !== 'object') return;
        if (isRunning.value) {
          setNotice('error', '正在转换，已忽略资源管理器发来的文件');
          return;
        }
        const paths = Array.isArray(payload.paths) ? payload.paths : [];
        if (!paths.length || typeof api.convertInspect !== 'function') return;
        try {
          const result = await api.convertInspect(paths);
          if (!result) return;
          if (result.ok === false) {
            setNotice('error', '添加文件失败：' + messageOf(result.error, '未知错误'));
            return;
          }
          addDescriptors(result.items, result.errors);
          if (payload.enter === true && convertibleItems.value.length) {
            step.value = 'convert';
          }
        } catch (error) {
          setNotice('error', '添加文件失败：' + messageOf(error, '未知错误'));
        }
      }

      async function pickFiles() {
        if (isRunning.value) return;
        if (typeof api.convertPickFiles !== 'function') {
          setNotice('error', '转换服务尚未就绪，请重启应用后再试');
          return;
        }
        try {
          const result = await api.convertPickFiles();
          if (!result) return;
          // 系统选择框被取消时主进程返回 ok:false + canceled，静默处理。
          if (result.canceled) return;
          if (result.ok === false) {
            setNotice('error', '选择文件失败：' + messageOf(result.error, '未知错误'));
            return;
          }
          addDescriptors(result.items, result.errors);
        } catch (error) {
          setNotice('error', '选择文件失败：' + messageOf(error, '未知错误'));
        }
      }

      // 拖入/选择的路径交给主进程检查后再入列表。
      async function inspectPaths(paths) {
        if (!paths.length) return null;
        if (typeof api.convertInspect !== 'function') {
          setNotice('error', '转换服务尚未就绪，请重启应用后再试');
          return null;
        }
        try {
          const result = await api.convertInspect(paths);
          if (!result || result.ok === false) {
            setNotice('error', '读取文件失败：' + messageOf(result && result.error, '未知错误'));
            return null;
          }
          return addDescriptors(result.items, result.errors);
        } catch (error) {
          setNotice('error', '读取文件失败：' + messageOf(error, '未知错误'));
          return null;
        }
      }

      // Electron 的 webUtils.getPathForFile 需要通过 preload 暴露，拿不到时退回 file.path。
      function pathForFile(file) {
        if (!file) return '';
        try {
          if (typeof api.getPathForFile === 'function') {
            const filePath = api.getPathForFile(file);
            if (filePath) return String(filePath);
          }
        } catch (error) {
          // 降级到下面的 file.path。
        }
        return typeof file.path === 'string' ? file.path : '';
      }

      function dragHasFiles(event) {
        const types = event.dataTransfer && event.dataTransfer.types;
        if (!types) return false;
        return Array.from(types).indexOf('Files') >= 0;
      }

      function onDragEnter(event) {
        if (!dragHasFiles(event)) return;
        dragDepth += 1;
        dragging.value = true;
      }

      function onDragOver(event) {
        // 部分情况下 dragenter 不触发，dragover 里再补一次高亮。
        if (!dragHasFiles(event)) return;
        dragging.value = true;
      }

      function onDragLeave() {
        dragDepth = Math.max(0, dragDepth - 1);
        if (!dragDepth) dragging.value = false;
      }

      async function onDrop(event) {
        dragDepth = 0;
        dragging.value = false;
        const transfer = event.dataTransfer;
        if (!transfer) return;
        if (isRunning.value) {
          setNotice('error', '正在转换，已忽略新拖入的文件');
          return;
        }

        const paths = [];
        let folderCount = 0;
        let unreadable = 0;
        const entries = Array.from(transfer.items || []);
        if (entries.length) {
          entries.forEach((entry) => {
            if (!entry || entry.kind !== 'file') return;
            let fileEntry = null;
            try {
              fileEntry = entry.webkitGetAsEntry ? entry.webkitGetAsEntry() : null;
            } catch (error) {
              fileEntry = null;
            }
            if (fileEntry && fileEntry.isDirectory) {
              folderCount += 1;
              return;
            }
            const file = entry.getAsFile ? entry.getAsFile() : null;
            if (!file) return;
            const filePath = pathForFile(file);
            if (filePath) paths.push(filePath);
            else unreadable += 1;
          });
        } else {
          Array.from(transfer.files || []).forEach((file) => {
            const filePath = pathForFile(file);
            if (filePath) paths.push(filePath);
            else unreadable += 1;
          });
        }

        // 文件夹在部分环境里会以“空文件”出现在 files 中，这里再兜底识别一次。
        if (!paths.length && !folderCount) {
          const files = Array.from(transfer.files || []);
          if (files.some(looksLikeFolder)) folderCount += 1;
          else if (files.length) unreadable += files.length;
        }
        if (folderCount && !paths.length) {
          setNotice('error', '暂不支持文件夹，请拖入文件');
          return;
        }
        if (!paths.length) {
          setNotice(
            'error',
            unreadable
              ? '无法读取拖入文件的路径，请改用“选择文件”'
              : '没有识别到可添加的文件'
          );
          return;
        }

        const existing = new Set(items.value.map((item) => pathKey(item.path)));
        const seen = new Set();
        const unique = [];
        let duplicates = 0;
        paths.forEach((filePath) => {
          const key = pathKey(filePath);
          if (!key) return;
          if (existing.has(key) || seen.has(key)) {
            duplicates += 1;
            return;
          }
          seen.add(key);
          unique.push(filePath);
        });
        if (!unique.length) {
          setNotice('info', '拖入的文件已经在列表里了');
          return;
        }

        const stats = await inspectPaths(unique);
        if (stats && folderCount) {
          setNotice('info', '已添加 ' + stats.added + ' 个文件，忽略 ' + folderCount + ' 个文件夹');
        } else if (stats && stats.added > 0 && duplicates > 0) {
          setNotice('info', '已添加 ' + stats.added + ' 个文件，跳过 ' + duplicates + ' 个重复文件');
        }
      }

      function setOutputMode(mode) {
        if (isRunning.value) return;
        if (mode !== 'source' && mode !== 'folder') return;
        settings.convertOutputMode = mode;
        saveSettings();
      }

      async function chooseFolder() {
        if (isRunning.value) return;
        if (typeof api.convertPickFolder !== 'function') {
          setNotice('error', '当前版本暂不支持选择文件夹');
          return;
        }
        try {
          const result = await api.convertPickFolder();
          // 取消对话框不是错误；只有真正的失败才提示。
          if (result && result.ok === false) {
            if (!result.canceled) {
              setNotice('error', '选择输出文件夹失败：' + messageOf(result.error, '未知错误'));
            }
            return;
          }
          const picked =
            typeof result === 'string'
              ? result
              : result && typeof result === 'object'
                ? String(result.path || result.dir || '')
                : '';
          if (picked) {
            settings.convertOutputDir = picked;
            settings.convertOutputMode = 'folder';
            saveSettings();
            dismissNotice();
          }
        } catch (error) {
          setNotice('error', '选择输出文件夹失败：' + messageOf(error, '未知错误'));
        }
      }

      function saveSettings() {
        clearTimeout(saveTimer);
        saveTimer = window.setTimeout(() => {
          if (typeof api.convertUpdateSettings !== 'function') return;
          const patch = {
            convertOutputMode: settings.convertOutputMode,
            convertOutputDir: settings.convertOutputDir,
            convertQuality: clampNumber(settings.convertQuality, 60, 100, 90),
            convertMaxEdge: Math.max(0, Math.round(Number(settings.convertMaxEdge) || 0)),
          };
          try {
            const result = api.convertUpdateSettings(patch);
            if (result && typeof result.then === 'function') {
              result.then((subset) => applySettings(subset)).catch(() => {
                // 设置持久化失败不阻断本次转换。
              });
            }
          } catch (error) {
            // 同上。
          }
        }, 400);
      }

      function normalizeMaxEdge() {
        settings.convertMaxEdge = Math.max(0, Math.round(Number(settings.convertMaxEdge) || 0));
        saveSettings();
      }

      function resetRowForRetry(item) {
        item.status = 'pending';
        item.error = null;
        item.outputPath = '';
        item.bytes = 0;
        item.width = 0;
        item.height = 0;
      }

      function changeTarget(item, value) {
        if (isRunning.value || !item || item.status === 'unsupported') return;
        const next = normalizeExt(value);
        if (!next || next === item.target) return;
        item.target = next;
        if (item.status !== 'pending') resetRowForRetry(item);
        invalidateRunState();
      }

      function changeSheet(item, value) {
        if (isRunning.value || !item) return;
        const index = Number(value);
        if (!Number.isFinite(index)) return;
        if (!item.sheets.some((sheet) => sheet.index === index)) return;
        item.sheetIndex = index;
        if (item.status !== 'pending' && item.status !== 'unsupported') resetRowForRetry(item);
        invalidateRunState();
      }

      function applyUniformTarget(value) {
        if (isRunning.value) return;
        const next = normalizeExt(value);
        if (!next) return;
        convertibleItems.value.forEach((item) => {
          if (!item.targets.some((target) => target.ext === next)) return;
          item.target = next;
          if (item.status !== 'pending') resetRowForRetry(item);
        });
        invalidateRunState();
      }

      function removeItem(item) {
        if (isRunning.value) return;
        const index = items.value.indexOf(item);
        if (index >= 0) items.value.splice(index, 1);
        job.value = null;
        mergeResult.value = null;
        cancelling.value = false;
        if (!convertibleItems.value.length) step.value = 'home';
      }

      function clearItems() {
        if (isRunning.value) return;
        items.value = [];
        job.value = null;
        mergeResult.value = null;
        cancelling.value = false;
        step.value = 'home';
        dismissNotice();
      }

      // 首页底部/空态按钮进入目标格式选择页；至少有一个可转换文件才允许。
      function goToConvertStep() {
        if (isRunning.value) return;
        if (!canConvert.value) {
          setNotice('error', '请先添加可转换的文件');
          return;
        }
        dismissNotice();
        step.value = 'convert';
      }

      // 返回首页保留文件、目标和已有结果；转换中不允许离开。
      function goHome() {
        if (isRunning.value) {
          setNotice('info', '转换进行中，完成或取消后可返回');
          return;
        }
        step.value = 'home';
      }

      function buildConvertPayload(list) {
        return {
          mode: 'convert',
          items: list.map((item) => {
            const entry = { key: item.key, path: item.path, target: normalizeExt(item.target) };
            if (item.sheets.length > 1 && Number.isFinite(Number(item.sheetIndex))) {
              entry.sheetIndex = Number(item.sheetIndex);
            }
            return entry;
          }),
          outputMode: settings.convertOutputMode,
          outputDir: settings.convertOutputDir,
          quality: clampNumber(settings.convertQuality, 60, 100, 90),
          maxEdge: Math.max(0, Math.round(Number(settings.convertMaxEdge) || 0)),
        };
      }

      // 提交任务：统一处理 starting、错误提示和行内运行态。
      async function submitJob(payload, total) {
        if (typeof api.convertStart !== 'function') {
          setNotice('error', '转换服务尚未就绪，请重启应用后再试');
          return;
        }
        dismissNotice();
        clearTimeout(closeTimer);
        closeArmed.value = false;
        starting.value = true;
        cancelling.value = false;
        try {
          const result = await api.convertStart(payload);
          if (!result || result.ok === false) {
            setNotice('error', '开始转换失败：' + messageOf(result && result.error, '未知错误'));
            return;
          }
          jobKeys = payload.items.map((item) => item.key);
          // 主进程会在 invoke 返回前先推一次 running 快照，极端情况下终态也可能先到；
          // 同 jobId 的快照已经处理过时，不再用本地初始状态覆盖它。
          const latest = job.value;
          const sameJob = latest && String(latest.jobId || '') === String(result.jobId || '');
          if (sameJob && latest.phase !== 'running') {
            return;
          }
          if (!sameJob) {
            job.value = {
              jobId: result.jobId || '',
              mode: payload.mode,
              phase: 'running',
              total: total,
              completed: 0,
              failed: 0,
              items: [],
              startedAt: Date.now(),
            };
            if (payload.mode === 'convert') {
              const keys = new Set(jobKeys);
              items.value.forEach((item) => {
                if (!keys.has(item.key)) return;
                resetRowForRetry(item);
                item.status = 'running';
              });
            }
          }
        } catch (error) {
          setNotice('error', '开始转换失败：' + messageOf(error, '未知错误'));
        } finally {
          starting.value = false;
        }
      }

      async function startConversion() {
        if (isRunning.value) return;
        const list = convertibleItems.value;
        if (!list.length) {
          setNotice(
            'error',
            hasItems.value ? '列表里的文件暂不支持转换，请更换文件' : '请先添加要转换的文件'
          );
          return;
        }
        if (list.some((item) => !normalizeExt(item.target))) {
          setNotice('error', '还有文件没有选择目标格式');
          return;
        }
        if (folderMode.value && !settings.convertOutputDir.trim()) {
          setNotice('error', '请选择输出文件夹');
          return;
        }
        mergeResult.value = null;
        await submitJob(buildConvertPayload(list), list.length);
      }

      // 合并只使用列表里的图片，按列表顺序交给主进程。
      async function startMerge() {
        if (isRunning.value) return;
        if (imageItems.value.length < 2) {
          setNotice('error', '至少需要 2 张图片才能合并为 PDF');
          return;
        }
        if (folderMode.value && !settings.convertOutputDir.trim()) {
          setNotice('error', '请选择输出文件夹');
          return;
        }
        mergeResult.value = null;
        await submitJob(
          {
            mode: 'merge-pdf',
            items: imageItems.value.map((item) => ({ key: item.key, path: item.path })),
            outputMode: settings.convertOutputMode,
            outputDir: settings.convertOutputDir,
          },
          imageItems.value.length
        );
      }

      async function cancelJob() {
        if (!isRunning.value || cancelling.value) return;
        if (typeof api.convertCancel !== 'function') {
          setNotice('error', '转换服务尚未就绪，请重启应用后再试');
          return;
        }
        cancelling.value = true;
        try {
          const result = await api.convertCancel();
          if (result && result.ok === false) {
            cancelling.value = false;
            setNotice('error', '取消转换失败：' + messageOf(result.error, '未知错误'));
          }
        } catch (error) {
          cancelling.value = false;
          setNotice('error', '取消转换失败：' + messageOf(error, '未知错误'));
        }
      }

      // 把 job 快照合并到文件行；终态时补齐没有回报的行并更新历史。
      function applyJob(snapshot) {
        if (disposed || !snapshot || typeof snapshot !== 'object') return;
        job.value = snapshot;
        // 整批转换或 PDF 生成失败时，主进程在快照里给 errors；先显示成行内全局提示。
        const globalError =
          (snapshot.error) || (snapshot.state && snapshot.state.error) || null;
        if (globalError) {
          setNotice('error', '转换失败：' + messageOf(globalError, '未知错误'));
        }

        if (snapshot.mode !== 'merge-pdf' && Array.isArray(snapshot.items)) {
          const byKey = new Map(items.value.map((item) => [item.key, item]));
          const byPath = new Map(items.value.map((item) => [pathKey(item.path), item]));
          const seen = new Set();
          snapshot.items.forEach((entry) => {
            if (!entry) return;
            const item = byKey.get(entry.key) || byPath.get(pathKey(entry.path || ''));
            if (!item) return;
            seen.add(item.key);
            item.status = normalizeJobStatus(entry.status, snapshot.phase);
            if (entry.outputPath) item.outputPath = String(entry.outputPath);
            if (Number.isFinite(Number(entry.bytes))) item.bytes = Number(entry.bytes);
            if (Number.isFinite(Number(entry.width))) item.width = Number(entry.width);
            if (Number.isFinite(Number(entry.height))) item.height = Number(entry.height);
            if (entry.error) item.error = { message: messageOf(entry.error, '转换失败') };
            else if (item.status === 'done') item.error = null;
          });
          if (
            snapshot.phase === 'done' ||
            snapshot.phase === 'cancelled' ||
            snapshot.phase === 'failed'
          ) {
            const keys = new Set(jobKeys);
            items.value.forEach((item) => {
              if (!keys.has(item.key) || seen.has(item.key)) return;
              if (item.status !== 'running' && item.status !== 'pending') return;
              if (snapshot.phase === 'done') item.status = 'done';
              else if (snapshot.phase === 'failed') item.status = 'failed';
              else item.status = 'cancelled';
            });
          }
        }

        if (snapshot.phase === 'done' && snapshot.mergeOutput && snapshot.mergeOutput.path) {
          mergeResult.value = snapshot.mergeOutput;
        }
        if (snapshot.phase === 'failed') mergeResult.value = null;

        const terminal =
          snapshot.phase === 'done' ||
          snapshot.phase === 'cancelled' ||
          snapshot.phase === 'failed';
        if (!terminal) return;

        cancelling.value = false;
        closeArmed.value = false;

        // 终态通知与历史只处理一次；重复快照仍会更新上面的行状态。
        const finishKey = snapshot.jobId
          ? String(snapshot.jobId) + '|' + snapshot.phase
          : '';
        if (finishKey && finishedJobs.has(finishKey)) return;
        if (finishKey) finishedJobs.add(finishKey);

        if (snapshot.phase === 'cancelled') {
          items.value.forEach((item) => {
            if (item.status === 'running') item.status = 'cancelled';
          });
          setNotice('info', '任务已取消');
          return;
        }

        recordHistory(snapshot);
        const failed = Number(snapshot.failed) || 0;
        if (snapshot.phase === 'failed') {
          items.value.forEach((item) => {
            if (item.status === 'running') item.status = 'failed';
          });
          if (!globalError) setNotice('error', '转换失败，请重试');
          return;
        }

        if (globalError) {
          // 全局错误已经通过行内提示展示，不再用“转换完成”覆盖它。
          return;
        }
        if (snapshot.mode === 'merge-pdf' && snapshot.mergeOutput && snapshot.mergeOutput.path) {
          const count = snapshot.mergeOutput.count || snapshot.total || totalCount.value;
          if (failed > 0) {
            setNotice('error', '已合并 ' + count + ' 张图片，' + failed + ' 张失败');
          } else {
            setNotice('success', '已合并 ' + count + ' 张图片');
          }
        } else if (failed > 0) {
          setNotice('error', '转换完成，但有 ' + failed + ' 个文件失败');
        } else {
          setNotice('success', '转换完成');
        }
        maybeAutoOpen(snapshot);
      }

      function historyKey(entry) {
        const output = pathKey(entry && entry.output);
        if (!output) return '';
        return output + '|' + String((entry && entry.at) || '');
      }

      // 把本轮的输出追加到会话内最近转换。
      function recordHistory(snapshot) {
        const at = snapshot.finishedAt || Date.now();
        const entries = [];
        (snapshot.items || []).forEach((entry) => {
          if (!entry || !entry.outputPath) return;
          if (normalizeJobStatus(entry.status, snapshot.phase) !== 'done') return;
          const item = items.value.find((row) => row.key === entry.key);
          entries.push({
            source: item ? item.path : String(entry.path || ''),
            output: String(entry.outputPath),
            target: item ? item.target : extOf(entry.outputPath),
            at: at,
          });
        });
        if (snapshot.mergeOutput && snapshot.mergeOutput.path) {
          entries.push({
            source: '',
            output: String(snapshot.mergeOutput.path),
            target: 'pdf',
            at: at,
          });
        }
        if (!entries.length) return;
        const seen = new Set(history.value.map((entry) => historyKey(entry)));
        const fresh = entries.filter((entry) => {
          const key = historyKey(entry);
          if (!key || seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        if (fresh.length) history.value = fresh.concat(history.value).slice(0, 40);
      }

      // 设置“完成后自动打开结果”：单个输出直接打开；多个输出定位第一个；失败/无输出静默。
      function maybeAutoOpen(snapshot) {
        if (!settings.convertAutoOpen) return;
        if (snapshot.mode === 'merge-pdf') {
          const merged =
            snapshot.mergeOutput && snapshot.mergeOutput.path
              ? String(snapshot.mergeOutput.path)
              : '';
          if (merged) openOutput(merged, true);
          return;
        }
        const outputs = [];
        (snapshot.items || []).forEach((entry) => {
          if (!entry || !entry.outputPath) return;
          if (normalizeJobStatus(entry.status, snapshot.phase) !== 'done') return;
          const output = String(entry.outputPath);
          if (outputs.indexOf(output) < 0) outputs.push(output);
        });
        if (outputs.length === 1) openOutput(outputs[0], true);
        else if (outputs.length > 1) revealPath(outputs[0], true);
      }

      async function openOutput(filePath, silent) {
        if (!filePath) return;
        if (typeof api.convertOpenOutput !== 'function') {
          if (!silent) setNotice('error', '打开文件失败：当前版本暂不可用');
          return;
        }
        try {
          const result = await api.convertOpenOutput(filePath);
          if (!silent && result && result.ok === false) {
            setNotice('error', '打开文件失败：' + messageOf(result.error, '未知错误'));
          }
        } catch (error) {
          if (!silent) setNotice('error', '打开文件失败：' + messageOf(error, '未知错误'));
        }
      }

      async function revealPath(filePath, silent) {
        if (!filePath) return;
        if (typeof api.convertReveal !== 'function') {
          if (!silent) setNotice('error', '定位文件失败：当前版本暂不可用');
          return;
        }
        try {
          const result = await api.convertReveal(filePath);
          if (!silent && result && result.ok === false) {
            setNotice('error', '定位文件失败：' + messageOf(result.error, '未知错误'));
          }
        } catch (error) {
          if (!silent) setNotice('error', '定位文件失败：' + messageOf(error, '未知错误'));
        }
      }

      function openHistory(entry) {
        if (!entry) return;
        openOutput(entry.output || entry.source);
      }

      function revealHistory(entry) {
        if (!entry) return;
        revealPath(entry.output || entry.source);
      }

      function minimizeWindow() {
        if (typeof api.convertMinimize === 'function') api.convertMinimize();
      }

      // 运行中第一次点关闭只提示，再点一次才真的退出，避免误触丢任务。
      function closeWindow() {
        if (typeof api.convertClose !== 'function') return;
        if (isRunning.value && !closeArmed.value) {
          closeArmed.value = true;
          setNotice('error', '正在转换，关闭窗口会取消任务；再次点击关闭按钮确认退出。');
          clearTimeout(closeTimer);
          closeTimer = window.setTimeout(() => {
            closeArmed.value = false;
          }, 4000);
          return;
        }
        api.convertClose();
      }

      // Esc：运行中取消任务，空闲时关闭窗口；下拉框打开时先交给原生收起。
      function onKeydown(event) {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        const active = document.activeElement;
        if (!isRunning.value && active && active.tagName === 'SELECT') return;
        event.preventDefault();
        if (isRunning.value) cancelJob();
        else if (step.value === 'convert') goHome();
        else closeWindow();
      }

      // 拖到窗口外时阻止 Chromium 直接打开文件（会让当前窗口跳走）。
      function preventFileDropNavigation(event) {
        event.preventDefault();
      }

      function onSettingsChanged(value) {
        if (!value || typeof value !== 'object') return;
        applySettings(value);
      }

      function rowKind(item) {
        const ext = normalizeExt(item && item.ext);
        for (let index = 0; index < KIND_GROUPS.length; index += 1) {
          if (KIND_GROUPS[index][1].indexOf(ext) >= 0) return KIND_GROUPS[index][0];
        }
        return 'other';
      }

      function extLabel(item) {
        const ext = normalizeExt(item && item.ext);
        if (!ext) return 'FILE';
        return ext.slice(0, 4).toUpperCase();
      }

      function rowStatusText(item) {
        if (!item) return '';
        if (item.status === 'running' && job.value && job.value.mode === 'merge-pdf') {
          return '合并中';
        }
        return STATUS_TEXT[item.status] || '待转换';
      }

      function rowTitle(item) {
        if (!item) return '';
        if (item.error && item.error.message) return item.error.message;
        if (item.status === 'done' && item.width && item.height) {
          const size = item.bytes ? '，' + formatSize(item.bytes) : '';
          return '输出尺寸 ' + item.width + ' × ' + item.height + size;
        }
        return item.path;
      }

      function sheetLabel(sheet) {
        if (!sheet) return '';
        const name = String(sheet.name || '').trim();
        if (name) return name;
        return 'Sheet ' + (Number(sheet.index) + 1);
      }

      function recentName(entry) {
        if (!entry) return '';
        return baseName(entry.output || entry.source) || '未命名文件';
      }

      function recentTarget(entry) {
        const target = normalizeExt(entry && entry.target) || extOf(entry && entry.output);
        return target ? target.toUpperCase() : '文件';
      }

      function recentTime(entry) {
        return formatTime(entry && entry.at);
      }

      function retryItem(item) {
        if (isRunning.value || !item || item.status === 'unsupported') return;
        if (!normalizeExt(item.target)) return;
        if (folderMode.value && !settings.convertOutputDir.trim()) {
          setNotice('error', '请选择输出文件夹');
          return;
        }
        mergeResult.value = null;
        submitJob(buildConvertPayload([item]), 1);
      }

      onMounted(() => {
        // 图片编解码的 IPC 监听由 image-codec.js 提供，只在这里挂一次。
        if (window.MiConvertCodec && typeof window.MiConvertCodec.connect === 'function') {
          window.MiConvertCodec.connect(api);
        }
        if (typeof api.onConvertState === 'function') api.onConvertState(applyJob);
        if (typeof api.onSettings === 'function') api.onSettings(onSettingsChanged);
        if (typeof api.onConvertFiles === 'function') api.onConvertFiles(applyExternalFiles);
        if (typeof api.convertReady === 'function') api.convertReady();
        loadState();
        window.addEventListener('keydown', onKeydown);
        document.addEventListener('dragover', preventFileDropNavigation);
        document.addEventListener('drop', preventFileDropNavigation);
      });

      onBeforeUnmount(() => {
        disposed = true;
        clearTimeout(noticeTimer);
        clearTimeout(closeTimer);
        clearTimeout(saveTimer);
        window.removeEventListener('keydown', onKeydown);
        document.removeEventListener('dragover', preventFileDropNavigation);
        document.removeEventListener('drop', preventFileDropNavigation);
      });

      return {
        settings,
        catalog,
        history,
        items,
        job,
        mergeResult,
        starting,
        cancelling,
        stateLoading,
        dragging,
        notice,
        closeArmed,
        step,
        isRunning,
        folderMode,
        hasItems,
        convertibleItems,
        canConvert,
        unsupportedCount,
        totalSize,
        hasLossyTarget,
        hasImageTarget,
        imageItems,
        mergeCount,
        mergeReady,
        mergeTitle,
        commonTargets,
        uniformTarget,
        totalCount,
        completedCount,
        progressPercent,
        phaseKey,
        statusLine,
        sourceChips,
        targetSummary,
        recent,
        pickFiles,
        dismissNotice,
        setOutputMode,
        chooseFolder,
        saveSettings,
        normalizeMaxEdge,
        changeTarget,
        changeSheet,
        applyUniformTarget,
        removeItem,
        clearItems,
        goToConvertStep,
        goHome,
        startConversion,
        startMerge,
        cancelJob,
        retryItem,
        openOutput,
        revealPath,
        openHistory,
        revealHistory,
        minimizeWindow,
        closeWindow,
        onDragEnter,
        onDragOver,
        onDragLeave,
        onDrop,
        rowKind,
        extLabel,
        rowStatusText,
        rowTitle,
        sheetLabel,
        recentName,
        recentTarget,
        recentTime,
        baseName,
        formatSize,
      };
    },
  };

  window.MiConvertView = ConvertView;
})();
