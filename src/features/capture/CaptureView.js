// 截图选区与标注编辑器：先在实时桌面上拖选，松手后抓取选区并在选区内标注；画完的标注可选中后移动、缩放、删除，完成后复制 / 保存 / 贴图。

(function () {
  const { ref, reactive, computed, onMounted, onBeforeUnmount, nextTick } = Vue;

  const api = window.mimoon;
  const geometry = window.MiShotGeometry;
  const {
    assistantActionEditable,
    assistantActionDraft,
    assistantPreviewPayload,
    assistantActionPatch,
  } = window.MiCaptureAgentActions;

  const COLORS = ['#f2483a', '#ffb020', '#22c55e', '#0ea5e9', '#ffffff', '#16181d'];
  const WIDTHS = [2, 3, 5, 8];
  const MOSAIC_SIZES = [6, 12, 20, 28];
  // OCR 失败原因文案：主进程只回 reason，展示层统一在这里映射。
  const OCR_ERRORS = {
    'no-language':
      '系统未安装 OCR 语言包；请在 Windows 设置 → 时间和语言 → 语言中添加语言（含 OCR）后重试',
    'too-small': '选区太小，至少需要 40×40 像素',
    'too-large': '选区太大，无法识别',
    timeout: '识别超时，请重试或缩小选区',
    engine: '无法启动系统文字识别引擎',
    unsupported: '当前系统不支持文字识别',
    'no-text': '没有识别到文字',
    busy: '正在识别中',
    invalid: '图片格式不支持',
    clipboard: '复制文字失败，请重试',
  };

  const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
  const TOOLBAR_ESTIMATE_HEIGHT = 100;
  // key 是截图编辑中的单键快捷键，与常见截图工具保持一致。
  const TOOLS = [
    { id: 'select', label: '选择 / 移动', icon: 'cursor', key: 'V' },
    { id: 'rect', label: '矩形', icon: 'rect', key: 'R' },
    { id: 'ellipse', label: '椭圆', icon: 'ellipse', key: 'E' },
    { id: 'arrow', label: '箭头', icon: 'arrow', key: 'A' },
    { id: 'line', label: '直线', icon: 'line', key: 'L' },
    { id: 'pen', label: '画笔', icon: 'pen', key: 'P' },
    { id: 'highlight', label: '高亮', icon: 'highlight', key: 'H' },
    { id: 'text', label: '文字', icon: 'text', key: 'T' },
    { id: 'mosaic', label: '马赛克', icon: 'mosaic', key: 'M' },
    { id: 'number', label: '序号', icon: 'number', key: 'N' },
    { id: 'crop', label: '裁剪', icon: 'crop', key: 'C' },
  ];
  // 单键 → 工具 id；按键统一小写后再查。用无原型对象，避免命中 Object 自带的键。
  const TOOL_BY_KEY = TOOLS.reduce((all, item) => {
    if (item.key) all[item.key.toLowerCase()] = item.id;
    return all;
  }, Object.create(null));
  const ICONS = {
    cursor:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M6 3l13 8-6 1.4L10.6 20 6 3z"/></svg>',
    rect:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="4" y="5" width="16" height="14" rx="2"/></svg>',
    ellipse:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><ellipse cx="12" cy="12" rx="8" ry="6"/></svg>',
    arrow:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5 19L19 5"/><path d="M11 5h8v8"/></svg>',
    line:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M5 19L19 5"/></svg>',
    pen:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M4 20l1.2-4.2L16.4 4.6a2 2 0 0 1 2.8 0l.2.2a2 2 0 0 1 0 2.8L8.2 18.8 4 20z"/></svg>',
    highlight:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M4 20h16"/><path d="M8 17l-2-2 8-8 4 4-8 8-2-2z"/></svg>',
    text:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M5 6h14"/><path d="M12 6v13"/></svg>',
    mosaic:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="4" y="4" width="7" height="7"/><rect x="13" y="4" width="7" height="7" opacity=".55"/><rect x="4" y="13" width="7" height="7" opacity=".55"/><rect x="13" y="13" width="7" height="7"/></svg>',
    number:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="8"/><path d="M12 8.5v7" stroke-linecap="round"/></svg>',
    crop:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M7 3v14h14"/><path d="M3 7h14v14"/></svg>',
    undo:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 7L4 12l5 5"/><path d="M4 12h9a6 6 0 0 1 6 6"/></svg>',
    redo:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M15 7l5 5-5 5"/><path d="M20 12h-9a6 6 0 0 0-6 6"/></svg>',
    trash:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>',
  };
  const RESIZE_CURSORS = {
    nw: 'nwse-resize',
    n: 'ns-resize',
    ne: 'nesw-resize',
    e: 'ew-resize',
    se: 'nwse-resize',
    s: 'ns-resize',
    sw: 'nesw-resize',
    w: 'ew-resize',
  };

  const CaptureView = {
    components: {
      CaptureToolbar: window.MiCaptureToolbar,
      ShotHistoryView: window.MiShotHistoryView,
      RecordingView: window.MiRecordingView,
      RecordingLibraryView: window.MiRecordingLibraryView,
      ScrollCaptureView: window.MiScrollCaptureView,
      StepEditorView: window.MiStepEditorView,
    },
    template: `
      <div :class="{ 'shot-viewport': documentMode && !panel }">
      <div
        v-show="!panel"
        class="shot-stage"
        :class="{ 'shot-stage--document': documentMode }"
        :style="[stageStyle, { cursor: cursorName }]"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @contextmenu.prevent
      >
        <canvas ref="paint" class="shot-paint"></canvas>
        <canvas ref="overlay" class="shot-overlay"></canvas>

        <template v-if="selection">
          <div class="shot-dim" aria-hidden="true"><div class="shot-dim-cutout" :style="frameStyle"></div></div>
          <div class="shot-frame capture-glass-frame" :style="frameStyle"></div>
          <div class="shot-crop-preview" v-if="cropPreview" :style="cropPreviewStyle"></div>

          <i
            v-for="handle in handles"
            :key="handle"
            class="shot-handle"
            :class="'handle-' + handle"
            :style="handleStyle(handle)"
          ></i>

          <div class="shot-size" :style="sizeStyle">{{ sizeLabel }}</div>
        </template>

        <template v-else-if="hoverRect && !capturing">
          <div class="shot-dim" aria-hidden="true"><div class="shot-dim-cutout" :style="hoverFrameStyle"></div></div>
          <div class="shot-window-frame capture-glass-frame" :style="hoverFrameStyle"></div>
          <div class="shot-window-label" :style="hoverLabelStyle">
            <span class="shot-window-title">{{ hoverTitle || '窗口' }}</span>
            <span class="shot-window-tip">单击选中 · 拖动框选</span>
          </div>
        </template>

        <capture-toolbar v-if="ready && !selection && !capturing && !panel"
          :mode="mode" @choose="chooseMode" />

        <div
          v-if="toolbarVisible"
          ref="toolbar" class="shot-toolbar"
          :style="toolbarStyle"
          @pointerdown.stop
        >
          <div class="shot-row shot-row--tools">
            <button
              v-for="item in tools"
              :key="item.id"
              class="shot-tool"
              :class="{ active: currentTool === item.id }"
              :title="item.key ? item.label + ' (' + item.key + ')' : item.label"
              :aria-label="item.label"
              type="button"
              @click.stop="pickTool(item.id)"
            >
              <span class="shot-icon" v-html="icon(item.icon)"></span>
            </button>
            <span class="shot-sep"></span>
            <button
              class="shot-tool"
              type="button"
              title="撤销 (Ctrl+Z)"
              :disabled="!canUndo"
              @click.stop="undo"
            >
              <span class="shot-icon" v-html="icon('undo')"></span>
            </button>
            <button
              class="shot-tool"
              type="button"
              title="重做 (Ctrl+Shift+Z)"
              :disabled="!canRedo"
              @click.stop="redo"
            >
              <span class="shot-icon" v-html="icon('redo')"></span>
            </button>
            <template v-if="activeItem">
              <span class="shot-sep"></span>
              <button
                class="shot-tool"
                type="button"
                title="删除选中标注 (Delete)"
                @click.stop="removeActiveItem"
              >
                <span class="shot-icon" v-html="icon('trash')"></span>
              </button>
            </template>
          </div>

          <div v-if="showColors || currentTool === 'mosaic'" class="shot-row shot-properties">
            <template v-if="showColors">
              <button
                v-for="color in colors"
                :key="color"
                class="shot-swatch"
                :class="{ active: currentColor === color }"
                :style="{ background: color }"
                :title="'颜色 ' + color"
                type="button"
                @click.stop="currentColor = color"
              ></button>
            </template>
            <template v-if="showStroke">
              <button
                v-for="width in widths"
                :key="width"
                class="shot-option"
                :class="{ active: currentWidth === width }"
                type="button"
                @click.stop="currentWidth = width"
              >{{ width }}</button>
            </template>
            <template v-if="currentTool === 'mosaic'">
              <button
                v-for="cell in mosaicSizes"
                :key="cell"
                class="shot-option"
                :class="{ active: currentMosaic === cell }"
                type="button"
                @click.stop="currentMosaic = cell"
              >{{ cell }}</button>
            </template>
          </div>
          <div class="shot-row shot-row--options">
            <template v-if="!documentMode">
              <button class="shot-btn" type="button" @click="chooseMode('scroll')">长截图</button>
              <button class="shot-btn" type="button" @click="chooseMode('video')">录屏</button>
              <span class="shot-sep"></span>
            </template>
            <button v-if="canZoom" class="shot-btn" @click="originalSize = !originalSize">
              {{ originalSize ? '适应窗口' : '原始尺寸' }}
            </button>
            <span class="shot-grow"></span>
            <button class="shot-btn" type="button" @click.stop="cancel">取消</button>
            <button v-if="editingStep" class="shot-btn shot-btn--primary" @click="complete('step')">应用到步骤</button>
            <template v-else>
            <button
              class="shot-btn"
              type="button"
              title="识别文字 (Ctrl+O)"
              :disabled="ocr.running"
              @click.stop="recognizeText"
            >识别</button>
            <button
              class="shot-btn"
              type="button"
              title="让 AI 理解截图内容并推荐动作"
              :disabled="assistant.running || ocr.running"
              @click.stop="inspectShot"
            >看一看</button>
            <button class="shot-btn" type="button" @click.stop="complete('pin')">{{ editingPin ? '更新贴图' : '贴图' }}</button>
            <button class="shot-btn" type="button" @click.stop="complete('save')">保存</button>
            <button class="shot-btn shot-btn--primary" type="button" @click.stop="complete('copy')">复制完成</button>
            </template>
          </div>
        </div>

        <div
          v-if="assistant.open"
          class="shot-ocr shot-agent"
          :style="ocrStyle"
          @pointerdown.stop
        >
          <div class="shot-ocr-head">
            <span class="shot-ocr-title">看一看</span>
            <span v-if="assistantMeta" class="shot-ocr-meta">{{ assistantMeta }}</span>
            <span v-if="assistant.dirty" class="shot-ocr-dirty">画面已变化</span>
            <button
              class="shot-ocr-close"
              type="button"
              title="关闭分析结果 (Esc)"
              @click.stop="closeAssistant"
            >×</button>
          </div>
          <div class="shot-agent-body">
            <div v-if="assistant.running" class="shot-ocr-state shot-agent-loading" role="status">
              <svg v-if="assistant.ballMotionLevel" width="27" height="27" viewBox="0 0 300 300" aria-hidden="true">
                <rect x="10" y="10" width="280" height="280" rx="110" fill="#fffefa" />
                <g class="ball-scan" :data-level="assistant.ballMotionLevel" fill="#1b1b22">
                  <rect x="78" y="95" width="44" height="106" rx="22" />
                  <rect x="178" y="95" width="44" height="106" rx="22" />
                </g>
              </svg>
              正在理解截图…
            </div>
            <div v-else-if="assistant.error" class="shot-ocr-state">{{ assistant.error }}</div>
            <template v-else>
              <label class="shot-agent-context">
                <input
                  type="checkbox"
                  v-model="assistant.includeFullscreen"
                  :disabled="assistant.running || assistantHasMosaic || !assistant.fullscreenAllowed"
                  @change="assistantContextChanged"
                />
                <span>附带全屏上下文</span>
                <em v-if="!assistant.fullscreenAllowed">已在设置关闭</em>
                <em v-else-if="assistantHasMosaic">已因马赛克自动省略</em>
              </label>
              <p class="shot-agent-summary">{{ assistant.summary }}</p>
              <div v-if="assistant.conflicts.length" class="shot-agent-conflicts">
                <b>需要注意</b>
                <span v-for="(item, index) in assistant.conflicts" :key="'conflict-' + index">
                  {{ item }}
                </span>
              </div>
              <div v-if="assistant.evidence.length" class="shot-agent-evidence">
                <div v-for="(item, index) in assistant.evidence" :key="'evidence-' + index">
                  <em>{{ assistantSourceLabel(item.source) }}</em>
                  <span>{{ item.text }}</span>
                </div>
              </div>
              <div v-if="assistant.actions.length" class="shot-agent-actions">
                <article
                  v-for="action in assistant.actions"
                  :key="action.id"
                  class="shot-agent-action"
                >
                  <div class="shot-agent-action-head">
                    <b>{{ action.label }}</b>
                    <span v-if="action.reason">{{ action.reason }}</span>
                  </div>
                  <p v-if="assistantActionDetail(action)" class="shot-agent-action-detail">
                    {{ assistantActionDetail(action) }}
                  </p>
                  <div
                    v-if="action.previewError"
                    class="shot-agent-action-note is-warning"
                  >{{ action.previewError }}</div>
                  <div
                    v-else-if="action.type === 'create_calendar_event' && action.payload.calendarChecked === false"
                    class="shot-agent-action-note"
                  >日历上下文已关闭，未检查已有日程冲突</div>
                  <div
                    v-else-if="action.type === 'create_calendar_event' && action.payload.conflicts && action.payload.conflicts.length"
                    class="shot-agent-action-note is-warning"
                  >与已有日程冲突：{{ assistantCalendarConflictText(action) }}</div>
                  <div v-if="action.editing && action.draft" class="shot-agent-form">
                    <template v-if="action.type === 'create_workbench_task'">
                      <label>
                        <span>标题</span>
                        <input v-model="action.draft.title" maxlength="120" />
                      </label>
                      <div class="shot-agent-form-row">
                        <label>
                          <span>截止日期</span>
                          <input v-model="action.draft.due" type="date" />
                        </label>
                        <label>
                          <span>时间</span>
                          <input v-model="action.draft.dueTime" type="time" />
                        </label>
                        <label>
                          <span>优先级</span>
                          <select v-model="action.draft.priority">
                            <option value="low">低</option>
                            <option value="normal">普通</option>
                            <option value="high">高</option>
                          </select>
                        </label>
                      </div>
                      <label>
                        <span>标签</span>
                        <input v-model="action.draft.tagsText" placeholder="多个标签用逗号分隔" />
                      </label>
                    </template>
                    <template v-else-if="action.type === 'update_workbench_task'">
                      <label>
                        <span>目标任务</span>
                        <input :value="action.payload.taskTitle" disabled />
                      </label>
                      <label>
                        <span>状态</span>
                        <select v-model="action.draft.status">
                          <option value="">不修改状态</option>
                          <option
                            v-for="column in action.payload.statusOptions || []"
                            :key="column.id"
                            :value="column.id"
                          >{{ column.title }}</option>
                        </select>
                      </label>
                      <label>
                        <span>追加备注</span>
                        <textarea
                          v-model="action.draft.appendRemark"
                          rows="2"
                          maxlength="4000"
                          placeholder="不修改备注可留空"
                        ></textarea>
                      </label>
                      <div class="shot-agent-form-row">
                        <label>
                          <span>到期日期</span>
                          <input v-model="action.draft.due" type="date" />
                        </label>
                        <label>
                          <span>时间</span>
                          <input v-model="action.draft.dueTime" type="time" />
                        </label>
                        <label>
                          <span>优先级</span>
                          <select v-model="action.draft.priority">
                            <option value="">不修改</option>
                            <option value="low">低</option>
                            <option value="normal">普通</option>
                            <option value="high">高</option>
                          </select>
                        </label>
                      </div>
                      <small class="shot-agent-form-hint">留空或保持“不修改”的字段不会写入任务。</small>
                    </template>
                    <template v-else-if="action.type === 'create_calendar_event'">
                      <label>
                        <span>标题</span>
                        <input v-model="action.draft.title" maxlength="120" />
                      </label>
                      <div class="shot-agent-form-row">
                        <label>
                          <span>日期</span>
                          <input
                            v-model="action.draft.day"
                            type="date"
                            @change="previewAssistantAction(action)"
                          />
                        </label>
                        <label>
                          <span>开始</span>
                          <input
                            v-model="action.draft.start"
                            type="time"
                            @change="previewAssistantAction(action)"
                          />
                        </label>
                        <label>
                          <span>结束</span>
                          <input
                            v-model="action.draft.end"
                            type="time"
                            @change="previewAssistantAction(action)"
                          />
                        </label>
                      </div>
                      <div class="shot-agent-form-row">
                        <label>
                          <span>提前提醒</span>
                          <select v-model="action.draft.remindBeforeMinutes">
                            <option :value="null">不提醒</option>
                            <option :value="0">开始时</option>
                            <option :value="5">提前 5 分钟</option>
                            <option :value="15">提前 15 分钟</option>
                            <option :value="30">提前 30 分钟</option>
                            <option :value="60">提前 1 小时</option>
                            <option :value="120">提前 2 小时</option>
                            <option :value="1440">提前 1 天</option>
                          </select>
                        </label>
                        <label>
                          <span>标签</span>
                          <input v-model="action.draft.tagsText" placeholder="多个标签用逗号分隔" />
                        </label>
                      </div>
                    </template>
                    <template v-else-if="action.type === 'set_work_clock'">
                      <div class="shot-agent-form-row shot-agent-form-row--two">
                        <label>
                          <span>打卡日期</span>
                          <input
                            v-model="action.draft.day"
                            type="date"
                            @change="previewAssistantAction(action)"
                          />
                        </label>
                        <label>
                          <span>到岗时间</span>
                          <input
                            v-model="action.draft.time"
                            type="time"
                            step="1"
                            @change="previewAssistantAction(action)"
                          />
                        </label>
                      </div>
                      <small class="shot-agent-form-hint">
                        仅微调今天的到岗记录；秒级时间会同步到已开启弹性到岗的口粮计时器与牛马倒计时。
                      </small>
                    </template>
                  </div>
                  <div class="shot-agent-action-buttons">
                    <button
                      v-if="assistantActionEditable(action) && !action.applied"
                      class="shot-btn"
                      type="button"
                      :disabled="assistant.applyingId || assistant.dirty || action.previewing"
                      @click.stop="toggleAssistantEdit(action)"
                    >{{ action.editing ? '收起修改' : '修改' }}</button>
                    <button
                      class="shot-btn"
                      :class="{ 'shot-btn--primary': assistantActionEditable(action) }"
                      type="button"
                      :disabled="assistant.applyingId || action.applied || assistant.dirty || action.previewing"
                      @click.stop="applyAssistantAction(action)"
                    >
                      {{
                        action.applied
                          ? (action.successText || '已完成')
                          : (assistant.applyingId === action.id
                              ? '处理中…'
                              : assistantActionLabel(action))
                      }}
                    </button>
                  </div>
                </article>
              </div>
            </template>
          </div>
          <div class="shot-ocr-foot">
            <button
              class="shot-btn"
              type="button"
              :disabled="assistant.running"
              @click.stop="inspectShot"
            >重新看一看</button>
            <span class="shot-grow"></span>
            <button
              class="shot-btn"
              type="button"
              :disabled="assistant.running"
              @click.stop="closeAssistant"
            >关闭</button>
          </div>
        </div>

        <div
          v-if="ocr.open"
          class="shot-ocr"
          :style="ocrStyle"
          @pointerdown.stop
        >
          <div class="shot-ocr-head">
            <span class="shot-ocr-title">识别文字</span>
            <span v-if="ocrMeta" class="shot-ocr-meta">{{ ocrMeta }}</span>
            <span v-if="ocr.dirty" class="shot-ocr-dirty">画面已变化</span>
            <button
              class="shot-ocr-close"
              type="button"
              title="关闭识别结果 (Esc)"
              @click.stop="closeOcr"
            >×</button>
          </div>
          <div class="shot-ocr-body">
            <div v-if="ocr.running" class="shot-ocr-state">正在识别…</div>
            <div v-else-if="ocr.error" class="shot-ocr-state">{{ ocr.error }}</div>
            <pre v-else class="shot-ocr-text">{{ ocr.text }}</pre>
          </div>
          <div class="shot-ocr-foot">
            <button
              class="shot-btn"
              type="button"
              :disabled="ocr.running"
              @click.stop="recognizeText"
            >重新识别</button>
            <span class="shot-grow"></span>
            <button
              class="shot-btn"
              type="button"
              :disabled="ocr.running || !ocr.text"
              @click.stop="copyOcrText(false)"
            >复制文字</button>
            <button
              class="shot-btn shot-btn--primary"
              type="button"
              :disabled="ocr.running || !ocr.text"
              @click.stop="copyOcrText(true)"
            >复制并关闭</button>
          </div>
        </div>

        <div
          v-if="textEditor.active"
          class="shot-text-editor"
          :style="textEditorStyle"
          @pointerdown.stop="onTextPointerDown"
          @pointermove="onTextPointerMove"
          @pointerup="onTextPointerUp"
          @pointercancel="onTextPointerUp"
          @mousedown.stop
        >
          <div class="shot-text-box" :style="textBoxStyle">
            <input
              ref="textInput"
              v-model="textEditor.value"
              class="shot-text-input"
              :style="{ width: textInputWidth }"
              placeholder="输入文字"
              autocomplete="off"
              spellcheck="false"
              @keydown.stop="onTextKey"
              @blur="commitText"
            />
            <span
              class="shot-text-resize"
              title="拖动改变字号"
              @pointerdown.stop.prevent="onTextResizeStart"
            ></span>
          </div>
          <div
            class="shot-text-palette"
            :style="textPaletteStyle"
            @pointerdown.stop.prevent
            @mousedown.stop
          >
            <div class="shot-text-row">
              <span class="shot-text-palette-label">字色</span>
              <button
                v-for="color in colors"
                :key="'text-color-' + color"
                class="shot-swatch shot-swatch--small"
                :class="{ active: textEditor.color === color }"
                :style="{ background: color }"
                :title="'文字颜色 ' + color"
                type="button"
                @click.stop="setTextColor(color)"
              ></button>
            </div>
            <div class="shot-text-row">
              <span class="shot-text-palette-label">底色</span>
              <button
                class="shot-swatch shot-swatch--small shot-swatch--none"
                :class="{ active: textEditor.background === 'transparent' }"
                title="透明底色"
                type="button"
                @click.stop="setTextBackground('transparent')"
              ></button>
              <button
                v-for="color in colors"
                :key="'text-bg-' + color"
                class="shot-swatch shot-swatch--small"
                :class="{ active: textEditor.background === color }"
                :style="{ background: color }"
                :title="'文字底色 ' + color"
                type="button"
                @click.stop="setTextBackground(color)"
              ></button>
            </div>
            <div class="shot-text-hint">拖动移动位置 · 右下角拖动改字号 · Enter 完成</div>
          </div>
        </div>

        <div class="shot-toast" v-if="notice">{{ notice }}</div>
      </div>
      </div>
      <step-editor-view v-if="panel === 'steps' || editingStep" v-show="!editingStep" ref="tutorial"
        :display="stepDisplay" :selection="stepSelection" @select="selectArea" @close="closePanel"
        @cancel="cancel" @edit="editStep" />
      <scroll-capture-view v-if="panel === 'scroll'" :display="display" :selection="selection"
        @close="closePanel" @edit="editDocument" />
      <!-- 录屏面板的返回 / 关闭直接结束整次截图会话，不再退回到截图主界面。 -->
      <recording-view ref="videoPanel" v-if="panel === 'video'" :display="display" :selection="selection"
        :segment-minutes="prefs.recordingSegmentMinutes"
        :mouse-effect="prefs.recordingMouseEffect" :mouse-enabled="prefs.recordingShowMouse"
        :show-keys="prefs.recordingShowKeys" :resolution="prefs.recordingResolution"
        :fps="prefs.recordingFps" :quality="prefs.recordingQuality"
        @select="selectArea" @close="cancel"
        @cancel="cancel" @library="openRecordingLibrary" @input-settings="applyInputSettings" />
      <shot-history-view v-if="panel === 'history'" @edit="editDocument" @close="closePanel" />
      <recording-library-view v-if="panel === 'recordings'" @close="cancel" @record="recordAgain" />
    `,
    setup() {
      const editingStep = ref(false);
      const stepDisplay = ref(null);
      const stepSelection = ref(null);
      const tutorial = ref(null);
      const videoPanel = ref(null);
      function editStep(data) {
        editingStep.value = true;
        editDocument(data);
      }
      function openSteps() {
        stepSelection.value = selection.value && { ...selection.value };
        stepDisplay.value = { ...display };
        panel.value = 'steps';
      }
      const editingPin = ref(false);
      function selectArea() {
        // 重新框选录制区域从实时桌面开始，不能停留在上一张冻屏上。
        resetCapture();
        panel.value = '';
        showNotice(mode.value === 'video' ? '框选需要录制的区域' : '框选需要截取的区域');
      }
      function closePanel() {
        mode.value = 'shot';
        panel.value = '';
      }
      function openRecordingLibrary() {
        panel.value = 'recordings';
      }
      function applyInputSettings(patch) {
        if (!patch) return;
        if (typeof patch.recordingShowMouse === 'boolean') prefs.recordingShowMouse = patch.recordingShowMouse;
        if (patch.recordingMouseEffect === 'circle' || patch.recordingMouseEffect === 'ripple') {
          prefs.recordingMouseEffect = patch.recordingMouseEffect;
        }
        if (typeof patch.recordingShowKeys === 'boolean') prefs.recordingShowKeys = patch.recordingShowKeys;
        if (['source', '4k', '2k', '1080p'].includes(patch.recordingResolution)) prefs.recordingResolution = patch.recordingResolution;
        if ([30, 60, 120].includes(Number(patch.recordingFps))) prefs.recordingFps = Number(patch.recordingFps);
        if (['standard', 'high', 'ultra'].includes(patch.recordingQuality)) prefs.recordingQuality = patch.recordingQuality;
      }
      function recordAgain() {
        mode.value = 'video';
        panel.value = 'video';
      }
      async function editDocument(data) {
        try {
          originalSize.value = false;
          documentMode.value = true;
          editingPin.value = Boolean(data.pinId);
          assistant.fullscreenAllowed = assistant.includeFullscreen = false;
          await applyShotImage(data.layers || data);
          selection.value = { ...bounds.value };
          annotations.value = data.layers?.items || [];
          numberValue.value = annotations.value.reduce((n, item) => Math.max(n, item.number || 0), 0);
          closePanel();
          redraw();
        } catch {
          closePanel();
          documentMode.value = false;
          showNotice('无法打开图片，请重新选择');
        }
      }
      const mode = ref('shot');
      const panel = ref('');
      const documentMode = ref(false);
      const originalSize = ref(false);
      const canZoom = computed(() => documentMode.value && (
        display.width > display.bounds.width - 48 || display.height > display.bounds.height - 176
      ));
      const toolbar = ref(null);
      const barHeight = ref(TOOLBAR_ESTIMATE_HEIGHT);
      const stageStyle = computed(() => {
        if (!documentMode.value) return {};
        return {
          width: display.width / scaleValue.value + 'px',
          height: display.height / scaleValue.value + 'px',
        };
      });
      function chooseMode(id) {
        if (id === 'cancel') return cancel();
        if (['scroll', 'video'].includes(id) && annotations.value.length) {
          showNotice('采集需要实时画面，请先保存标注或撤销标注');
          return;
        }
        mode.value = id;
        if (id === 'steps') return openSteps();
        panel.value = id === 'shot' || (id === 'scroll' && !selection.value) ? '' : id;
        if (id === 'scroll' && !selection.value) showNotice('框选需要滚动的区域');
      }
      const paint = ref(null);
      const overlay = ref(null);
      const textInput = ref(null);
      const ready = ref(false);
      const busy = ref(false);
      const capturing = ref(false);
      const hasImage = ref(false);
      const selection = ref(null);
      const hoverRect = ref(null);
      const hoverTitle = ref('');
      const cropPreview = ref(null);
      const tool = ref('select');
      const annotations = ref([]);
      // 当前选中的标注：选中后可以拖动、拉手柄缩放或删除；null 表示没有选中。
      const activeItem = ref(null);
      const undoStack = ref([]);
      const redoStack = ref([]);
      const numberValue = ref(0);
      const notice = ref('');
      const cursorName = ref('crosshair');
      const textEditor = reactive({
        active: false,
        x: 0,
        y: 0,
        value: '',
        color: '#f2483a',
        background: 'transparent',
        size: 20,
      });
      // 文字识别：请求序号用于丢弃过期结果，dirty 表示识别后画面被改过。
      const ocr = reactive({
        open: false,
        running: false,
        text: '',
        lang: '',
        langLabel: '',
        lines: 0,
        durationMs: 0,
        error: '',
        dirty: false,
        requestId: 0,
      });
      // “看一看”：只保存当前截图会话的分析结果和候选动作，结束截图即丢弃。
      const assistant = reactive({
        open: false,
        running: false,
        summary: '',
        confidence: 0,
        conflicts: [],
        evidence: [],
        actions: [],
        error: '',
        dirty: false,
        requestId: 0,
        includeFullscreen: true,
        fullscreenAllowed: true,
        ballMotionLevel: null,
        fullscreenUsed: false,
        visionUsed: false,
        applyingId: '',
        signature: '',
      });
      const display = reactive({
        id: '',
        bounds: { x: 0, y: 0, width: 0, height: 0 },
        width: 0,
        height: 0,
      });
      const prefs = reactive({
        color: '#f2483a',
        lineWidth: 3,
        mosaicSize: 12,
        recordingSegmentMinutes: 0,
        recordingShowMouse: false,
        recordingMouseEffect: 'ripple',
        recordingShowKeys: false,
        recordingResolution: 'source',
        recordingFps: 30,
        recordingQuality: 'standard',
      });
      const currentColor = ref(prefs.color);
      const currentWidth = ref(prefs.lineWidth);
      const currentMosaic = ref(prefs.mosaicSize);

      let ctx = null;
      let overlayCtx = null;
      let image = null;
      let imageUrl = '';
      let drag = null;
      let windowPress = null;
      // 最后一次指针位置（物理像素），键盘触发文字工具时用来决定输入框落点。
      let lastPoint = null;
      // 文字框的拖动 / 缩放状态：移动改位置，缩放改字号。
      let textDrag = null;
      // 本次截图内记住最近一次文字样式；第一次仍用默认的红字、透明底色。
      const textStyle = { color: '#f2483a', background: 'transparent', size: 0 };
      // 第一次选中标注时提示一次“可拖动 / 拉手柄缩放”，之后不再打扰。
      let adjustHintShown = false;
      let drawRaf = 0;
      let noticeTimer = 0;
      let alive = true;
      let offShotAction = null;
      let offShotHover = null;

      // 屏幕物理像素与 CSS 像素的比例。
      const scaleValue = computed(() => {
        if (documentMode.value) {
          if (originalSize.value) return 1; // 逐像素编辑超长图片，视口可滚动。
          return Math.max(display.width / (display.bounds.width - 48),
            display.height / Math.max(100, display.bounds.height - 176), window.devicePixelRatio || 1);
        }
        if (display.bounds.width > 0) return display.width / display.bounds.width;
        return 1;
      });
      const bounds = computed(() => ({
        x: 0,
        y: 0,
        width: display.width,
        height: display.height,
      }));
      const tools = TOOLS;
      const colors = COLORS;
      const widths = WIDTHS;
      const mosaicSizes = MOSAIC_SIZES;
      const handles = HANDLES;
      const toolbarVisible = computed(
        () =>
          ready.value &&
          hasImage.value &&
          Boolean(selection.value) &&
          !capturing.value
      );
      const showColors = computed(() =>
        ['rect', 'ellipse', 'arrow', 'line', 'pen', 'highlight', 'number'].includes(tool.value)
      );
      const showStroke = computed(() =>
        ['rect', 'ellipse', 'arrow', 'line', 'pen', 'highlight'].includes(tool.value)
      );
      const canUndo = computed(() => undoStack.value.length > 0);
      const canRedo = computed(() => redoStack.value.length > 0);
      const sizeLabel = computed(() => {
        if (!selection.value) return '';
        return (
          Math.round(selection.value.width) +
          ' × ' +
          Math.round(selection.value.height)
        );
      });
      // 文字输入框按内容宽度伸展：用画布量出同字号文本宽度，避免打字时文字被截。
      let measureCtx = null;
      function measureTextWidth(text, fontSize) {
        if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
        if (!measureCtx) return (text || '').length * fontSize * 0.6;
        measureCtx.font =
          '600 ' + fontSize + 'px "Microsoft YaHei", "PingFang SC", "Segoe UI", sans-serif';
        return measureCtx.measureText(text || '').width;
      }

      const textInputWidth = computed(() => {
        const scale = scaleValue.value || 1;
        const fontCss = textEditor.size / scale;
        const measured = measureTextWidth(textEditor.value, textEditor.size) / scale;
        const min = Math.max(64, fontCss * 4);
        const max = Math.max(min, Math.min(display.bounds.width - 32, 560));
        return Math.min(max, Math.max(min, measured + 4)) + 'px';
      });
      // 识别结果摘要：语言、行数与耗时。
      const ocrMeta = computed(() => {
        if (!ocr.open) return '';
        const parts = [];
        if (ocr.langLabel) parts.push(ocr.langLabel);
        if (ocr.lines > 0) parts.push(ocr.lines + ' 行');
        if (ocr.durationMs > 0) parts.push((ocr.durationMs / 1000).toFixed(1) + ' 秒');
        return parts.join(' · ');
      });
      const assistantHasMosaic = computed(() =>
        annotations.value.some((item) => item && item.type === 'mosaic')
      );
      const assistantMeta = computed(() => {
        if (!assistant.open) return '';
        const parts = [];
        if (assistant.visionUsed) parts.push('视觉模型');
        else parts.push('OCR + 标注');
        if (assistant.fullscreenUsed) parts.push('含全屏上下文');
        if (assistant.confidence > 0) {
          parts.push('置信度 ' + Math.round(assistant.confidence * 100) + '%');
        }
        return parts.join(' · ');
      });

      function frameStyleFor(rect) {
        if (!rect) return {};
        const scale = scaleValue.value;
        return {
          left: rect.x / scale + 'px',
          top: rect.y / scale + 'px',
          width: rect.width / scale + 'px',
          height: rect.height / scale + 'px',
        };
      }

      const frameStyle = computed(() => frameStyleFor(selection.value));
      const hoverFrameStyle = computed(() => frameStyleFor(hoverRect.value));
      const hoverLabelStyle = computed(() => labelStyleFor(hoverRect.value));

      // 窗口标签优先放在预览区域上方，贴边时放进区域内。
      function labelStyleFor(rect) {
        if (!rect) return {};
        const scale = scaleValue.value;
        const winWidth = display.bounds.width;
        const maxWidth = Math.min(440, Math.max(160, winWidth - 16));
        const left = Math.max(
          8,
          Math.min(winWidth - maxWidth - 8, rect.x / scale + 8)
        );
        let top = rect.y / scale - 48;
        if (top < 8) top = rect.y / scale + 8;
        return {
          left: left + 'px',
          top: top + 'px',
          maxWidth: maxWidth + 'px',
        };
      }

      const cropPreviewStyle = computed(() => {
        if (!cropPreview.value) return {};
        const sel = cropPreview.value;
        const scale = scaleValue.value;
        return {
          left: sel.x / scale + 'px',
          top: sel.y / scale + 'px',
          width: sel.width / scale + 'px',
          height: sel.height / scale + 'px',
        };
      });

      const sizeStyle = computed(() => {
        if (!selection.value) return {};
        const sel = selection.value;
        const scale = scaleValue.value;
        const winWidth = display.bounds.width;
        const labelWidth = 96;
        const left = Math.max(
          8,
          Math.min(winWidth - labelWidth - 8, sel.x / scale + sel.width / scale - labelWidth)
        );
        let top = sel.y / scale - 30;
        if (top < 8 && !documentMode.value) top = sel.y / scale + 8;
        return { left: left + 'px', top: top + 'px' };
      });

      // 文字框定位：锚点是文字左上角，容器向左上让出背景块的内边距，打字位置与成图一致。
      const textEditorStyle = computed(() => {
        const scale = scaleValue.value;
        const winWidth = documentMode.value ? display.width / scale : display.bounds.width;
        const winHeight = documentMode.value ? display.height / scale : display.bounds.height;
        const padX = (textEditor.size * 0.28) / scale;
        const padY = padX * 0.7;
        const left = Math.max(4, Math.min(winWidth - 80, textEditor.x / scale - padX));
        const top = Math.max(4, Math.min(winHeight - 40, textEditor.y / scale - padY));
        return { left: left + 'px', top: top + 'px' };
      });

      // 文字框本体：内边距、背景色、字色与字号都跟着编辑器状态走，所见即所得。
      const textBoxStyle = computed(() => {
        const scale = scaleValue.value;
        const padX = (textEditor.size * 0.28) / scale;
        const padY = padX * 0.7;
        const transparent = textEditor.background === 'transparent';
        return {
          padding: padY + 'px ' + padX + 'px',
          fontSize: (textEditor.size / scale) + 'px',
          color: textEditor.color,
          background: transparent ? 'transparent' : textEditor.background,
          borderColor: transparent ? 'rgba(154, 139, 255, 0.9)' : 'transparent',
        };
      });

      // 调色板贴着文字框：靠近右 / 下边缘时向内、向上翻转，避免被窗口裁掉。
      const textPaletteStyle = computed(() => {
        const scale = scaleValue.value;
        const winWidth = display.bounds.width;
        const winHeight = display.bounds.height;
        const style = {};
        const origin = paint.value.getBoundingClientRect();
        if (origin.left + textEditor.x / scale + 340 > winWidth) style.right = '0px';
        else style.left = '0px';
        if (origin.top + textEditor.y / scale + 150 > winHeight) style.bottom = 'calc(100% + 8px)';
        else style.top = 'calc(100% + 8px)';
        return style;
      });

      // 工具栏跟着选区走：优先放在选区下方，空间不足时翻到上方。
      const toolbarStyle = computed(() => {
        if (!selection.value) return {};
        const scale = scaleValue.value;
        const winWidth = display.bounds.width;
        const winHeight = display.bounds.height;
        const toolbarWidth = Math.min(564, winWidth - 24);
        const toolbarHeight = barHeight.value;
        if (documentMode.value) {
          return { position: 'fixed', left: (winWidth - toolbarWidth) / 2 + 'px',
            top: Math.max(8, winHeight - toolbarHeight - 18) + 'px', width: toolbarWidth + 'px' };
        }
        const selLeft = selection.value.x / scale;
        const selTop = selection.value.y / scale;
        const selWidth = selection.value.width / scale;
        const selHeight = selection.value.height / scale;
        const selBottom = selTop + selHeight;
        const left = Math.max(
          12,
          Math.min(winWidth - toolbarWidth - 12, selLeft + selWidth / 2 - toolbarWidth / 2)
        );
        let top = selBottom + 10;
        if (top + toolbarHeight > winHeight - 12) top = selTop - toolbarHeight - 10;
        if (top < 12) top = Math.min(winHeight - toolbarHeight - 12, selTop + 12);
        return {
          left: left + 'px',
          top: Math.max(12, top) + 'px',
          width: toolbarWidth + 'px',
        };
      });

      // 识别 / Agent 面板按真实可用槽位落点，始终留在屏幕内并在空间不足时滚动。
      const ocrStyle = computed(() => {
        if (!selection.value) return {};
        const scale = scaleValue.value;
        const winWidth = display.bounds.width;
        const winHeight = display.bounds.height;
        const selTop = selection.value.y / scale;
        const selLeft = selection.value.x / scale;
        const selWidth = selection.value.width / scale;
        const selHeight = selection.value.height / scale;
        const bar = toolbarStyle.value;
        const barTop = parseFloat(bar.top) || 12;
        const barLeft = parseFloat(bar.left) || 12;
        const barWidth = parseFloat(bar.width) || 320;
        const origin = documentMode.value ? paint.value.getBoundingClientRect() : { x: 0, y: 0 };
        const placement = geometry.panelPlacement({
          winWidth,
          winHeight,
          selection: { x: selLeft + origin.x, y: selTop + origin.y, width: selWidth, height: selHeight },
          toolbar: {
            left: barLeft,
            top: barTop,
            width: barWidth,
            height: barHeight.value,
          },
          width: 560,
          maxHeight: 360,
          edge: 12,
          gap: 10,
        });
        if (!placement) return {};
        const style = {
          left: Math.round(placement.left) + 'px',
          width: Math.round(placement.width) + 'px',
          maxHeight: Math.max(1, Math.floor(placement.maxHeight)) + 'px',
        };
        if (placement.anchor === 'bottom') {
          style.bottom = Math.max(0, Math.round(placement.bottom)) + 'px';
        } else {
          style.top = Math.max(0, Math.round(placement.top)) + 'px';
        }
        return style;
      });

      // 八个缩放手柄的位置。
      function handleStyle(handle) {
        if (!selection.value) return {};
        const sel = selection.value;
        const scale = scaleValue.value;
        const x = {
          nw: sel.x,
          n: sel.x + sel.width / 2,
          ne: sel.x + sel.width,
          e: sel.x + sel.width,
          se: sel.x + sel.width,
          s: sel.x + sel.width / 2,
          sw: sel.x,
          w: sel.x,
        }[handle];
        const y = {
          nw: sel.y,
          n: sel.y,
          ne: sel.y,
          e: sel.y + sel.height / 2,
          se: sel.y + sel.height,
          s: sel.y + sel.height,
          sw: sel.y + sel.height,
          w: sel.y + sel.height / 2,
        }[handle];
        return { left: x / scale + 'px', top: y / scale + 'px' };
      }

      const icon = (name) => ICONS[name] || '';

      // 把鼠标位置换算成图片物理像素。
      function pointFrom(event) {
        const canvas = paint.value;
        if (!canvas) return { x: 0, y: 0 };
        const rect = canvas.getBoundingClientRect();
        const ratioX = rect.width ? display.width / rect.width : 1;
        const ratioY = rect.height ? display.height / rect.height : 1;
        return {
          x: (event.clientX - rect.left) * ratioX,
          y: (event.clientY - rect.top) * ratioY,
        };
      }

      // 深拷贝标注列表，用于撤销栈。
      function snapshot() {
        return JSON.stringify(annotations.value);
      }

      // 选区或标注内容签名：选中/取消选中不会改图，不应让分析结果过期。
      function visualSignature() {
        return JSON.stringify({
          selection: selection.value,
          annotations: annotations.value,
        });
      }

      function pushHistory() {
        undoStack.value.push(snapshot());
        if (undoStack.value.length > 60) undoStack.value.shift();
        redoStack.value = [];
      }

      function restoreHistory(payload) {
        annotations.value = JSON.parse(payload);
        // 撤销 / 重做会整份替换标注列表，旧的对象引用不再属于画面，直接取消选中。
        activeItem.value = null;
        scheduleRedraw();
      }

      function undo() {
        if (!undoStack.value.length) return;
        redoStack.value.push(snapshot());
        restoreHistory(undoStack.value.pop());
      }

      function redo() {
        if (!redoStack.value.length) return;
        undoStack.value.push(snapshot());
        restoreHistory(redoStack.value.pop());
      }

      // 把矩形两点整理成左上角 + 宽高。
      function rectOf(item) {
        const x = Math.min(item.x1, item.x2);
        const y = Math.min(item.y1, item.y2);
        return {
          x,
          y,
          width: Math.abs(item.x2 - item.x1),
          height: Math.abs(item.y2 - item.y1),
        };
      }

      // 重绘画布：只把抓到的画面画在选区内，选区外保持透明以透出实时桌面。
      function redraw() {
        drawRaf = 0;
        if (!alive || !ctx) return;
        if (
          assistant.open &&
          !assistant.running &&
          assistant.signature &&
          assistant.signature !== visualSignature()
        ) {
          assistantContextChanged();
        }
        ctx.clearRect(0, 0, display.width, display.height);
        if (!image || !selection.value) {
          drawActiveOverlay();
          return;
        }
        drawSelection(annotations.value);
        drawActiveOverlay();
      }

      function drawSelection(items) {
        const sel = selection.value;
        ctx.save();
        ctx.beginPath();
        ctx.rect(sel.x, sel.y, sel.width, sel.height);
        ctx.clip();
        ctx.clearRect(sel.x, sel.y, sel.width, sel.height);
        ctx.drawImage(image, 0, 0, display.width, display.height);
        for (const item of items) paintItem(item);
        ctx.restore();
      }

      // 画布尺寸跟着抓到的整屏帧走；overlay 只画选中标注的框和手柄，不进入导出图。
      function resizeCanvases(width, height) {
        const canvas = paint.value;
        if (!canvas) return;
        canvas.width = width;
        canvas.height = height;
        ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        const layer = overlay.value;
        if (!layer) return;
        layer.width = width;
        layer.height = height;
        overlayCtx = layer.getContext('2d');
      }

      // 选中 / 取消选中一条标注。
      function selectAnnotation(item) {
        if (activeItem.value === item) return;
        activeItem.value = item || null;
        if (item && !adjustHintShown) {
          adjustHintShown = true;
          showNotice('拖动移动 · 拖手柄拉长 / 拉宽 · Delete 删除');
        }
        redraw();
      }

      // 标注包围盒，绘制选择框与拖动边界共用。
      function itemRect(item) {
        return geometry.annotationRect(item, measureTextWidth);
      }

      // 选中标注的虚线框与手柄：线类画两端圆点，其余画方形缩放点。
      function drawActiveOverlay() {
        if (!overlayCtx) return;
        overlayCtx.clearRect(0, 0, display.width, display.height);
        const item = activeItem.value;
        if (!item) return;
        const scale = scaleValue.value || 1;
        const rect = itemRect(item);
        overlayCtx.save();
        overlayCtx.strokeStyle = 'rgba(154, 139, 255, 0.96)';
        overlayCtx.lineWidth = Math.max(1, scale);
        overlayCtx.setLineDash([5 * scale, 4 * scale]);
        overlayCtx.strokeRect(
          rect.x - 2 * scale,
          rect.y - 2 * scale,
          rect.width + 4 * scale,
          rect.height + 4 * scale
        );
        overlayCtx.setLineDash([]);
        for (const handle of geometry.annotationHandles(item)) {
          const point = geometry.annotationHandlePoint(item, handle, measureTextWidth);
          if (handle === 'p1' || handle === 'p2') {
            overlayCtx.beginPath();
            overlayCtx.arc(point.x, point.y, 5 * scale, 0, Math.PI * 2);
            overlayCtx.fillStyle = '#ffffff';
            overlayCtx.fill();
            overlayCtx.strokeStyle = '#6f5ff0';
            overlayCtx.lineWidth = Math.max(1, 1.6 * scale);
            overlayCtx.stroke();
            continue;
          }
          const size = 8 * scale;
          overlayCtx.fillStyle = '#ffffff';
          overlayCtx.fillRect(point.x - size / 2, point.y - size / 2, size, size);
          overlayCtx.strokeStyle = 'rgba(20, 22, 30, 0.62)';
          overlayCtx.lineWidth = Math.max(1, scale);
          overlayCtx.strokeRect(point.x - size / 2, point.y - size / 2, size, size);
        }
        overlayCtx.restore();
      }

      // 在标注列表里从最上层往下找命中的一条。
      function annotationAt(point) {
        const tolerance = 6 * scaleValue.value;
        const list = annotations.value;
        for (let index = list.length - 1; index >= 0; index -= 1) {
          if (geometry.hitAnnotation(list[index], point, tolerance, measureTextWidth)) {
            return list[index];
          }
        }
        return null;
      }

      // 删除当前选中的标注。
      function removeActiveItem() {
        const item = activeItem.value;
        if (!item) return;
        const index = annotations.value.indexOf(item);
        activeItem.value = null;
        if (index < 0) {
          scheduleRedraw();
          return;
        }
        pushHistory();
        annotations.value.splice(index, 1);
        scheduleRedraw();
      }

      // 方向键微调选中标注：和拖动一样夹在选区内，越界方向自动截断。
      function nudgeActiveItem(dx, dy) {
        const item = activeItem.value;
        const sel = selection.value;
        if (!item || !sel) return;
        const rect = itemRect(item);
        const minDx = sel.x - rect.x;
        const maxDx = sel.x + sel.width - (rect.x + rect.width);
        const minDy = sel.y - rect.y;
        const maxDy = sel.y + sel.height - (rect.y + rect.height);
        const stepX = minDx > maxDx ? 0 : Math.min(maxDx, Math.max(minDx, dx));
        const stepY = minDy > maxDy ? 0 : Math.min(maxDy, Math.max(minDy, dy));
        if (!stepX && !stepY) return;
        pushHistory();
        geometry.translateAnnotation(item, item, stepX, stepY);
        scheduleRedraw();
      }

      function scheduleRedraw() {
        if (drawRaf) return;
        // 识别结果只对识别时的画面有效；选区缩放、标注改动后提示重新识别。
        if (ocr.open && ocr.text) ocr.dirty = true;
        drawRaf = requestAnimationFrame(redraw);
      }

      // 绘制单条标注。
      function paintItem(item) {
        const color = item.color || COLORS[0];
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        if (item.type === 'rect') {
          const rect = rectOf(item);
          ctx.lineWidth = item.width;
          ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
        } else if (item.type === 'ellipse') {
          const rect = rectOf(item);
          ctx.lineWidth = item.width;
          ctx.beginPath();
          ctx.ellipse(
            rect.x + rect.width / 2,
            rect.y + rect.height / 2,
            Math.max(1, rect.width / 2),
            Math.max(1, rect.height / 2),
            0,
            0,
            Math.PI * 2
          );
          ctx.stroke();
        } else if (item.type === 'line') {
          ctx.lineWidth = item.width;
          ctx.beginPath();
          ctx.moveTo(item.x1, item.y1);
          ctx.lineTo(item.x2, item.y2);
          ctx.stroke();
        } else if (item.type === 'arrow') {
          ctx.lineWidth = item.width;
          ctx.beginPath();
          ctx.moveTo(item.x1, item.y1);
          ctx.lineTo(item.x2, item.y2);
          ctx.stroke();
          const angle = Math.atan2(item.y2 - item.y1, item.x2 - item.x1);
          const head = Math.max(10, item.width * 4.2);
          ctx.beginPath();
          ctx.moveTo(item.x2, item.y2);
          ctx.lineTo(
            item.x2 - head * Math.cos(angle - Math.PI / 7),
            item.y2 - head * Math.sin(angle - Math.PI / 7)
          );
          ctx.moveTo(item.x2, item.y2);
          ctx.lineTo(
            item.x2 - head * Math.cos(angle + Math.PI / 7),
            item.y2 - head * Math.sin(angle + Math.PI / 7)
          );
          ctx.stroke();
        } else if (item.type === 'pen') {
          ctx.lineWidth = item.width;
          const points = item.points || [];
          if (points.length > 1) {
            ctx.beginPath();
            ctx.moveTo(points[0].x, points[0].y);
            for (let index = 1; index < points.length; index += 1) {
              ctx.lineTo(points[index].x, points[index].y);
            }
            ctx.stroke();
          }
        } else if (item.type === 'highlight') {
          ctx.globalAlpha = 0.34;
          ctx.lineWidth = item.width * 3.2;
          ctx.beginPath();
          ctx.moveTo(item.x1, item.y1);
          ctx.lineTo(item.x2, item.y2);
          ctx.stroke();
        } else if (item.type === 'text') {
          const size = item.size || 20;
          const padding = size * 0.28;
          ctx.font =
            '600 ' + size + 'px "Microsoft YaHei", "PingFang SC", "Segoe UI", sans-serif';
          ctx.textBaseline = 'top';
          const width = ctx.measureText(item.text).width + padding * 2;
          const height = size * 1.35 + padding;
          // 底色为「透明」时不画底块；有底色时底块按内边距向文字四周扩一圈。
          if (item.background && item.background !== 'transparent') {
            fillRoundRect(
              item.x - padding,
              item.y - padding * 0.7,
              width,
              height,
              Math.min(8, size * 0.3),
              item.background
            );
          }
          ctx.fillStyle = item.color || '#f2483a';
          ctx.fillText(item.text, item.x, item.y);
        } else if (item.type === 'number') {
          ctx.beginPath();
          ctx.arc(item.x, item.y, item.size / 2, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.font = '700 ' + Math.round(item.size * 0.56) + 'px "Segoe UI", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(item.number), item.x, item.y + 1);
        } else if (item.type === 'mosaic') {
          paintMosaic(item);
        }
        ctx.restore();
      }

      // 圆角矩形填充。
      function fillRoundRect(x, y, width, height, radius, color) {
        const r = Math.min(radius, height / 2, width / 2);
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + width - r, y);
        ctx.arcTo(x + width, y, x + width, y + r, r);
        ctx.lineTo(x + width, y + height - r);
        ctx.arcTo(x + width, y + height, x + width - r, y + height, r);
        ctx.lineTo(x + r, y + height);
        ctx.arcTo(x, y + height, x, y + height - r, r);
        ctx.lineTo(x, y + r);
        ctx.arcTo(x, y, x + r, y, r);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
      }

      // 马赛克：把当前画面按格子缩小再放大，保留其它标注的叠加顺序。
      function paintMosaic(item) {
        const rect = rectOf(item);
        if (rect.width < 2 || rect.height < 2) return;
        const cell = Math.max(3, item.cell);
        const cols = Math.max(1, Math.round(rect.width / cell));
        const rows = Math.max(1, Math.round(rect.height / cell));
        const temp = document.createElement('canvas');
        temp.width = cols;
        temp.height = rows;
        const tempCtx = temp.getContext('2d');
        tempCtx.imageSmoothingEnabled = false;
        tempCtx.drawImage(
          paint.value,
          rect.x,
          rect.y,
          rect.width,
          rect.height,
          0,
          0,
          cols,
          rows
        );
        ctx.save();
        ctx.beginPath();
        ctx.rect(rect.x, rect.y, rect.width, rect.height);
        ctx.clip();
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(temp, 0, 0, cols, rows, rect.x, rect.y, rect.width, rect.height);
        ctx.restore();
      }

      // 显示一次短暂提示。
      function showNotice(text) {
        notice.value = text;
        clearTimeout(noticeTimer);
        noticeTimer = setTimeout(() => {
          notice.value = '';
        }, 1800);
      }

      // 切换标注工具；裁剪需要先在选区里拖出新范围。
      function pickTool(id) {
        // 换工具视为开始新的操作，先放下之前选中的标注。
        if (tool.value !== id && activeItem.value) selectAnnotation(null);
        tool.value = id;
        cursorName.value = id === 'select' ? 'default' : 'crosshair';
        if (id === 'crop') showNotice('在选区内拖出要保留的范围');
        // 用快捷键切换时光标没动，也要立刻换成对应光标。
        if (lastPoint) updateCursor(lastPoint);
      }

      // 键盘单键切换工具：文字工具直接弹出输入框，按完 T 就能打字。
      function pickToolByKey(id) {
        if (id === 'text') {
          pickTool('text');
          openTextEditor(textAnchorPoint());
          return;
        }
        pickTool(id);
      }

      // 文字标注的落点：光标在选区内就用光标位置，否则放在选区中心，避免看不见输入框。
      function textAnchorPoint() {
        const sel = selection.value;
        if (!sel) return { x: 0, y: 0 };
        const scale = scaleValue.value;
        const inset = 6 * scale;
        if (lastPoint && geometry.contains(sel, lastPoint)) {
          return {
            x: Math.min(sel.x + sel.width - inset, Math.max(sel.x + inset, lastPoint.x)),
            y: Math.min(sel.y + sel.height - inset, Math.max(sel.y + inset, lastPoint.y)),
          };
        }
        return {
          x: sel.x + Math.max(inset, sel.width / 2 - 30 * scale),
          y: sel.y + Math.max(inset, sel.height / 2 - 14 * scale),
        };
      }

      // 打开文字输入框：默认红字、透明底色；沿用本次截图里上次调过的文字样式。
      function openTextEditor(point) {
        selectAnnotation(null);
        textEditor.active = true;
        textEditor.x = point.x;
        textEditor.y = point.y;
        textEditor.value = '';
        textEditor.color = textStyle.color;
        textEditor.background = textStyle.background;
        textEditor.size = textStyle.size || 20 * scaleValue.value;
        textDrag = null;
        nextTick(() => {
          if (textInput.value) textInput.value.focus();
        });
      }

      // 提交文字标注：位置、字色、底色与字号都按编辑框里的最终状态落到画布。
      function commitText() {
        if (!textEditor.active) return;
        const value = String(textEditor.value || '').trim();
        const item = {
          type: 'text',
          x: textEditor.x,
          y: textEditor.y,
          text: value.slice(0, 120),
          color: textEditor.color,
          background: textEditor.background,
          size: textEditor.size,
        };
        textEditor.active = false;
        textEditor.value = '';
        textDrag = null;
        if (!value) return;
        textStyle.color = item.color;
        textStyle.background = item.background;
        textStyle.size = item.size;
        pushHistory();
        annotations.value.push(item);
        // 提交后保持选中，方便马上拖动位置或拉手柄改字号。
        selectAnnotation(annotations.value[annotations.value.length - 1]);
      }

      // 拖动文字框改位置；右下角手柄另走 onTextResizeStart 改字号。
      function onTextPointerDown(event) {
        if (event.button !== 0) return;
        // 阻止 mousedown 默认聚焦，否则输入框刚出现就会被 blur 提交掉。
        event.preventDefault();
        textDrag = {
          mode: 'move',
          startX: event.clientX,
          startY: event.clientY,
          originX: textEditor.x,
          originY: textEditor.y,
        };
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // 指针捕获失败时仍能收到框内的 pointermove。
        }
      }

      function onTextPointerMove(event) {
        if (!textDrag) return;
        const scale = scaleValue.value;
        if (textDrag.mode === 'resize') {
          const delta =
            ((event.clientX - textDrag.startX) + (event.clientY - textDrag.startY)) * scale * 0.5;
          textEditor.size = Math.max(10 * scale, Math.min(160 * scale, textDrag.size + delta));
          return;
        }
        const sel = selection.value;
        if (!sel) return;
        const nextX = textDrag.originX + (event.clientX - textDrag.startX) * scale;
        const nextY = textDrag.originY + (event.clientY - textDrag.startY) * scale;
        textEditor.x = Math.min(sel.x + sel.width, Math.max(sel.x, nextX));
        textEditor.y = Math.min(sel.y + sel.height, Math.max(sel.y, nextY));
      }

      function onTextPointerUp() {
        textDrag = null;
      }

      // 右下角手柄：按下后拖动按比例改字号，字号夹在 10–160 物理像素之间。
      function onTextResizeStart(event) {
        if (event.button !== 0) return;
        event.preventDefault();
        textDrag = {
          mode: 'resize',
          startX: event.clientX,
          startY: event.clientY,
          size: textEditor.size,
        };
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // 捕获失败不影响拖动，只是移动过快时可能丢事件。
        }
      }

      function setTextColor(color) {
        textEditor.color = color;
      }

      function setTextBackground(color) {
        textEditor.background = color;
      }

      // 文字输入框键盘：Enter 提交，Esc 取消，避免输入法组合态误提交。
      function onTextKey(event) {
        if (event.isComposing) return;
        if (event.key === 'Enter') {
          event.preventDefault();
          commitText();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          textEditor.active = false;
          textEditor.value = '';
          textDrag = null;
        }
      }

      // 摆放序号。
      function addNumber(point) {
        numberValue.value += 1;
        pushHistory();
        annotations.value.push({
          type: 'number',
          x: point.x,
          y: point.y,
          number: numberValue.value,
          color: currentColor.value,
          size: 28 * scaleValue.value,
        });
        selectAnnotation(annotations.value[annotations.value.length - 1]);
      }

      // 记录标注移动 / 缩放的起点：base 是按下瞬间的快照，每帧都从它重算，避免累积误差。
      function beginItemMove(item, point) {
        drag = {
          mode: 'item-move',
          item,
          base: JSON.parse(JSON.stringify(item)),
          from: itemRect(item),
          start: point,
          dx: 0,
          dy: 0,
          historyPushed: false,
        };
      }

      function beginItemResize(item, handle, point) {
        drag = {
          mode: 'item-resize',
          item,
          handle,
          base: JSON.parse(JSON.stringify(item)),
          from: itemRect(item),
          start: point,
          target: itemRect(item),
          last: point,
          historyPushed: false,
        };
      }

      // 标注真的动了才记一步撤销：单击选中、按下不动都不会污染撤销栈。
      function markItemHistory(hit) {
        if (hit.historyPushed) return;
        hit.historyPushed = true;
        pushHistory();
      }

      // 拖动标注本体：包围盒夹在选区内，避免拖出裁剪范围后看不见。
      function applyItemMove(hit, point) {
        const sel = selection.value;
        if (!sel) return;
        const from = hit.from;
        const minDx = sel.x - from.x;
        const maxDx = sel.x + sel.width - (from.x + from.width);
        const minDy = sel.y - from.y;
        const maxDy = sel.y + sel.height - (from.y + from.height);
        let dx = point.x - hit.start.x;
        let dy = point.y - hit.start.y;
        dx = minDx > maxDx ? 0 : Math.min(maxDx, Math.max(minDx, dx));
        dy = minDy > maxDy ? 0 : Math.min(maxDy, Math.max(minDy, dy));
        if (dx === hit.dx && dy === hit.dy) return;
        markItemHistory(hit);
        geometry.translateAnnotation(hit.item, hit.base, dx, dy);
        hit.dx = dx;
        hit.dy = dy;
        scheduleRedraw();
      }

      // 拖手柄缩放标注：线类只改端点，其余把原包围盒映射到新包围盒（可单向拉长 / 拉宽）。
      function applyItemResize(hit, point) {
        const sel = selection.value;
        if (!sel) return;
        const scale = scaleValue.value || 1;
        const target = {
          x: Math.min(sel.x + sel.width, Math.max(sel.x, point.x)),
          y: Math.min(sel.y + sel.height, Math.max(sel.y, point.y)),
        };
        if (hit.handle === 'p1' || hit.handle === 'p2') {
          const last = hit.last;
          if (last && Math.abs(last.x - target.x) < 0.01 && Math.abs(last.y - target.y) < 0.01) {
            return;
          }
          hit.last = target;
          markItemHistory(hit);
          geometry.moveAnnotationEndpoint(hit.item, hit.base, hit.handle, target);
          scheduleRedraw();
          return;
        }
        const next = geometry.resizeSelection(hit.from, hit.handle, target, sel, 6 * scale);
        const prev = hit.target;
        if (
          prev &&
          Math.abs(prev.x - next.x) < 0.01 &&
          Math.abs(prev.y - next.y) < 0.01 &&
          Math.abs(prev.width - next.width) < 0.01 &&
          Math.abs(prev.height - next.height) < 0.01
        ) {
          return;
        }
        hit.target = next;
        markItemHistory(hit);
        geometry.resizeAnnotation(
          hit.item,
          hit.base,
          hit.handle,
          hit.from,
          next,
          measureTextWidth
        );
        scheduleRedraw();
      }

      // 标注手柄对应的光标：端点用十字，其余复用八个方向。
      function annotationCursor(handle) {
        if (handle === 'p1' || handle === 'p2') return 'crosshair';
        return RESIZE_CURSORS[handle] || 'move';
      }

      // 根据鼠标位置给出光标样式。
      function updateCursor(point) {
        if (!selection.value) {
          cursorName.value = hoverRect.value ? 'pointer' : 'crosshair';
          return;
        }
        const scale = scaleValue.value;
        const active = activeItem.value;
        if (active) {
          const activeHandle = geometry.hitAnnotationHandle(
            active,
            point,
            12 * scale,
            measureTextWidth
          );
          if (activeHandle) {
            cursorName.value = annotationCursor(activeHandle);
            return;
          }
          if (geometry.hitAnnotation(active, point, 6 * scale, measureTextWidth)) {
            cursorName.value = 'move';
            return;
          }
        }
        const handle = geometry.hitHandle(selection.value, point, 11 * scale);
        if (handle) {
          cursorName.value = RESIZE_CURSORS[handle] || 'crosshair';
          return;
        }
        if (geometry.contains(selection.value, point)) {
          if (tool.value === 'select') cursorName.value = 'move';
          else if (tool.value === 'text') cursorName.value = 'text';
          else if (tool.value === 'crop') cursorName.value = 'crosshair';
          else cursorName.value = 'crosshair';
          return;
        }
        cursorName.value = tool.value === 'select' ? 'crosshair' : 'not-allowed';
      }

      // 按下：开始选区、缩放、移动、选中标注或绘制新标注。
      function onPointerDown(event) {
        if (!ready.value || busy.value || capturing.value || event.button !== 0) return;
        if (textEditor.active) {
          commitText();
          return;
        }
        const point = pointFrom(event);
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // 指针捕获失败时仍可依赖文档级事件。
        }

        if (!selection.value) {
          // 有窗口预览时，按下后不移动视为“单击截取窗口”，移动则转为手动框选。
          windowPress =
            hoverRect.value && !hasImage.value
              ? { rect: { ...hoverRect.value }, start: point, moved: false }
              : null;
          drag = { mode: 'select', start: point };
          return;
        }

        const scale = scaleValue.value;
        const active = activeItem.value;
        if (active) {
          // 选中标注的手柄与本体优先，手柄伸到选区外也能继续拉。
          const activeHandle = geometry.hitAnnotationHandle(
            active,
            point,
            12 * scale,
            measureTextWidth
          );
          if (activeHandle) {
            beginItemResize(active, activeHandle, point);
            return;
          }
          if (geometry.hitAnnotation(active, point, 6 * scale, measureTextWidth)) {
            beginItemMove(active, point);
            return;
          }
          // 点在选中标注之外：取消选中，继续走当前工具的原有逻辑。
          selectAnnotation(null);
        }

        const handle = geometry.hitHandle(selection.value, point, 11 * scale);
        if (handle) {
          drag = { mode: 'resize', handle, origin: { ...selection.value } };
          return;
        }

        if (geometry.contains(selection.value, point)) {
          if (tool.value === 'select') {
            // 选择工具先找标注：点到标注就选中并拖动，点空白才移动整个选区。
            const hit = annotationAt(point);
            if (hit) {
              selectAnnotation(hit);
              beginItemMove(hit, point);
              return;
            }
            drag = { mode: 'move', start: point, origin: { ...selection.value } };
            return;
          }
          if (tool.value === 'text') {
            // 取消默认的 mousedown 聚焦：否则输入框刚出现就被 stage 抢走焦点、blur 后立即提交消失。
            event.preventDefault();
            openTextEditor(point);
            return;
          }
          if (tool.value === 'number') {
            addNumber(point);
            return;
          }
          if (tool.value === 'crop') {
            drag = { mode: 'crop', start: point };
            cropPreview.value = null;
            return;
          }
          if (['rect', 'ellipse', 'arrow', 'line', 'pen', 'highlight', 'mosaic'].includes(tool.value)) {
            startDrawing(tool.value, point);
            return;
          }
        }

        // 选区外：只有选择工具会重新拉一块选区（已抓取过则回到实时选区）。
        if (tool.value === 'select' && !documentMode.value) {
          resetCapture();
          drag = { mode: 'select', start: point };
        }
      }

      // 清空本次捕获与标注，回到实时选区（重新拖选会重新抓屏）。
      function resetCapture() {
        closeOcr();
        closeAssistant();
        selection.value = null;
        hoverRect.value = null;
        hoverTitle.value = '';
        windowPress = null;
        annotations.value = [];
        undoStack.value = [];
        redoStack.value = [];
        cropPreview.value = null;
        numberValue.value = 0;
        textEditor.active = false;
        textDrag = null;
        activeItem.value = null;
        adjustHintShown = false;
        image = null;
        hasImage.value = false;
        if (imageUrl) {
          URL.revokeObjectURL(imageUrl);
          imageUrl = '';
        }
        const canvas = paint.value;
        if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
        if (overlayCtx) overlayCtx.clearRect(0, 0, display.width, display.height);
        tool.value = 'select';
        cursorName.value = 'crosshair';
      }

      // 开始一项标注的拖拽。
      function startDrawing(kind, point) {
        pushHistory();
        const base = {
          type: kind,
          color: currentColor.value,
          width: currentWidth.value * scaleValue.value,
          x1: point.x,
          y1: point.y,
          x2: point.x,
          y2: point.y,
        };
        if (kind === 'pen') {
          base.points = [{ x: point.x, y: point.y }];
        }
        if (kind === 'mosaic') {
          base.cell = currentMosaic.value * scaleValue.value;
        }
        annotations.value.push(base);
        drag = { mode: 'draw', kind, item: base, start: point };
        redraw();
      }

      // 移动：更新选区或正在绘制的标注。
      function onPointerMove(event) {
        if (!ready.value) return;
        const point = pointFrom(event);
        lastPoint = point;
        if (!drag) {
          updateCursor(point);
          return;
        }
        if (drag.mode === 'item-move') {
          applyItemMove(drag, point);
          return;
        }
        if (drag.mode === 'item-resize') {
          applyItemResize(drag, point);
          return;
        }
        if (drag.mode === 'select') {
          // 拖动超过阈值就切换成手动框选，隐藏窗口预览。
          if (
            windowPress &&
            !windowPress.moved &&
            Math.hypot(
              point.x - windowPress.start.x,
              point.y - windowPress.start.y
            ) >
              6 * scaleValue.value
          ) {
            windowPress.moved = true;
            hoverRect.value = null;
            hoverTitle.value = '';
          }
          const rect = geometry.normalizeSelection(
            drag.start,
            point,
            bounds.value,
            9 * scaleValue.value
          );
          selection.value = rect.width > 2 && rect.height > 2 ? rect : null;
          return;
        }
        if (drag.mode === 'resize') {
          selection.value = geometry.resizeSelection(
            drag.origin,
            drag.handle,
            point,
            bounds.value,
            8 * scaleValue.value
          );
          if (image) scheduleRedraw();
          return;
        }
        if (drag.mode === 'move') {
          selection.value = geometry.moveSelection(
            drag.origin,
            point.x - drag.start.x,
            point.y - drag.start.y,
            bounds.value
          );
          if (image) scheduleRedraw();
          return;
        }
        if (drag.mode === 'crop') {
          cropPreview.value = geometry.intersect(
            selection.value,
            geometry.normalizeSelection(drag.start, point, bounds.value, 0)
          );
          return;
        }
        if (drag.mode === 'draw') {
          const item = drag.item;
          item.x2 = point.x;
          item.y2 = point.y;
          if (drag.kind === 'pen') item.points.push({ x: point.x, y: point.y });
          scheduleRedraw();
        }
      }

      // 抬起：完成选区、缩放、移动或标注。
      function onPointerUp(event) {
        if (!drag) return;
        try {
          if (event && event.currentTarget && event.currentTarget.releasePointerCapture) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
        } catch {
          // 指针捕获可能已经被系统释放。
        }
        const mode = drag.mode;
        const kind = drag.kind;
        const item = drag.item;
        const pressedWindow = windowPress;
        drag = null;
        windowPress = null;
        if (mode === 'item-move' || mode === 'item-resize') {
          scheduleRedraw();
          return;
        }
        if (mode === 'select') {
          // 单击预览窗口：直接以窗口区域完成选区；拖动过则保留手动框选。
          const canceled = Boolean(event && event.type === 'pointercancel');
          if (pressedWindow && !pressedWindow.moved && !canceled) {
            const rect = geometry.intersect(pressedWindow.rect, bounds.value);
            if (rect && rect.width >= 6 && rect.height >= 6) {
              selection.value = rect;
              hoverRect.value = null;
              hoverTitle.value = '';
              numberValue.value = 0;
              tool.value = 'select';
              cursorName.value = 'default';
              chooseRegion();
              return;
            }
          }
          if (!selection.value || selection.value.width < 6 || selection.value.height < 6) {
            selection.value = null;
            return;
          }
          numberValue.value = 0;
          tool.value = 'select';
          cursorName.value = 'default';
          // 还没有画面时，松开鼠标才真正抓取选区。
          if (!hasImage.value) chooseRegion();
          return;
        }
        if (mode === 'crop') {
          const next = cropPreview.value;
          cropPreview.value = null;
          if (next) {
            selection.value = next;
            tool.value = 'select';
            scheduleRedraw();
          }
          return;
        }
        if (mode === 'draw' && item) {
          const rect = rectOf(item);
          const tiny =
            kind === 'pen'
              ? item.points.length < 2
              : rect.width < 4 && rect.height < 4;
          if (tiny) {
            const index = annotations.value.indexOf(item);
            if (index >= 0) annotations.value.splice(index, 1);
            undoStack.value.pop();
            scheduleRedraw();
            return;
          }
          // 刚画完就选中它，不用再切工具就能直接拖动或拉手柄调整。
          selectAnnotation(annotations.value[annotations.value.length - 1] || item);
        }
      }

      // 按当前选区导出 PNG；复制 / 保存 / 贴图与 OCR 共用同一份画面。
      async function exportSelection() {
        const sel = selection.value;
        const width = Math.max(1, Math.round(sel.width));
        const height = Math.max(1, Math.round(sel.height));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const output = canvas.getContext('2d');
        output.drawImage(
          paint.value,
          Math.round(sel.x),
          Math.round(sel.y),
          width,
          height,
          0,
          0,
          width,
          height
        );
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
        if (!blob) throw new Error('export failed');
        const buffer = new Uint8Array(await blob.arrayBuffer());
        const scale = scaleValue.value;
        const anchor = {
          x: Math.round(display.bounds.x + sel.x / scale),
          y: Math.round(display.bounds.y + sel.y / scale),
          width: Math.round(sel.width / scale),
          height: Math.round(sel.height / scale),
        };
        return { buffer, width, height, anchor };
      }

      // 把画布物理坐标里的标注映射为当前导出选区的 0..1 坐标。
      function annotationPayload() {
        const sel = selection.value;
        if (!sel || !sel.width || !sel.height) return [];
        const minUnit = 1 / Math.max(sel.width, sel.height);
        const clampUnit = (value) => Math.max(0, Math.min(1, value));
        const mapPoint = (point) => ({
          x: clampUnit((point.x - sel.x) / sel.width),
          y: clampUnit((point.y - sel.y) / sel.height),
        });
        const result = [];
        for (const item of annotations.value) {
          if (!item || !item.type) continue;
          const rect = itemRect(item);
          if (!rect || rect.width <= 0 || rect.height <= 0) continue;
          if (
            rect.x + rect.width <= sel.x ||
            rect.x >= sel.x + sel.width ||
            rect.y + rect.height <= sel.y ||
            rect.y >= sel.y + sel.height
          ) {
            continue;
          }
          const left = clampUnit((rect.x - sel.x) / sel.width);
          const top = clampUnit((rect.y - sel.y) / sel.height);
          const right = clampUnit((rect.x + rect.width - sel.x) / sel.width);
          const bottom = clampUnit((rect.y + rect.height - sel.y) / sel.height);
          const width = Math.max(right - left, minUnit);
          const height = Math.max(bottom - top, minUnit);
          const normalized = {
            x: Math.min(left, 1 - width),
            y: Math.min(top, 1 - height),
            width: Math.min(width, 1),
            height: Math.min(height, 1),
          };
          const base = {
            type: item.type,
            rect: normalized,
            color: item.color || '',
          };
          if (item.type === 'text') {
            base.text = String(item.text || '').slice(0, 500);
            if (!base.text.trim()) continue;
          } else if (item.type === 'number') {
            base.number = Number(item.number) || 0;
          } else if (item.type === 'arrow' || item.type === 'line' || item.type === 'pen') {
            const points =
              item.type === 'pen'
                ? item.points || []
                : [
                    { x: item.x1, y: item.y1 },
                    { x: item.x2, y: item.y2 },
                  ];
            base.points = points.slice(0, 60).map(mapPoint);
          }
          result.push(base);
        }
        return result;
      }

      // 把模型返回的动作扩展成带草稿的界面对象。
      function createAssistantAction(item) {
        const payload = item && item.payload ? item.payload : {};
        return {
          ...item,
          payload,
          originalPayload: JSON.parse(JSON.stringify(payload)),
          draft: assistantActionDraft(item),
          editing: false,
          applied: false,
          successText: '',
          previewing: false,
          previewError: '',
        };
      }

      // 展开 / 收起写入动作的修改区。
      function toggleAssistantEdit(action) {
        if (!assistantActionEditable(action) || action.applied || assistant.dirty) return;
        action.editing = !action.editing;
        if (
          !action.editing &&
          (action.type === 'create_calendar_event' || action.type === 'set_work_clock')
        ) {
          previewAssistantAction(action);
        }
      }

      // 编辑日历日期/时间后由主进程重算冲突，不执行动作。
      async function previewAssistantAction(action) {
        if (
          !action ||
          !['create_calendar_event', 'set_work_clock'].includes(action.type) ||
          action.applied ||
          typeof api.shotPreviewAction !== 'function'
        ) {
          return;
        }
        const requestId = (Number(action.previewRequestId) || 0) + 1;
        action.previewRequestId = requestId;
        action.previewing = true;
        action.previewError = '';
        let result = null;
        try {
          result = await api.shotPreviewAction({
            actionId: action.id,
            patch: assistantActionPatch(action),
          });
        } catch {
          result = null;
        }
        if (!alive || action.previewRequestId !== requestId) return;
        action.previewing = false;
        if (!result || !result.ok) {
          action.previewError =
            (result && result.message) || '修改后的日程参数不合法，请检查日期和时间';
          return;
        }
        const nextPayload = result.action && result.action.payload ? result.action.payload : {};
        if (action.type === 'create_calendar_event') {
          action.payload.calendarChecked = nextPayload.calendarChecked === true;
          action.payload.conflicts = Array.isArray(nextPayload.conflicts)
            ? nextPayload.conflicts.slice()
            : [];
        } else if (action.type === 'set_work_clock') {
          action.payload.targetNames = Array.isArray(nextPayload.targetNames)
            ? nextPayload.targetNames.slice()
            : [];
        }
      }

      // 显示日程冲突摘要。
      function assistantCalendarConflictText(action) {
        const list =
          action && action.payload && Array.isArray(action.payload.conflicts)
            ? action.payload.conflicts
            : [];
        return list
          .map((item) => `${item.start}${item.end ? '–' + item.end : ''} ${item.title}`)
          .join('；');
      }

      // 分析动作的确认按钮文案：写入类动作统一明确提示“确认”。
      function assistantActionLabel(action) {
        if (!action) return '';
        if (
          action.type === 'create_workbench_task' ||
          action.type === 'update_workbench_task' ||
          action.type === 'create_calendar_event' ||
          action.type === 'set_work_clock'
        ) {
          const fallback =
            {
              create_workbench_task: '创建任务',
              update_workbench_task: '更新任务',
              create_calendar_event: '加入日历',
              set_work_clock: '更新到岗时间',
            }[action.type] || '执行';
          return '确认' + (action.label || fallback);
        }
        return action.label || '执行';
      }

      // 把动作参数转成便于确认的中文摘要。
      function assistantActionDetail(action) {
        if (!action || !action.payload) return '';
        const payload = assistantPreviewPayload(action);
        if (action.type === 'copy_text') {
          return String(payload.text || '').replace(/\s+/g, ' ').slice(0, 160);
        }
        if (action.type === 'translate_text') {
          return String(payload.translatedText || '').slice(0, 260);
        }
        if (action.type === 'create_workbench_task') {
          const priority = { low: '低', normal: '普通', high: '高' }[payload.priority] || '普通';
          const parts = [payload.title];
          if (payload.due) parts.push(payload.due + (payload.dueTime ? ' ' + payload.dueTime : ''));
          parts.push('优先级 ' + priority);
          if (payload.tags && payload.tags.length) parts.push(payload.tags.join(' / '));
          return parts.filter(Boolean).join(' · ');
        }
        if (action.type === 'update_workbench_task') {
          const priority = { low: '低', normal: '普通', high: '高' }[payload.priority] || '';
          const parts = [payload.taskTitle || payload.taskId];
          if (payload.status) {
            parts.push('状态 → ' + (payload.statusTitle || payload.status));
          }
          if (payload.due) {
            parts.push(payload.due + (payload.dueTime ? ' ' + payload.dueTime : ''));
          } else if (payload.dueTime) {
            parts.push(payload.dueTime);
          }
          if (priority) parts.push('优先级 ' + priority);
          if (payload.appendRemark) {
            parts.push('追加备注：' + String(payload.appendRemark).replace(/\s+/g, ' ').slice(0, 160));
          }
          return parts.filter(Boolean).join(' · ');
        }
        if (action.type === 'create_calendar_event') {
          const time = payload.start + (payload.end ? '–' + payload.end : '');
          let reminder = '提前 ' + Number(payload.remindBeforeMinutes) + ' 分钟提醒';
          if (payload.remindBeforeMinutes === null) reminder = '不提醒';
          else if (Number(payload.remindBeforeMinutes) === 0) reminder = '开始时提醒';
          return `${payload.day} ${time} · ${payload.title} · ${reminder}`;
        }
        if (action.type === 'set_work_clock') {
          const targets =
            Array.isArray(payload.targetNames) && payload.targetNames.length
              ? payload.targetNames.join('、')
              : '已开启弹性到岗的组件';
          return `${payload.day} ${payload.time} · 同步到${targets}（仅微调今天）`;
        }
        return '';
      }

      // 证据来源标签，帮助用户区分用户标注、选区和全屏上下文。
      function assistantSourceLabel(source) {
        return (
          {
            annotation: '用户标注',
            focused_region: '红框 / 高亮内',
            region: '截图选区',
            fullscreen: '全屏辅助',
          }[source] || '截图证据'
        );
      }

      // 关闭“看一看”并中止在途请求；旧动作在主进程同时失效。
      function closeAssistant() {
        assistant.requestId += 1;
        assistant.open = false;
        assistant.running = false;
        assistant.summary = '';
        assistant.confidence = 0;
        assistant.conflicts = [];
        assistant.evidence = [];
        assistant.actions = [];
        assistant.error = '';
        assistant.dirty = false;
        assistant.applyingId = '';
        assistant.signature = '';
        assistant.fullscreenUsed = false;
        assistant.visionUsed = false;
        if (typeof api.shotInspectCancel === 'function') api.shotInspectCancel();
      }

      // 画面、标注或上下文选项变化后让旧结果过期，并清掉主进程里的候选动作。
      function assistantContextChanged() {
        if (assistant.dirty) return;
        assistant.dirty = true;
        if (typeof api.shotInspectCancel === 'function') api.shotInspectCancel();
      }

      // 主动让 Agent 理解当前选区；不带自动触发，也不在关闭后保留结果。
      async function inspectShot() {
        if (
          !hasImage.value ||
          !selection.value ||
          busy.value ||
          capturing.value ||
          assistant.running ||
          ocr.running
        ) {
          return;
        }
        if (typeof api.shotInspect !== 'function') return;
        if (textEditor.active) commitText();
        closeOcr();
        selectAnnotation(null);
        assistant.open = true;
        assistant.running = true;
        assistant.error = '';
        assistant.dirty = false;
        assistant.applyingId = '';
        const requestId = ++assistant.requestId;
        const signature = visualSignature();
        let exported = null;
        try {
          exported = await exportSelection();
        } catch {
          if (requestId !== assistant.requestId) return;
          assistant.running = false;
          assistant.error = '导出图片失败，请重试';
          return;
        }
        let result = null;
        try {
          result = await api.shotInspect({
            buffer: exported.buffer,
            width: exported.width,
            height: exported.height,
            annotations: annotationPayload(),
            includeFullscreen: assistant.includeFullscreen !== false,
          });
        } catch {
          result = null;
        }
        if (requestId !== assistant.requestId || !alive) return;
        assistant.running = false;
        if (!result || !result.ok) {
          assistant.summary = '';
          assistant.confidence = 0;
          assistant.conflicts = [];
          assistant.evidence = [];
          assistant.actions = [];
          assistant.error =
            (result && result.message) || '分析失败，请检查 AI 助手配置后重试';
          return;
        }
        const data = result.result || {};
        assistant.summary = String(data.summary || '');
        assistant.confidence = Math.max(0, Math.min(1, Number(data.confidence) || 0));
        assistant.conflicts = Array.isArray(data.conflicts) ? data.conflicts.slice() : [];
        assistant.evidence = Array.isArray(data.evidence)
          ? data.evidence.map((item) => ({ ...item }))
          : [];
        assistant.actions = Array.isArray(data.actions)
          ? data.actions.map(createAssistantAction)
          : [];
        assistant.fullscreenUsed = data.includeFullscreen === true;
        assistant.visionUsed = data.visionUsed === true;
        assistant.signature = signature;
        if (visualSignature() !== signature) {
          assistant.dirty = false;
          assistantContextChanged();
        }
      }

      // 执行一个用户已点击确认的动作；复制与写入都由主进程完成。
      async function applyAssistantAction(action) {
        if (!action || !action.id || assistant.applyingId) return;
        assistant.applyingId = action.id;
        let result = null;
        try {
          result = await api.shotApplyAction({
            actionId: action.id,
            patch: assistantActionPatch(action),
          });
        } catch {
          result = null;
        }
        assistant.applyingId = '';
        if (!alive) return;
        if (result && result.ok) {
          action.applied = true;
          action.editing = false;
          action.successText = result.message || '已完成';
          showNotice(result.message || '已完成');
          return;
        }
        if (result && result.reason === 'applied') action.applied = true;
        showNotice((result && result.message) || '动作执行失败，请重试');
      }

      // 固化马赛克及其下层和跨裁剪边界的标注，避免从历史恢复被遮挡内容。
      async function editableLayers() {
        const sel = selection.value;
        const items = JSON.parse(snapshot());
        const cut = items.findLastIndex(item => {
          const box = itemRect(item);
          return item.type === 'mosaic' || !box || box.x < sel.x || box.y < sel.y ||
            box.x + box.width > sel.x + sel.width || box.y + box.height > sel.y + sel.height;
        }) + 1;
        if (cut === items.length) return undefined;
        const editable = items.slice(cut);
        for (const item of editable) geometry.translateAnnotation(item, item, -Math.round(sel.x), -Math.round(sel.y));
        // 在一次同步绘制内提取底图，避免显示或缓存整屏内容。
        drawSelection(items.slice(0, cut));
        const base = exportSelection();
        redraw();
        return { buffer: (await base).buffer, items: editable };
      }

      // 导出当前选区为 PNG，并交给主进程完成复制 / 保存 / 贴图。
      async function complete(action) {
        if (!hasImage.value || !selection.value || busy.value || capturing.value) return;
        if (textEditor.active) commitText();
        busy.value = true;
        try {
          redraw();
          const exported = await exportSelection();
          if (editingStep.value) {
            tutorial.value.replace(exported, selection.value);
            busy.value = false;
            cancel();
            return;
          }
          const layers = await editableLayers();
          await api.shotComplete({
            layers,
            action,
            buffer: exported.buffer,
            anchor: documentMode.value ? null : exported.anchor,
            width: exported.width,
            height: exported.height,
          });
        } catch (error) {
          busy.value = false;
          showNotice('导出图片失败，请重试');
        }
      }

      // 识别失败原因转成可读文案。
      function ocrErrorText(reason) {
        return OCR_ERRORS[String(reason || '')] || '识别失败，请重试';
      }

      // 关闭识别面板并丢弃在途结果；识别中关闭时顺手中止后台引擎。
      function closeOcr() {
        const wasRunning = ocr.running;
        ocr.requestId += 1;
        ocr.open = false;
        ocr.running = false;
        ocr.text = '';
        ocr.lang = '';
        ocr.langLabel = '';
        ocr.lines = 0;
        ocr.durationMs = 0;
        ocr.error = '';
        ocr.dirty = false;
        if (wasRunning && typeof api.shotOcrCancel === 'function') {
          api.shotOcrCancel();
        }
      }

      // 识别当前选区：面板先显示“正在识别”，结果回来后再填充文本。
      async function recognizeText() {
        if (
          !hasImage.value ||
          !selection.value ||
          busy.value ||
          capturing.value ||
          ocr.running
        ) {
          return;
        }
        if (textEditor.active) commitText();
        if (assistant.open) closeAssistant();
        // 识别面板打开时不需要标注选择框，先取消选中。
        selectAnnotation(null);
        ocr.open = true;
        ocr.running = true;
        ocr.text = '';
        ocr.lang = '';
        ocr.langLabel = '';
        ocr.lines = 0;
        ocr.durationMs = 0;
        ocr.error = '';
        ocr.dirty = false;
        const requestId = ++ocr.requestId;
        let exported = null;
        try {
          exported = await exportSelection();
        } catch {
          if (requestId !== ocr.requestId || !alive) return;
          ocr.running = false;
          ocr.error = '导出图片失败，请重试';
          return;
        }
        if (requestId !== ocr.requestId || !alive) return;
        let result = null;
        try {
          result = await api.shotOcr({
            buffer: exported.buffer,
            width: exported.width,
            height: exported.height,
          });
        } catch {
          result = null;
        }
        if (requestId !== ocr.requestId || !alive) return;
        ocr.running = false;
        if (!result || !result.ok) {
          ocr.error = ocrErrorText(result && result.reason);
          return;
        }
        ocr.text = String(result.text || '');
        ocr.lang = String(result.lang || '');
        ocr.langLabel = String(result.langLabel || result.lang || '');
        ocr.lines = Math.max(0, Number(result.lines) || 0);
        ocr.durationMs = Math.max(0, Number(result.durationMs) || 0);
        if (!ocr.text) ocr.error = OCR_ERRORS['no-text'];
      }

      // 复制识别文字；closeAfter 为真时复制后结束本次截图（不复制图片）。
      async function copyOcrText(closeAfter) {
        if (!ocr.open || ocr.running || !ocr.text) return;
        const text = ocr.text;
        let result = null;
        try {
          result = await api.shotCopyText(text);
        } catch {
          result = null;
        }
        if (!alive) return;
        if (!result || !result.ok) {
          showNotice(result && result.reason === 'inactive' ? '截图已结束' : '复制文字失败，请重试');
          return;
        }
        if (closeAfter) {
          closeOcr();
          cancel();
          return;
        }
        showNotice('已复制文字');
      }

      // 取消整次截图。
      function cancel() {
        if (busy.value) return;
        if (editingStep.value) {
          panel.value = 'steps';
          editingStep.value = false;
          return;
        }
        busy.value = true;
        api.shotCancel();
      }

      // 键盘：Esc 取消 / 关面板 / 取消选中标注、Delete 删除选中标注、Ctrl+O 识别、Enter 复制、
      // Ctrl+S 保存、Ctrl+T 贴图、Ctrl+Z 撤销，单键 V/R/E/A/L/P/H/T/M/N/C 切换标注工具（T 同时打开文字输入框）。
      function onKeyDown(event) {
        if (panel.value) {
          if (event.key === 'Escape') {
            if (panel.value === 'video') videoPanel.value?.escape();
            else if (panel.value === 'steps') tutorial.value?.escape();
            // 录屏列表也属于录屏流程，Esc 直接退出，不再回截图界面。
            else if (panel.value === 'recordings') cancel();
            else closePanel();
          }
          return;
        }
        if (textEditor.active) return;
        if (event.target.closest?.('button') && ['Enter', ' '].includes(event.key)) return;
        const key = event.key.toLowerCase();
        const withCtrl = event.ctrlKey || event.metaKey;
        if (event.key === 'Escape') {
          event.preventDefault();
          if (assistant.open) {
            closeAssistant();
            return;
          }
          if (ocr.open) {
            closeOcr();
            return;
          }
          // 有选中的标注时，Esc 先取消选中，不直接退出截图。
          if (activeItem.value) {
            selectAnnotation(null);
            return;
          }
          cancel();
          return;
        }
        if (capturing.value) return;
        if (!hasImage.value || !selection.value) return;
        if (
          activeItem.value &&
          (event.key === 'Delete' || event.key === 'Backspace')
        ) {
          event.preventDefault();
          removeActiveItem();
          return;
        }
        if (withCtrl && key === 'o') {
          event.preventDefault();
          if (!editingStep.value) recognizeText();
          return;
        }
        // 识别面板打开时，Enter / Ctrl+C 优先作用于文字，避免误把图片写进剪贴板。
        if (ocr.open) {
          if (event.key === 'Enter') {
            event.preventDefault();
            if (!ocr.running && ocr.text) copyOcrText(true);
            return;
          }
          if (withCtrl && key === 'c') {
            const selected = window.getSelection ? String(window.getSelection() || '') : '';
            // 用户已经选中了部分结果文字时，交给浏览器原生复制。
            if (selected.trim()) return;
            event.preventDefault();
            if (!ocr.running && ocr.text) copyOcrText(false);
            return;
          }
        }
        if (event.key === 'Enter') {
          event.preventDefault();
          complete('copy');
          return;
        }
        if (withCtrl && key === 'c') {
          event.preventDefault();
          complete('copy');
          return;
        }
        if (withCtrl && key === 's') {
          event.preventDefault();
          complete('save');
          return;
        }
        if (withCtrl && key === 't') {
          event.preventDefault();
          complete('pin');
          return;
        }
        if (withCtrl && key === 'z' && !event.shiftKey) {
          event.preventDefault();
          undo();
          return;
        }
        if ((withCtrl && key === 'z' && event.shiftKey) || (withCtrl && key === 'y')) {
          event.preventDefault();
          redo();
          return;
        }
        // 单键切工具：T 直接弹出文字输入框，其余字母只切换工具；拖拽中不响应。
        if (!drag && !withCtrl && !event.altKey && !event.isComposing && TOOL_BY_KEY[key]) {
          event.preventDefault();
          pickToolByKey(TOOL_BY_KEY[key]);
          return;
        }
        if (event.key.startsWith('Arrow')) {
          event.preventDefault();
          const step = (event.shiftKey ? 10 : 1) * scaleValue.value;
          const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
          const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
          if (activeItem.value) {
            nudgeActiveItem(dx, dy);
            return;
          }
          selection.value = geometry.moveSelection(selection.value, dx, dy, bounds.value);
        }
      }

      // 选区确认后抓取当前显示器；只显示选区内画面，外围保持实时。
      async function chooseRegion() {
        if (!selection.value || capturing.value || busy.value || !alive) return;
        hoverRect.value = null;
        hoverTitle.value = '';
        windowPress = null;
        const rect = {
          x: Math.round(selection.value.x),
          y: Math.round(selection.value.y),
          width: Math.round(selection.value.width),
          height: Math.round(selection.value.height),
        };
        capturing.value = true;
        drag = null;
        try {
          const data = await api.shotChoose({ rect });
          if (!alive) return;
          if (!data || !data.ok) {
            selection.value = null;
            showNotice(
              data && data.reason === 'rect' ? '选区太小，请重新选择' : '截取失败，请重试'
            );
            return;
          }
          await applyShotImage(data);
          if (mode.value === 'steps') openSteps();
          else if (mode.value !== 'shot') panel.value = mode.value;
        } catch {
          if (!alive) return;
          selection.value = null;
          showNotice('截取失败，请重试');
        } finally {
          if (alive) capturing.value = false;
        }
      }

      // 把抓到的整屏帧挂到画布；重绘时只露出选区部分。
      function applyShotImage(data) {
        return new Promise((resolve, reject) => {
          const bytes =
            data.buffer instanceof Uint8Array
              ? data.buffer
              : new Uint8Array(data.buffer);
          const url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
          const img = new Image();
          img.onload = () => {
            if (!alive) {
              URL.revokeObjectURL(url);
              resolve();
              return;
            }
            if (imageUrl) URL.revokeObjectURL(imageUrl);
            imageUrl = url;
            image = img;
            hasImage.value = true;
            closeOcr();
            closeAssistant();
            display.width = Math.max(1, Number(data.width) || img.naturalWidth);
            display.height = Math.max(1, Number(data.height) || img.naturalHeight);
            resizeCanvases(display.width, display.height);
            selection.value = data.rect || selection.value;
            hoverRect.value = null;
            hoverTitle.value = '';
            annotations.value = [];
            activeItem.value = null;
            adjustHintShown = false;
            undoStack.value = [];
            redoStack.value = [];
            numberValue.value = 0;
            cropPreview.value = null;
            tool.value = 'select';
            cursorName.value = 'default';
            redraw();
            resolve();
          };
          img.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error('decode'));
          };
          img.src = url;
        });
      }

      // 读取显示器元数据；此时不抓屏，屏幕保持实时。
      async function loadCapture() {
        const data = await api.getShotCapture();
        if (!data) {
          api.shotCancel();
          return;
        }
        display.id = String(data.displayId || '');
        display.width = Math.max(1, Number(data.width) || 1);
        display.height = Math.max(1, Number(data.height) || 1);
        display.bounds = data.displayBounds || {
          x: 0,
          y: 0,
          width: display.width,
          height: display.height,
        };
        if (data.prefs) {
          assistant.ballMotionLevel = data.prefs.ballMotionLevel;
          prefs.color = data.prefs.color || prefs.color;
          prefs.lineWidth = Number(data.prefs.lineWidth) || prefs.lineWidth;
          prefs.mosaicSize = Number(data.prefs.mosaicSize) || prefs.mosaicSize;
          prefs.recordingSegmentMinutes = Number(data.prefs.recordingSegmentMinutes) || 0;
          prefs.recordingShowMouse = data.prefs.recordingShowMouse === true;
          prefs.recordingMouseEffect = data.prefs.recordingMouseEffect === 'circle' ? 'circle' : 'ripple';
          prefs.recordingShowKeys = data.prefs.recordingShowKeys === true;
          prefs.recordingResolution = ['source', '4k', '2k', '1080p'].includes(data.prefs.recordingResolution) ? data.prefs.recordingResolution : 'source';
          prefs.recordingFps = [30, 60, 120].includes(Number(data.prefs.recordingFps)) ? Number(data.prefs.recordingFps) : 30;
          prefs.recordingQuality = ['standard', 'high', 'ultra'].includes(data.prefs.recordingQuality) ? data.prefs.recordingQuality : 'standard';
          currentColor.value = prefs.color;
          currentWidth.value = prefs.lineWidth;
          currentMosaic.value = prefs.mosaicSize;
        }
        if (data.assistant && typeof data.assistant.includeFullscreen === 'boolean') {
          assistant.fullscreenAllowed = data.assistant.includeFullscreen;
          assistant.includeFullscreen = data.assistant.includeFullscreen;
        }
        resizeCanvases(display.width, display.height);
        ready.value = true;
        if (data.initial?.history) panel.value = 'history';
        else if (data.initial?.recordings) panel.value = 'recordings';
        else if (data.initial?.buffer) await editDocument(data.initial);
        else if (data.initial?.mode === 'video') {
          mode.value = 'video';
          panel.value = 'video';
        }
        api.shotReady();
      }

      const observer = new ResizeObserver(([entry]) => {
        barHeight.value = Math.ceil(entry.target.getBoundingClientRect().height);
      });
      Vue.watch(toolbar, (node) => {
        observer.disconnect();
        if (node) observer.observe(node);
      });
      onMounted(() => {
        window.addEventListener('keydown', onKeyDown);
        // 截图编辑中直接按贴图快捷键：完成当前选区并贴图。
        if (typeof api.onShotAction === 'function') {
          offShotAction = api.onShotAction((action) => {
            if (panel.value || editingStep.value || action !== 'pin') return;
            if (textEditor.active) commitText();
            complete('pin');
          });
        }
        if (typeof api.onShotHover === 'function') {
          offShotHover = api.onShotHover((data) => {
            if (!alive) return;
            if (hasImage.value || selection.value || capturing.value || busy.value) return;
            const rect = data && data.rect;
            if (!rect || rect.width < 8 || rect.height < 8) {
              hoverRect.value = null;
              hoverTitle.value = '';
              if (!drag) cursorName.value = 'crosshair';
              return;
            }
            const title = String(data.title || '').slice(0, 80);
            const prev = hoverRect.value;
            if (
              prev &&
              prev.x === rect.x &&
              prev.y === rect.y &&
              prev.width === rect.width &&
              prev.height === rect.height &&
              hoverTitle.value === title
            ) {
              return;
            }
            hoverRect.value = {
              x: rect.x,
              y: rect.y,
              width: rect.width,
              height: rect.height,
            };
            hoverTitle.value = title;
            if (!drag) cursorName.value = 'pointer';
          });
        }
        loadCapture().catch(() => {
          api.shotCancel();
        });
      });

      onBeforeUnmount(() => {
        observer.disconnect();
        alive = false;
        window.removeEventListener('keydown', onKeyDown);
        if (offShotAction) {
          offShotAction();
          offShotAction = null;
        }
        if (offShotHover) {
          offShotHover();
          offShotHover = null;
        }
        cancelAnimationFrame(drawRaf);
        clearTimeout(noticeTimer);
        if (imageUrl) URL.revokeObjectURL(imageUrl);
        if (assistant.running && typeof api.shotInspectCancel === 'function') {
          api.shotInspectCancel();
        }
      });

      return {
        canZoom, originalSize, toolbar, stageStyle, documentMode,
        tutorial, videoPanel, stepDisplay, stepSelection, editingStep, editStep,
        display, selectArea, mode, panel, chooseMode, closePanel, editDocument, editingPin,
        prefs, openRecordingLibrary, recordAgain, applyInputSettings,
        paint,
        overlay,
        textInput,
        ready,
        capturing,
        selection,
        hoverRect,
        hoverTitle,
        hoverFrameStyle,
        hoverLabelStyle,
        cropPreview,
        currentTool: tool,
        activeItem,
        notice,
        cursorName,
        textEditor,
        textInputWidth,
        textBoxStyle,
        textPaletteStyle,
        tools,
        colors,
        widths,
        mosaicSizes,
        handles,
        toolbarVisible,
        showColors,
        showStroke,
        canUndo,
        canRedo,
        sizeLabel,
        currentColor,
        currentWidth,
        currentMosaic,
        frameStyle,
        cropPreviewStyle,
        sizeStyle,
        textEditorStyle,
        toolbarStyle,
        handleStyle,
        ocr,
        ocrMeta,
        ocrStyle,
        assistant,
        assistantMeta,
        assistantHasMosaic,
        icon,
        pickTool,
        onPointerDown,
        onPointerMove,
        onPointerUp,
        onTextKey,
        onTextPointerDown,
        onTextPointerMove,
        onTextPointerUp,
        onTextResizeStart,
        setTextColor,
        setTextBackground,
        commitText,
        undo,
        redo,
        removeActiveItem,
        cancel,
        complete,
        recognizeText,
        closeOcr,
        copyOcrText,
        inspectShot,
        closeAssistant,
        assistantContextChanged,
        applyAssistantAction,
        assistantActionLabel,
        assistantActionDetail,
        assistantActionEditable,
        toggleAssistantEdit,
        previewAssistantAction,
        assistantCalendarConflictText,
        assistantSourceLabel,
      };
    },
  };

  window.MiCaptureView = CaptureView;
})();
