window.MiRecordingView = {
  props: [
    'display',
    'selection',
    'segmentMinutes',
    'mouseEffect',
    'showKeys',
    'mouseEnabled',
    'resolution',
    'fps',
    'quality',
  ],
  emits: ['close', 'select', 'cancel', 'library', 'input-settings'],
  template: `
    <canvas v-if="annotating" ref="inkCanvas" class="recording-ink-canvas"
      :class="{ 'is-laser': inkTool === 'laser' }"
      @pointerdown="inkDown" @pointermove="inkMove" @pointerup="inkUp" @pointercancel="inkCancel"
      @lostpointercapture="inkCancel" @pointerleave="inkLeave"></canvas>
    <div v-if="guideVisible" ref="guide" class="recording-region-guide capture-glass-frame" :style="guideStyle">
      <span v-if="guideLabelVisible" ref="tag" class="recording-region-tag">录制区域 · {{ selection.width }} × {{ selection.height }}</span>
    </div>
    <section v-if="state === 'setup'" ref="pane" class="capture-pane recording-pane">
      <header class="recording-head">
        <span class="recording-badge" aria-hidden="true">
          <svg viewBox="0 0 1024 1024"><path v-for="(part, i) in icons.video" :key="i" :d="part[1]" :fill="part[0]"/></svg>
        </span>
        <div class="recording-heading">
          <strong>录屏</strong>
          <span>选择录制范围与声音来源</span>
        </div>
        <div class="recording-head-actions">
          <button type="button" class="recording-back" @click="$emit('library')">录屏列表</button>
          <button type="button" class="recording-back" @click="$emit('close')">返回</button>
        </div>
      </header>

      <div class="recording-section">
        <span class="recording-label">录制范围</span>
        <div class="recording-modes" role="group" aria-label="录制范围">
          <button v-for="[id, label, path] in modes" :key="id" type="button" class="recording-mode"
            :aria-pressed="target === id" @click="pick(id)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="path"/></svg>{{ label }}
          </button>
        </div>
      </div>

      <div v-if="target === 'window'" class="recording-section">
        <span class="recording-label">选择窗口</span>
        <div class="source-grid">
          <button v-for="item in windows" :key="item.id" type="button" :aria-pressed="item.id === windowId"
            :title="item.name" @click="windowId = item.id"><img :src="item.thumb" alt=""><span
              class="recording-source-name">{{ item.name }}</span></button>
        </div>
        <p v-if="!windows.length" class="recording-note">{{ loading ? '正在获取窗口…' : '未找到窗口，可切换到全屏录制' }}</p>
      </div>

      <div v-else-if="target === 'region'" class="recording-range" :class="{ 'is-selected': selection }">
        <span class="recording-range-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M6 2v14a2 2 0 0 0 2 2h14M2 6h14a2 2 0 0 1 2 2v14"/></svg>
        </span>
        <span class="recording-range-copy">
          <span>录制区域</span>
          <strong v-if="selection">{{ selection.width }} × {{ selection.height }}<small> px</small></strong>
          <strong v-else class="is-empty">尚未选择</strong>
        </span>
        <button type="button" class="recording-range-btn" @click="$emit('select')">{{ selection ? '重新框选' : '框选区域' }}</button>
      </div>

      <div v-else class="recording-range">
        <span class="recording-range-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M3 4h18v12H3zM8 20h8M12 16v4"/></svg>
        </span>
        <span class="recording-range-copy">
          <span>录制屏幕 · 当前显示器</span>
          <strong>{{ display.width }} × {{ display.height }}<small> px</small></strong>
        </span>
      </div>

      <div class="recording-section">
        <span class="recording-label">声音</span>
        <div class="recording-audio">
          <button type="button" class="recording-audio-option" :aria-pressed="audio" @click="audio = !audio">
            <span class="recording-audio-icon recording-audio-system" aria-hidden="true">
              <svg viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9H4zM15 7a7 7 0 0 1 0 10M12.5 9.5a3.5 3.5 0 0 1 0 5"/></svg>
            </span>
            <span class="recording-audio-copy"><strong>系统声音</strong><small>电脑播放的声音</small></span>
            <span class="recording-switch" aria-hidden="true"></span>
          </button>
          <button type="button" class="recording-audio-option" :aria-pressed="mic" @click="mic = !mic">
            <span class="recording-audio-icon" aria-hidden="true">
              <svg v-if="mic" viewBox="0 0 1024 1024"><path v-for="(part, i) in icons.micOn" :key="i" :d="part[1]" :fill="part[0]"/></svg>
              <svg v-else viewBox="0 0 1024 1024"><path v-for="(part, i) in icons.micOff" :key="i" :d="part[1]" :fill="part[0]"/></svg>
            </span>
            <span class="recording-audio-copy"><strong>麦克风</strong><small>{{ mic ? '已开启' : '已关闭' }}</small></span>
            <span class="recording-switch" aria-hidden="true"></span>
          </button>
        </div>
      </div>

      <div class="recording-section">
        <span class="recording-label">鼠标与键盘</span>
        <div class="recording-audio recording-inputs">
          <button type="button" class="recording-audio-option" :aria-pressed="mouseOn" @click="toggleMouse">
            <span class="recording-audio-icon recording-input-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24"><path d="M12 3a5.5 5.5 0 0 0-5.5 5.5v7a5.5 5.5 0 0 0 11 0v-7A5.5 5.5 0 0 0 12 3zM12 7v3M6.5 11h11"/></svg>
            </span>
            <span class="recording-audio-copy"><strong>高亮鼠标点击位置</strong><small>{{ mouseOn ? (mouseKind === 'circle' ? '点击处显示圆形光晕' : '点击处显示水面涟漪') : '点击处不显示特效' }}</small></span>
            <span class="recording-switch" aria-hidden="true"></span>
          </button>
          <button type="button" class="recording-audio-option" :aria-pressed="keysOn" @click="toggleKeys">
            <span class="recording-audio-icon recording-input-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24"><path d="M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M8 14h8"/></svg>
            </span>
            <span class="recording-audio-copy"><strong>显示键盘按键</strong><small>{{ keysOn ? '左下角显示按键' : '不显示按键' }}</small></span>
            <span class="recording-switch" aria-hidden="true"></span>
          </button>
        </div>
        <div v-if="mouseOn" class="recording-input-choice">
          <span>点击特效</span>
          <button type="button" :aria-pressed="mouseKind === 'ripple'" @click="setMouseKind('ripple')">水面涟漪</button>
          <button type="button" :aria-pressed="mouseKind === 'circle'" @click="setMouseKind('circle')">圆形光晕</button>
        </div>
      </div>

      <div class="recording-section">
        <span class="recording-label">画质与帧率</span>
        <div class="recording-quality">
          <div v-for="control in qualityControls" :key="control.id" class="recording-select"
            :class="{ 'is-open': qualityMenu === control.id }">
            <span class="recording-select-label">{{ control.label }}</span>
            <button type="button" class="recording-select-trigger" aria-haspopup="listbox"
              :aria-label="control.ariaLabel" :aria-expanded="qualityMenu === control.id"
              :data-quality="control.id"
              @click="toggleQualityMenu(control.id)" @keydown.down.prevent="openQualityMenu(control.id)">
              <span class="recording-select-value">{{ qualityLabels[control.id] }}</span>
              <svg class="recording-select-chevron" viewBox="0 0 24 24" aria-hidden="true">
                <path d="m6 9 6 6 6-6"/>
              </svg>
            </button>
            <div v-if="qualityMenu === control.id" class="recording-select-menu" role="listbox"
              :aria-label="control.ariaLabel" :data-menu="control.id"
              @keydown.down.prevent="moveQualityFocus(1)" @keydown.up.prevent="moveQualityFocus(-1)"
              @keydown.esc.stop.prevent="closeQualityMenu">
              <button v-for="option in qualityOptions[control.id]" :key="option.value" type="button"
                class="recording-select-option" role="option"
                :aria-selected="qualityValues[control.id] === option.value"
                @click="chooseQuality(control.id, option.value)">
                <span class="recording-select-option-copy">
                  <b>{{ option.label }}</b><small>{{ option.detail }}</small>
                </span>
                <svg v-if="qualityValues[control.id] === option.value" viewBox="0 0 24 24"
                  aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>
              </button>
            </div>
          </div>
          <button type="button" class="recording-game-preset" title="一键套用 4K 上限、60 帧、高画质"
            @click="gamePreset">游戏录制</button>
        </div>
        <p class="recording-note">分辨率按长边封顶、不放大；高帧率需要显示器和应用窗口一起支持。游戏录制预设：4K · 60 fps · 高画质。</p>
      </div>

      <footer class="recording-foot">
        <span class="recording-foot-hint">开始前 3 秒倒计时 · Esc 取消<template v-if="segmentMinutes"> · 每 {{ segmentMinutes }} 分钟自动分段</template></span>
        <button type="button" class="recording-primary recording-start" :disabled="!ready" @click="start">
          <svg viewBox="0 0 1024 1024" aria-hidden="true"><path v-for="(part, i) in icons.video" :key="i" :d="part[1]" :fill="part[0]"/></svg>开始录制
        </button>
      </footer>
      <p v-if="message" class="recording-message" role="alert">{{ message }}</p>
    </section>
    <section v-else-if="state === 'preview'" ref="pane" class="capture-pane recording-pane recording-preview">
      <header class="recording-head">
        <span class="recording-badge" aria-hidden="true">
          <svg viewBox="0 0 1024 1024"><path v-for="(part, i) in icons.video" :key="i" :d="part[1]" :fill="part[0]"/></svg>
        </span>
        <div class="recording-heading">
          <strong>录屏预览</strong>
          <span>WebM · {{ segments.length > 1 ? '分段 ' + (viewing + 1) + ' / ' + segments.length + ' · ' : '' }}{{ previewTime }}</span>
        </div>
      </header>
      <div class="recording-player"><video ref="player" :src="url" controls preload="metadata" @loadedmetadata="onVideoMetadata"></video></div>
      <div v-if="segments.length > 1" class="recording-parts" role="group" aria-label="录屏分段">
        <button v-for="(part, index) in segments" :key="part.url" type="button" class="recording-part"
          :class="{ active: index === viewing }" :aria-pressed="index === viewing" @click="viewPart(index)">
          <strong>分段 {{ index + 1 }}</strong><span>{{ partTime(part.seconds) }}</span>
        </button>
      </div>
      <footer class="recording-foot">
        <button type="button" class="recording-text-btn" :class="{ 'recording-discard': !saved }" :disabled="saving" @click="cancel">{{ saved ? '关闭' : discard ? '确认丢弃' : '丢弃' }}</button>
        <button v-if="saved" type="button" class="recording-text-btn" @click="save(true)">打开所在目录</button>
        <button type="button" class="recording-primary recording-save" :disabled="saved || saving" @click="save(false)">{{ saved ? '已保存' : '保存视频' }}</button>
      </footer>
      <p v-if="message" class="recording-message" :class="{ 'is-saved': saved }">{{ message }}</p>
    </section>
    <section v-else ref="pane" class="capture-pane recording-live" :data-state="state">
      <div class="recording-controls">
        <span class="recording-live-badge" aria-hidden="true">
          <svg viewBox="0 0 1024 1024"><path v-for="(part, i) in icons.video" :key="i" :d="part[1]" :fill="part[0]"/></svg>
        </span>
        <span class="recording-live-copy">
          <i class="recording-live-dot" aria-hidden="true"></i>
          <strong>{{ status }}</strong>
          <span v-if="state === 'countdown'" class="recording-count">{{ count }}</span>
          <span v-if="['running','paused'].includes(state)" class="recording-clock">{{ time }}</span>
        </span>
        <template v-if="['running','paused'].includes(state)">
          <button type="button" class="recording-live-btn" @click="toggle">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="state === 'running' ? 'M9 5v14m6-14v14' : 'm8 5 11 7-11 7z'"/></svg>
            {{ state === 'running' ? '暂停' : '继续' }}
          </button>
          <button v-if="state === 'running'" type="button" class="recording-live-btn" @click="split">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5H4v14h4m8-14h4v14h-4M12 4v3m0 4v2m0 4v3"/></svg>分段
          </button>
          <button ref="annotateButton" type="button" class="recording-live-btn recording-annotate-btn"
            :aria-expanded="annotating" aria-controls="recording-tools" @click="toggleAnnotate">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="annotating ? 'm5 12 4 4L19 6' : inkTools[0].icon"/></svg>
            {{ annotating ? '完成标注' : '标注' }}
          </button>
          <button type="button" class="recording-live-btn" @click="takeSnapshot">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h4l2-2h4l2 2h4v12H4z M15 13a3 3 0 1 1-6 0 3 3 0 1 1 6 0"/></svg>截图
          </button>
          <button type="button" class="recording-live-btn recording-live-stop" @click="finish">
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>停止
          </button>
        </template>
        <button v-if="state !== 'saving'" type="button" class="recording-live-btn recording-live-cancel" @click="cancel">{{ discard ? '确认丢弃' : '取消' }}</button>
      </div>
      <div v-show="annotating" ref="toolbox" id="recording-tools" class="recording-tools" role="group" aria-label="录屏工具箱">
        <div class="recording-tool-group" role="group" aria-label="标注工具">
          <button v-for="tool in inkTools" :key="tool.id" type="button" class="recording-tool"
            :aria-pressed="inkTool === tool.id" :title="tool.hint" @click="setInkTool(tool.id)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="tool.icon"/></svg>{{ tool.label }}
          </button>
        </div>
        <div v-if="inkTool === 'laser'" class="recording-tool-group recording-palette recording-laser-options">
          <div class="recording-tool-group" role="group" aria-label="激光笔颜色">
            <button v-for="color in laserColors" :key="color.value" type="button" class="recording-color"
              :style="{ '--recording-swatch': 'rgb(' + color.value + ')' }"
              :aria-label="color.label + '激光笔'" :title="color.label"
              :aria-pressed="laserColor === color.value" @click="laserColor = color.value"></button>
          </div>
          <label class="recording-laser-size" :style="{ '--recording-laser-color': 'rgb(' + laserColor + ')' }">
            <span>大小</span>
            <input v-model.number="laserSize" type="range" min="50" max="200" step="10"
              aria-label="激光笔大小" :aria-valuetext="laserSize + '%'" />
            <output>{{ laserSize }}%</output>
          </label>
        </div>
        <div v-else class="recording-tool-group recording-palette" role="group" aria-label="标注颜色">
          <button v-for="color in inkColors" :key="color.value" type="button" class="recording-color"
            :style="{ '--recording-swatch': color.value }" :aria-label="color.label" :title="color.label"
            :aria-pressed="inkColor === color.value"
            @click="setInkColor(color.value)"></button>
        </div>
        <div class="recording-tool-group recording-tool-actions" role="group" aria-label="标注操作">
          <button type="button" class="recording-tool" :disabled="!inkStrokes.length" @click="undoInk">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5-5 5 5 5m-5-5h10a5 5 0 0 1 0 10h-2"/></svg>撤销
          </button>
          <button type="button" class="recording-tool" :disabled="!inkStrokes.length" @click="clearInk">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/></svg>清空
          </button>
        </div>
      </div>
      <p v-if="message" class="recording-message recording-live-message" role="status">{{ message }}</p>
    </section>`,
  setup(props, { emit, expose }) {
    const { ref, computed, onBeforeUnmount, onMounted, onUpdated, watch, nextTick } = Vue;
    const api = window.mimoon;
    // 录屏双色图标（麦克风开 / 关、摄像机），让设置、录制条与预览共用同一视觉语言。
    const icons = {
      micOn: [
        ['#A4D4FF', 'M751.31 430.73v58.9c0 131.96-107.36 239.32-239.32 239.32S272.67 621.59 272.67 489.63v-59.27c0-14.54-11.56-26.09-26.09-26.09s-26.09 11.56-26.09 26.09v58.9c0 151.72 116.68 276.6 265.42 290.02v79.4c0 14.54 11.56 26.09 26.09 26.09 14.54 0 26.09-11.56 26.09-26.09v-79.4c148.37-13.05 265.42-138.3 265.42-290.02v-58.9c-0.37-14.17-11.93-25.72-26.09-25.72-14.55-0.01-26.11 11.55-26.11 26.09z'],
        ['#2B8CF7', 'M347.24 303.99v190.86c0 90.96 73.81 164.77 164.77 164.77s164.77-73.81 164.77-164.77V303.99c0-90.96-73.81-164.77-164.77-164.77s-164.77 73.81-164.77 164.77z m192.72 110.34c-1.86 0-3.73-0.37-5.59-0.75a81.53 81.53 0 0 0-44.36 0c-11.93 3.36-23.49-3.73-26.47-15.28-3.36-11.56 3.73-23.48 15.28-26.47 21.99-5.96 45.11-5.96 67.1 0 11.18 2.98 17.89 14.91 14.91 26.47-2.6 9.69-11.18 16.03-20.87 16.03z m20.13-74.18c-2.61 0-4.85-0.37-7.46-1.12-26.09-9.69-55.17-9.69-81.27 0-11.18 4.1-23.86-1.86-27.96-13.05-4.1-11.18 1.86-23.86 13.05-27.59 35.79-13.05 75.3-13.05 111.09 0 11.18 4.1 17.15 16.4 13.05 27.59-3.35 8.95-11.55 14.17-20.5 14.17z'],
      ],
      micOff: [
        ['#2B8CF7', 'M676.93 347.07L405.28 618.73c-35.82-32.46-58.21-80.23-58.21-131.35V303.79c0-76.87 52.24-140.68 123.14-158.96 7.09-1.87 13.81 4.1 13.81 11.19v57.46c0 15.3 12.69 27.99 27.99 27.99 15.3 0 27.99-12.69 27.99-27.99v-57.46c0-7.09 6.72-13.06 13.81-11.19 70.9 18.28 123.14 82.09 123.14 158.96v43.28z'],
        ['#A4D4FF', 'M317.57 706.41c-59.33-53.36-97.02-130.6-97.02-216.8v-59.33c0-14.18 11.57-25.75 25.75-25.75 14.55 0 26.12 11.57 26.12 25.75v59.33c0 71.64 31.72 136.2 82.09 179.86l-36.94 36.94zM803.42 489.62c0 151.87-116.8 276.88-265.31 289.94v79.48c0 14.55-11.57 26.12-26.12 26.12s-26.12-11.57-26.12-26.12v-79.48c-40.67-3.73-79.11-15.67-113.44-34.7l38.43-38.43c30.6 14.18 64.93 22.39 101.12 22.39 132.09 0 239.56-107.47 239.56-239.19V430.3c0-14.18 11.57-25.75 26.12-25.75 14.18 0 25.75 11.57 25.75 25.75v59.32z'],
        ['#A4D4FF', 'M676.94 494.46c0 96.27-82.84 173.51-181.35 164.18-10.45-1.12-20.9-2.99-30.6-6.34l211.95-211.95v54.11z'],
        ['#2B8CF7', 'M835.92 147.43L147.47 836.26c-11.19 11.19-11.19 29.48 0 40.67 5.6 5.22 12.69 8.21 20.15 8.21 7.46 0 14.55-2.99 20.15-8.58L876.6 187.73c11.57-11.19 11.57-29.11 0-40.3-11.2-11.19-29.48-11.19-40.68 0z'],
      ],
      video: [
        ['#A4D4FF', 'M325.43 185.5c-127.62 0-177.25 49.63-177.25 177.25v298.52c0 85.82 46.64 177.24 177.25 177.24h223.89c127.62 0 177.24-49.63 177.24-177.24V362.74c0-127.62-49.63-177.25-177.24-177.25H325.43z'],
        ['#2B8CF7', 'M493.31 488.87c-38.74 0-70.15-31.41-70.15-70.15s31.41-70.15 70.15-70.15 70.15 31.41 70.15 70.15-31.41 70.15-70.15 70.15z'],
        ['#2B8CF7', 'M781.06 308.27l-55.23 38.81c0.37 5.22 0.75 10.07 0.75 15.67v298.52c0 5.6-0.75 10.45-0.75 15.67l55.23 38.81c23.14 16.42 43.29 21.64 59.33 21.64 13.81 0 24.63-3.73 31.72-7.46 15.3-7.84 41.05-29.11 41.05-82.47V376.92c0-53.36-25.75-74.63-41.05-82.47-15.3-7.83-47.39-16.78-91.05 13.82z'],
      ],
    };
    const modes = [
      ['region', '区域', 'M6 2v14a2 2 0 0 0 2 2h14M2 6h14a2 2 0 0 1 2 2v14'],
      ['window', '窗口', 'M3 5h18v14H3zM3 9h18'],
      ['screen', '全屏', 'M3 4h18v12H3zM8 20h8M12 16v4'],
    ];
    const target = ref('region');
    const windowId = ref('');
    const windows = ref([]);
    const loading = ref(false);
    const audio = ref(false);
    const mic = ref(false);
    const mouseOn = ref(props.mouseEnabled === true);
    const mouseKind = ref(props.mouseEffect === 'circle' ? 'circle' : 'ripple');
    const keysOn = ref(props.showKeys === true);
    const resolution = ref(['source', '4k', '2k', '1080p'].includes(props.resolution) ? props.resolution : 'source');
    const fps = ref([30, 60, 120].includes(Number(props.fps)) ? Number(props.fps) : 30);
    const quality = ref(['standard', 'high', 'ultra'].includes(props.quality) ? props.quality : 'standard');
    const qualityMenu = ref('');
    const qualityControls = [
      { id: 'resolution', label: '分辨率', ariaLabel: '录制分辨率' },
      { id: 'fps', label: '帧率', ariaLabel: '录制帧率' },
      { id: 'quality', label: '码率', ariaLabel: '录制画质' },
    ];
    const qualityOptions = {
      resolution: [
        { value: 'source', label: '原始分辨率', detail: '跟随屏幕' },
        { value: '4k', label: '4K', detail: '长边 3840' },
        { value: '2k', label: '2K', detail: '长边 2560' },
        { value: '1080p', label: '1080P', detail: '长边 1920' },
      ],
      fps: [
        { value: 30, label: '30 fps', detail: '稳帧 · 省资源' },
        { value: 60, label: '60 fps', detail: '流畅 · 游戏常用' },
        { value: 120, label: '120 fps', detail: '高刷 · 极限流畅' },
      ],
      quality: [
        { value: 'standard', label: '标准', detail: '均衡画质' },
        { value: 'high', label: '高', detail: '更清晰' },
        { value: 'ultra', label: '超高', detail: '最大码率' },
      ],
    };
    const qualityValues = computed(() => ({
      resolution: resolution.value,
      fps: fps.value,
      quality: quality.value,
    }));
    const qualityLabels = computed(() => {
      const pick = (id) =>
        (qualityOptions[id].find((option) => option.value === qualityValues.value[id]) || {}).label || '';
      return { resolution: pick('resolution'), fps: pick('fps'), quality: pick('quality') };
    });
    const pane = ref(null);
    const guide = ref(null);
    const tag = ref(null);
    const state = ref('setup');
    const message = ref('');
    const url = ref('');
    const discard = ref(false);
    const saved = ref(false);
    const saving = ref(false);
    const elapsed = ref(0);
    const count = ref(3);
    const segments = ref([]);
    const viewing = ref(0);
    const segmentMs = computed(() => Math.max(0, Number(props.segmentMinutes) || 0) * 60000);
    let recorder,
      stream,
      timer,
      started,
      accumulated = 0;
    let mediaStream = null;
    let stopAction = 'finish';
    let splitBoundary = 0;
    let writes = Promise.resolve();
    const time = computed(() => new Date(elapsed.value).toISOString().slice(11, 19));
    // 预览头部跟随当前显示的分段，与原生进度条读到的时长保持同一口径。
    const previewTime = computed(() => partTime(segments.value[viewing.value]?.seconds || 0));
    const player = ref(null);
    const inkCanvas = ref(null);
    const annotateButton = ref(null);
    const toolbox = ref(null);
    const annotating = ref(false);
    const inkTool = ref('pen');
    const inkColor = ref('#ff4d4f');
    const inkStrokes = ref([]);
    const inkTools = [
      { id: 'pen', label: '画笔', icon: 'm14 6 4 4M4 20l1-5L16 4a1.4 1.4 0 0 1 2 0l2 2a1.4 1.4 0 0 1 0 2L9 19z' },
      { id: 'arrow', label: '箭头', icon: 'M5 19 19 5M9 5h10v10' },
      { id: 'rect', label: '方框', icon: 'M5 5h14v14H5z' },
      { id: 'laser', label: '激光笔', hint: '移动鼠标画出渐隐光迹', icon: 'm4 20 8-8 3 3-8 8zM16 8l4-4m-7 1V2m6 9h3' },
    ];
    const inkColors = [
      { value: '#ff4d4f', label: '红色' },
      { value: '#ffd43b', label: '黄色' },
      { value: '#4da3ff', label: '蓝色' },
      { value: '#ffffff', label: '白色' },
    ];
    let inkDrawing = null;
    let laserRaf = 0;
    let laserLifted = true;
    const laserTrail = [];
    const laserSize = ref(100);
    const laserColors = [
      { value: '255 80 147', label: '玫红色' },
      { value: '255 215 69', label: '黄色' },
      { value: '76 175 255', label: '蓝色' },
      { value: '247 251 255', label: '白色' },
    ];
    const laserColor = ref(laserColors[0].value);
    const laserOverlay = {
      trail: laserTrail,
      get color() {
        return laserColor.value;
      },
      get size() {
        const viewportScale = Math.max(0.7, Math.min(2.6, Math.min(window.innerWidth, window.innerHeight) / 480));
        return viewportScale * laserSize.value / 100;
      },
    };
    let liveMessageTimer = 0;
    const status = computed(
      () =>
        ({
          preparing: '正在准备…',
          countdown: '即将开始',
          running: '录制中',
          paused: '已暂停',
          splitting: '正在分段…',
          saving: '正在生成视频…',
        })[state.value] || ''
    );
    const ready = computed(
      () =>
        target.value === 'screen' || (target.value === 'window' ? windowId.value : props.selection)
    );
    // selection 是屏幕物理像素；覆盖层按 CSS 像素布局，需要除以缩放比。
    const guideVisible = computed(
      () => Boolean(props.selection) && target.value === 'region' && state.value !== 'preview'
    );
    const guideLabelVisible = computed(
      () => guideVisible.value && ['setup', 'preparing', 'countdown'].includes(state.value)
    );
    const guideStyle = computed(() => {
      if (!props.selection) return null;
      const scale =
        props.display?.bounds?.width > 0 ? props.display.width / props.display.bounds.width : 1;
      return {
        left: props.selection.x / scale + 'px',
        top: props.selection.y / scale + 'px',
        width: props.selection.width / scale + 'px',
        height: props.selection.height / scale + 'px',
      };
    });
    // 覆盖层是全屏透明窗：只保留面板、选区高亮环与标签所在的命中区域，
    // 其余桌面必须直接收到鼠标，否则录屏面板一打开整屏都点不动。
    let alive = true;
    let shapeRaf = 0;
    let lastShape = '';
    let offCommand = null;
    let offInput = null;
    function domRect(node) {
      if (!node) return null;
      const box = node.getBoundingClientRect();
      if (box.width < 1 || box.height < 1) return null;
      const x = Math.round(box.left);
      const y = Math.round(box.top);
      return {
        x,
        y,
        width: Math.max(1, Math.round(box.right) - x),
        height: Math.max(1, Math.round(box.bottom) - y),
      };
    }
    function guideRects() {
      const node = guide.value;
      if (!node) return [];
      const box = node.getBoundingClientRect();
      const x = Math.round(box.left);
      const y = Math.round(box.top);
      const width = Math.round(box.right) - x;
      const height = Math.round(box.bottom) - y;
      const style = window.getComputedStyle(node);
      const edge = Math.ceil(parseFloat(style.getPropertyValue('--capture-glass-edge')));
      if (width < 1 || height < 1) return [];
      const rects =
        width < edge * 2 || height < edge * 2
          ? [{ x, y, width, height }]
          : [
              { x, y, width, height: edge },
              { x, y: y + height - edge, width, height: edge },
              { x, y, width: edge, height },
              { x: x + width - edge, y, width: edge, height },
            ];
      const label = domRect(tag.value);
      if (label) rects.push(label);
      return rects;
    }
    function applyShape() {
      if (!alive) return;
      const rects = [];
      const panel = domRect(pane.value);
      if (panel) rects.push(panel);
      if (guideVisible.value) rects.push(...guideRects());
      // 画图时整屏都要接收指针，否则录制窗口还是只在控制条上命中。
      if (annotating.value) {
        const full = domRect(inkCanvas.value);
        if (full) rects.push(full);
      }
      const snapshot = JSON.stringify(rects);
      if (snapshot === lastShape) return;
      lastShape = snapshot;
      Promise.resolve(api.recordingControl('shape', rects)).catch(() => {});
    }
    function syncShape() {
      if (!alive || shapeRaf) return;
      shapeRaf = requestAnimationFrame(() => {
        shapeRaf = 0;
        applyShape();
      });
    }
    function inkScale() {
      const bounds = props.display?.bounds;
      return {
        sx: bounds?.width > 0 ? props.display.width / bounds.width : 1,
        sy: bounds?.height > 0 ? props.display.height / bounds.height : 1,
      };
    }
    function inkPoint(event) {
      const { sx, sy } = inkScale();
      return { x: Math.round(event.clientX * sx), y: Math.round(event.clientY * sy) };
    }
    function drawInkStroke(ctx, stroke, sx, sy) {
      if (!stroke || !Array.isArray(stroke.points) || stroke.points.length < 2) return;
      const points = stroke.points;
      const lineWidth = Math.max(1, (Number(stroke.width) || 4) / sx);
      ctx.strokeStyle = stroke.color || '#ff4d4f';
      ctx.lineWidth = lineWidth;
      ctx.beginPath();
      if (stroke.tool === 'rect') {
        const a = points[0];
        const b = points[points.length - 1];
        ctx.rect(
          Math.min(a.x, b.x) / sx,
          Math.min(a.y, b.y) / sy,
          Math.abs(b.x - a.x) / sx,
          Math.abs(b.y - a.y) / sy
        );
      } else if (stroke.tool === 'arrow') {
        const a = points[0];
        const b = points[points.length - 1];
        const ax = a.x / sx;
        const ay = a.y / sy;
        const bx = b.x / sx;
        const by = b.y / sy;
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        const angle = Math.atan2(by - ay, bx - ax);
        const head = Math.max(10, lineWidth * 4.2);
        ctx.moveTo(bx, by);
        ctx.lineTo(bx - head * Math.cos(angle - 0.46), by - head * Math.sin(angle - 0.46));
        ctx.moveTo(bx, by);
        ctx.lineTo(bx - head * Math.cos(angle + 0.46), by - head * Math.sin(angle + 0.46));
      } else {
        ctx.moveTo(points[0].x / sx, points[0].y / sy);
        for (let index = 1; index < points.length; index += 1) {
          ctx.lineTo(points[index].x / sx, points[index].y / sy);
        }
      }
      ctx.stroke();
    }
    function drawInkPreview(now = performance.now()) {
      const node = inkCanvas.value;
      if (!node) return;
      const ctx = node.getContext('2d');
      if (!ctx) return;
      const { sx, sy } = inkScale();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, node.width, node.height);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const stroke of inkStrokes.value) drawInkStroke(ctx, stroke, sx, sy);
      if (inkDrawing) drawInkStroke(ctx, inkDrawing, sx, sy);
      if (laserTrail.length) {
        window.MiCaptureStream.drawLaserTrail(ctx, laserTrail, now, {
          sx: 1 / sx, sy: 1 / sy, scale: laserOverlay.size, color: laserOverlay.color,
        });
      }
      ctx.restore();
    }
    function fitInkCanvas() {
      const node = inkCanvas.value;
      if (!node) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const width = Math.round(window.innerWidth * dpr);
      const height = Math.round(window.innerHeight * dpr);
      if (node.width !== width || node.height !== height) {
        node.width = width;
        node.height = height;
      }
      drawInkPreview();
    }
    function laserFromEvent(event) {
      if (!annotating.value || inkTool.value !== 'laser') return;
      const point = inkPoint(event);
      const last = laserTrail[laserTrail.length - 1];
      if (!laserLifted && last && last.x === point.x && last.y === point.y) return;
      laserTrail.push({ ...point, at: performance.now(), start: laserLifted });
      laserLifted = false;
      if (laserTrail.length > 96) laserTrail.splice(0, laserTrail.length - 96);
      if (!laserRaf) laserRaf = requestAnimationFrame(animateLaser);
    }
    function animateLaser(now) {
      laserRaf = 0;
      if (!annotating.value || inkTool.value !== 'laser') return;
      drawInkPreview(now);
      if (laserTrail.length) laserRaf = requestAnimationFrame(animateLaser);
    }
    function stopLaser() {
      if (laserRaf) cancelAnimationFrame(laserRaf);
      laserRaf = 0;
      laserTrail.length = 0;
      laserLifted = true;
      drawInkPreview();
    }
    function inkLeave() {
      // 离开画布后让旧尾迹继续衰减，回来时另起一段。
      laserLifted = true;
    }
    function inkDown(event) {
      if (!annotating.value || event.button !== 0) return;
      event.preventDefault();
      if (inkTool.value === 'laser') {
        laserFromEvent(event);
        return;
      }
      try {
        inkCanvas.value?.setPointerCapture(event.pointerId);
      } catch {}
      inkDrawing = {
        tool: inkTool.value,
        color: inkColor.value,
        width: 4,
        points: [inkPoint(event)],
      };
      // 录制画布按自身帧率读取同一笔，移动时无需反复复制整条轨迹。
      stream?.setInkDraft(inkDrawing);
      drawInkPreview();
    }
    function inkMove(event) {
      if (!annotating.value) return;
      if (inkTool.value === 'laser') {
        event.preventDefault();
        laserFromEvent(event);
        return;
      }
      if (!inkDrawing) return;
      event.preventDefault();
      const point = inkPoint(event);
      const points = inkDrawing.points;
      const last = points[points.length - 1];
      if (inkDrawing.tool === 'pen') {
        if (Math.abs(point.x - last.x) + Math.abs(point.y - last.y) < 2) return;
        points.push(point);
      } else {
        if (points.length === 1) points.push(point);
        else points[1] = point;
      }
      drawInkPreview();
    }
    function syncInk() {
      stream?.setInk?.(
        inkStrokes.value.map((stroke) => ({
          tool: stroke.tool,
          color: stroke.color,
          width: stroke.width,
          points: stroke.points.map((point) => ({ x: point.x, y: point.y })),
        }))
      );
    }
    function inkUp(event) {
      if (!inkDrawing) return;
      try {
        const point = inkPoint(event);
        const points = inkDrawing.points;
        if (points.length === 1) points.push(point);
        else if (inkDrawing.tool !== 'pen') points[1] = point;
        else points.push(point);
        inkStrokes.value.push(inkDrawing);
      } finally {
        discardInkDraft();
      }
      syncInk();
      drawInkPreview();
    }
    function inkCancel() {
      if (!inkDrawing) return;
      discardInkDraft();
      drawInkPreview();
    }
    function discardInkDraft() {
      inkDrawing = null;
      stream?.setInkDraft(null);
    }
    function setInkTool(id) {
      const next = inkTools.some((tool) => tool.id === id) ? id : 'pen';
      if (next === inkTool.value) return;
      inkTool.value = next;
      discardInkDraft();
      if (next === 'laser') {
        if (!laserRaf) laserRaf = requestAnimationFrame(animateLaser);
      } else {
        stopLaser();
      }
      drawInkPreview();
    }
    function setInkColor(color) {
      inkColor.value = inkColors.some((swatch) => swatch.value === color) ? color : '#ff4d4f';
    }
    function undoInk() {
      if (!inkStrokes.value.length) return;
      inkStrokes.value.pop();
      syncInk();
      drawInkPreview();
    }
    function clearInk() {
      if (!inkStrokes.value.length) return;
      inkStrokes.value = [];
      syncInk();
      drawInkPreview();
    }
    function showLiveMessage(text, duration = 2600) {
      window.clearTimeout(liveMessageTimer);
      message.value = text;
      if (!duration) return;
      liveMessageTimer = window.setTimeout(() => {
        if (message.value === text) message.value = '';
      }, duration);
    }
    function toggleAnnotate() {
      if (!['running', 'paused'].includes(state.value)) return;
      annotating.value = !annotating.value;
      discardInkDraft();
      if (annotating.value) {
        showLiveMessage('拖动鼠标绘制，按 Esc 完成标注', 3500);
        nextTick(() => {
          fitInkCanvas();
          drawInkPreview();
          if (inkTool.value === 'laser' && !laserRaf) laserRaf = requestAnimationFrame(animateLaser);
          syncShape();
        });
      } else {
        if (toolbox.value?.contains(document.activeElement)) annotateButton.value?.focus();
        stopLaser();
        showLiveMessage('', 0);
      }
      syncShape();
    }
    async function takeSnapshot() {
      if (!stream || !['running', 'paused'].includes(state.value)) return;
      try {
        const blob = await stream.snapshot();
        if (!blob) throw new Error('empty');
        const result = await api.recordingControl(
          'screenshot',
          new Uint8Array(await blob.arrayBuffer())
        );
        if (!result || result.ok === false) throw new Error('save failed');
        showLiveMessage('截图已保存：' + result.path, 4000);
      } catch {
        showLiveMessage('截图失败，请检查保存目录');
      }
    }
    watch(state, (value) => {
      if (value !== 'setup') qualityMenu.value = '';
      if (!['running', 'paused'].includes(value) && annotating.value) {
        annotating.value = false;
        discardInkDraft();
        stopLaser();
      }
    });
    const resizeObserver = new ResizeObserver(syncShape);
    watch(
      [pane, guide],
      (next, previous) => {
        const [nextPane, nextGuide] = next;
        const [prevPane, prevGuide] = previous || [];
        if (prevPane && prevPane !== nextPane) resizeObserver.unobserve(prevPane);
        if (prevGuide && prevGuide !== nextGuide) resizeObserver.unobserve(prevGuide);
        if (nextPane && nextPane !== prevPane) resizeObserver.observe(nextPane);
        if (nextGuide && nextGuide !== prevGuide) resizeObserver.observe(nextGuide);
      },
      { flush: 'post' }
    );
    onMounted(() => {
      if (pane.value) resizeObserver.observe(pane.value);
      if (guide.value) resizeObserver.observe(guide.value);
      window.addEventListener('resize', fitInkCanvas);
      document.addEventListener('pointerdown', closeQualityOnOutside, true);
      if (typeof api.onRecordingCommand === 'function') {
        offCommand = api.onRecordingCommand((command) => {
          if (state.value !== 'running' && state.value !== 'paused') return;
          if (command === 'toggle') toggle();
          else if (command === 'stop') finish();
        });
      }
      if (typeof api.onRecordingInput === 'function') {
        offInput = api.onRecordingInput((payload) => stream?.input?.(payload));
      }
      syncShape();
    });
    onUpdated(syncShape);
    // 录屏面板的键鼠开关与设置页共用三个字段，所以主进程也会对录屏窗口放行 settings:update。
    function persistInput() {
      const patch = {
        recordingShowMouse: mouseOn.value,
        recordingMouseEffect: mouseKind.value,
        recordingShowKeys: keysOn.value,
        recordingResolution: resolution.value,
        recordingFps: fps.value,
        recordingQuality: quality.value,
      };
      // 通知父组件同步 prefs：重新框选会让本组件重挂载，不能丢掉刚在本窗口改过的开关。
      emit('input-settings', patch);
      Promise.resolve(api.updateSettings(patch)).catch(() => {});
    }
    function toggleMouse() {
      mouseOn.value = !mouseOn.value;
      persistInput();
    }
    function toggleKeys() {
      keysOn.value = !keysOn.value;
      persistInput();
    }
    function setMouseKind(kind) {
      mouseKind.value = kind === 'circle' ? 'circle' : 'ripple';
      persistInput();
    }
    function gamePreset() {
      resolution.value = '4k';
      fps.value = 60;
      quality.value = 'high';
      persistInput();
    }
    function toggleQualityMenu(name) {
      if (!qualityControls.some((control) => control.id === name)) return;
      qualityMenu.value = qualityMenu.value === name ? '' : name;
    }
    function openQualityMenu(name) {
      if (!qualityControls.some((control) => control.id === name)) return;
      qualityMenu.value = name;
      nextTick(() => {
        const selected = document.querySelector(
          `.recording-select-menu[data-menu="${name}"] .recording-select-option[aria-selected="true"]`
        );
        (selected || document.querySelector(
          `.recording-select-menu[data-menu="${name}"] .recording-select-option`
        ))?.focus();
      });
    }
    function closeQualityMenu() {
      qualityMenu.value = '';
    }
    function moveQualityFocus(step) {
      if (!qualityMenu.value) return;
      const options = [...document.querySelectorAll(
        `.recording-select-menu[data-menu="${qualityMenu.value}"] .recording-select-option`
      )];
      if (!options.length) return;
      const current = options.indexOf(document.activeElement);
      const next = (current + step + options.length) % options.length;
      options[next]?.focus();
    }
    function chooseQuality(name, value) {
      if (name === 'resolution') resolution.value = value;
      else if (name === 'fps') fps.value = Number(value);
      else if (name === 'quality') quality.value = value;
      qualityMenu.value = '';
      persistInput();
      nextTick(() => {
        document.querySelector(`.recording-select-trigger[data-quality="${name}"]`)?.focus();
      });
    }
    function closeQualityOnOutside(event) {
      if (!qualityMenu.value) return;
      if (event.target?.closest?.('.recording-select')) return;
      qualityMenu.value = '';
    }
    async function pick(id) {
      target.value = id;
      message.value = '';
      if (id !== 'window') return;
      windowId.value = '';
      loading.value = true;
      try {
        windows.value = await api.recordingWindows();
      } catch {
        message.value = '获取窗口失败，请重新选择';
      } finally {
        loading.value = false;
      }
    }
    function release() {
      clearInterval(timer);
      if (recorder) {
        recorder.onstop = recorder.ondataavailable = recorder.onerror = null;
        if (recorder.state !== 'inactive') recorder.stop();
        recorder = null;
      }
      stream?.dispose();
      stream = null;
      mediaStream = null;
      stopAction = 'finish';
      lastShape = '';
    }
    function cancel() {
      if (
        !saved.value &&
        ['running', 'paused', 'splitting', 'preview'].includes(state.value) &&
        !discard.value
      ) {
        discard.value = true;
        return;
      }
      release();
      emit('cancel');
    }
    expose({
      escape() {
        if (state.value === 'setup') {
          if (qualityMenu.value) {
            qualityMenu.value = '';
            return;
          }
          emit('close');
        } else if (annotating.value) toggleAnnotate();
        else if (state.value !== 'saving' && !saving.value) cancel();
      },
    });
    function fail(reason) {
      release();
      message.value = reason;
      state.value = 'setup';
    }
    function partTime(seconds) {
      return new Date(Math.max(0, Number(seconds) || 0) * 1000).toISOString().slice(11, 19);
    }
    function viewPart(index) {
      const part = segments.value[index];
      if (!part) return;
      viewing.value = index;
      url.value = part.url;
    }
    // 把当前分段用原生进度条读到的真实时长写回去，头部与分段按钮才会和视频轨一致。
    function syncVideoDuration() {
      const video = player.value;
      if (!video || state.value !== 'preview') return;
      const seconds = video.duration;
      if (!Number.isFinite(seconds) || seconds <= 0) return;
      const part = segments.value[viewing.value];
      if (part) part.seconds = seconds;
    }
    function onVideoMetadata() {
      const video = player.value;
      if (!video) return;
      if (Number.isFinite(video.duration)) {
        syncVideoDuration();
        return;
      }
      if (video.duration !== Infinity) return;
      // Chromium 对 MediaRecorder 生成的 WebM 不写 Duration（读出来是 Infinity），
      // 原生进度条因此拿不到总时长。跳到极大位置可迫使它扫描全部分簇并回填真实时长。
      const settle = () => {
        if (video !== player.value || !Number.isFinite(video.duration)) return;
        video.removeEventListener('timeupdate', settle);
        video.removeEventListener('durationchange', settle);
        syncVideoDuration();
        video.currentTime = 0;
      };
      video.addEventListener('timeupdate', settle);
      video.addEventListener('durationchange', settle);
      video.currentTime = 1e101;
    }
    let measureToken = 0;
    // 隐藏的 <video> 只为读取其它分段的真实时长：预览只加载当前段，其余分段的
    // MediaRecorder WebM 同样没有写 Duration，也要用大跳转逼 Chromium 扫出时长。
    function probeDuration(url) {
      return new Promise((resolve) => {
        const probe = document.createElement('video');
        let settled = false;
        let timeout = 0;
        const done = (seconds) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          probe.removeAttribute('src');
          probe.load();
          resolve(seconds);
        };
        timeout = setTimeout(() => done(0), 5000);
        probe.preload = 'metadata';
        probe.muted = true;
        probe.addEventListener('error', () => done(0), { once: true });
        probe.addEventListener(
          'loadedmetadata',
          () => {
            if (Number.isFinite(probe.duration)) return done(probe.duration);
            if (probe.duration !== Infinity) return done(0);
            const settle = () => {
              if (!Number.isFinite(probe.duration)) return;
              probe.removeEventListener('timeupdate', settle);
              probe.removeEventListener('durationchange', settle);
              done(probe.duration);
            };
            probe.addEventListener('timeupdate', settle);
            probe.addEventListener('durationchange', settle);
            probe.currentTime = 1e101;
          },
          { once: true }
        );
        probe.src = url;
      });
    }
    async function measureSegments() {
      const token = ++measureToken;
      for (const part of [...segments.value]) {
        const seconds = await probeDuration(part.url);
        if (token !== measureToken) return;
        if (seconds > 0) part.seconds = seconds;
      }
    }
    function armRecorder(media) {
      const mime =
        ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(
          (type) => typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(type)
        ) || 'video/webm';
      const bitrate = stream && typeof stream.info === 'function' ? stream.info().bitrate : 0;
      const options = { mimeType: mime };
      if (bitrate > 0) options.videoBitsPerSecond = bitrate;
      recorder = new MediaRecorder(media, options);
      recorder.onerror = () => fail('编码失败，请更换录制区域');
      recorder.ondataavailable = (event) => {
        if (!event.data.size) return;
        writes = writes
          .then(async () => {
            const bytes = new Uint8Array(await event.data.arrayBuffer());
            if (stream) await api.recordingControl('append', bytes);
          })
          .catch(() => fail('写入失败，请检查保存目录和磁盘空间'));
      };
      recorder.onstop = () => {
        if (stopAction === 'split') completeSplit();
        else preview();
      };
    }
    function tick() {
      if (state.value !== 'running') return;
      elapsed.value = accumulated + performance.now() - started;
      if (segmentMs.value > 0 && elapsed.value - splitBoundary >= segmentMs.value) split();
    }
    async function split() {
      if (state.value !== 'running') return;
      elapsed.value = accumulated + performance.now() - started;
      accumulated = elapsed.value;
      stopAction = 'split';
      state.value = 'splitting';
      clearInterval(timer);
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } catch {
        fail('分段失败，请重新选择录制区域');
      }
    }
    async function completeSplit() {
      try {
        await writes;
        const previous = await api.recordingControl('finish');
        if (!previous) throw new Error('finish failed');
        const seconds = Math.max(0, Math.round((elapsed.value - splitBoundary) / 1000));
        segments.value.push({ url: previous, seconds });
        splitBoundary = elapsed.value;
        const next = await api.recordingControl('segment');
        if (!next) throw new Error('segment failed');
        armRecorder(mediaStream);
        recorder.start(1000);
        started = performance.now();
        stopAction = 'finish';
        state.value = 'running';
        timer = setInterval(tick, 250);
      } catch {
        fail('分段失败，请重新选择录制区域');
      }
    }
    async function start() {
      state.value = 'preparing';
      count.value = 3;
      elapsed.value = accumulated = 0;
      splitBoundary = 0;
      segments.value = [];
      measureToken++;
      viewing.value = 0;
      saved.value = false;
      saving.value = false;
      writes = Promise.resolve();
      discard.value = false;
      message.value = '';
      stream = window.MiCaptureStream('video', props.display, props.selection);
      try {
        const media = await stream.start({
          region: target.value === 'region',
          windowId: target.value === 'window' ? windowId.value : '',
          audio: audio.value,
          mic: mic.value,
          ended: finish,
          mouseEffect: mouseOn.value ? mouseKind.value : '',
          showKeys: keysOn.value,
          fps: fps.value,
          resolution: resolution.value,
          quality: quality.value,
        });
        if (!stream) return;
        stream.setLaserOverlay(laserOverlay);
        mediaStream = media;
        armRecorder(media);
        state.value = 'countdown';
        timer = setInterval(() => {
          if (--count.value > 0) return;
          clearInterval(timer);
          try {
            recorder.start(1000);
            started = performance.now();
            state.value = 'running';
            timer = setInterval(tick, 250);
          } catch {
            fail('无法开始录制，请检查窗口');
          }
        }, 1000);
      } catch (error) {
        console.error('recording start failed', error.name, error.message);
        fail(
          error.name === 'NotAllowedError'
            ? '未获得录制权限，请检查设备授权'
            : '无法录制，请检查窗口、声音设备和保存目录'
        );
      }
    }
    function toggle() {
      discard.value = false;
      if (state.value === 'running') {
        accumulated += performance.now() - started;
        recorder.pause();
        state.value = 'paused';
      } else {
        started = performance.now();
        recorder.resume();
        state.value = 'running';
      }
    }
    function finish() {
      if (state.value === 'splitting' || state.value === 'saving') return;
      if (!recorder || state.value === 'countdown') return fail('采集源已关闭，请重新选择');
      if (state.value === 'running') {
        elapsed.value = accumulated + performance.now() - started;
      }
      if (recorder.state !== 'inactive') recorder.stop();
      state.value = 'saving';
      clearInterval(timer);
    }
    async function preview() {
      try {
        clearInterval(timer);
        stream.stop();
        await writes;
        if (!stream) return;
        const last = await api.recordingControl('finish');
        if (!last) throw new Error('finish failed');
        const seconds = Math.max(0, Math.round((elapsed.value - splitBoundary) / 1000));
        segments.value.push({ url: last, seconds });
        viewing.value = segments.value.length - 1;
        url.value = last;
        discard.value = false;
        state.value = 'preview';
        void measureSegments();
      } catch {
        fail('无法生成视频，请检查保存目录');
      }
    }
    async function save(reveal) {
      saving.value = true;
      try {
        const paths = await api.recordingControl('save', reveal);
        message.value = (Array.isArray(paths) ? paths : paths ? [paths] : []).join('\n') || '已保存';
        saved.value = true;
      } catch {
        message.value = '保存失败，请检查磁盘空间后重试';
      } finally {
        saving.value = false;
      }
    }
    onBeforeUnmount(() => {
      alive = false;
      window.removeEventListener('resize', fitInkCanvas);
      document.removeEventListener('pointerdown', closeQualityOnOutside, true);
      if (laserRaf) cancelAnimationFrame(laserRaf);
      laserRaf = 0;
      window.clearTimeout(liveMessageTimer);
      if (typeof offCommand === 'function') offCommand();
      if (typeof offInput === 'function') offInput();
      if (shapeRaf) cancelAnimationFrame(shapeRaf);
      resizeObserver.disconnect();
      release();
      // 离开录屏面板后恢复整窗外形；截图舞台本身需要整屏接收框选。
      Promise.resolve(api.recordingControl('shape', null)).catch(() => {});
    });
    return {
      modes,
      icons,
      target,
      windowId,
      windows,
      loading,
      audio,
      mic,
      mouseOn,
      mouseKind,
      keysOn,
      resolution,
      fps,
      quality,
      qualityMenu,
      qualityControls,
      qualityOptions,
      qualityValues,
      qualityLabels,
      state,
      message,
      ready,
      pane,
      guide,
      tag,
      guideVisible,
      guideLabelVisible,
      guideStyle,
      status,
      time,
      previewTime,
      player,
      inkCanvas,
      annotateButton,
      toolbox,
      annotating,
      inkTool,
      inkColor,
      laserSize,
      laserColor,
      laserColors,
      inkStrokes,
      inkTools,
      inkColors,
      count,
      segments,
      viewing,
      segmentMs,
      discard,
      saved,
      saving,
      url,
      pick,
      toggleMouse,
      toggleKeys,
      setMouseKind,
      gamePreset,
      toggleQualityMenu,
      openQualityMenu,
      closeQualityMenu,
      moveQualityFocus,
      chooseQuality,
      inkDown,
      inkMove,
      inkUp,
      inkCancel,
      inkLeave,
      setInkTool,
      setInkColor,
      undoInk,
      clearInk,
      toggleAnnotate,
      takeSnapshot,
      start,
      toggle,
      finish,
      split,
      viewPart,
      partTime,
      onVideoMetadata,
      cancel,
      save,
    };
  },
};
