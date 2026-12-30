window.MiRecordingLibraryView = {
  emits: ['close', 'record'],
  template: `
    <aside ref="pane" class="recording-library capture-pane" @pointerdown.stop>
      <header class="recording-library-head">
        <span class="recording-library-badge" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M3 6.5A2.5 2.5 0 0 1 5.5 4h8A2.5 2.5 0 0 1 16 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-8A2.5 2.5 0 0 1 3 17.5v-11zm13 3.5 5-3v10l-5-3z"/></svg>
        </span>
        <div class="recording-library-heading">
          <strong>录屏列表</strong>
          <span>{{ entries.length }} 个视频</span>
        </div>
        <button type="button" class="recording-text-btn" @click="$emit('record')">新录屏</button>
        <button type="button" class="recording-text-btn" @click="$emit('close')">关闭</button>
      </header>
      <div class="recording-library-body">
        <div class="recording-library-list" role="list" aria-label="已保存的录屏">
          <article v-for="item in entries" :key="item.name" class="recording-library-item"
            :class="{ chosen: item.name === selectedName }">
            <template v-if="editing === item.name">
              <input v-model="draft" class="recording-library-rename" maxlength="120"
                aria-label="录屏文件名" @keydown.enter.prevent="rename(item)"
                @keydown.esc.prevent="stopRename" @click.stop>
              <div class="recording-library-item-actions">
                <button type="button" class="recording-text-btn" :disabled="busy" @click="rename(item)">保存</button>
                <button type="button" class="recording-text-btn" @click="stopRename">取消</button>
              </div>
            </template>
            <template v-else>
              <button type="button" class="recording-library-item-main" @click="choose(item)"
                :aria-pressed="item.name === selectedName">
                <span class="recording-library-play" aria-hidden="true">
                  <svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z"/></svg>
                </span>
                <span class="recording-library-copy">
                  <strong :title="item.name">{{ item.name }}</strong>
                  <span>{{ timeText(item.time) }} · {{ sizeText(item.size) }}</span>
                </span>
              </button>
              <div class="recording-library-item-actions">
                <button type="button" class="recording-text-btn" @click="startRename(item)">重命名</button>
                <button type="button" class="recording-text-btn recording-danger" @click="remove(item)">
                  {{ confirmRemove === item.name ? '确认删除' : '删除' }}
                </button>
              </div>
            </template>
          </article>
          <p v-if="!loading && !entries.length" class="recording-library-empty">
            还没有保存的录屏<br>点击「新录屏」开始录制
          </p>
          <p v-if="loading && !entries.length" class="recording-library-empty">正在读取录屏列表…</p>
        </div>
        <section class="recording-library-preview">
          <template v-if="selected">
            <div class="recording-library-player">
              <video :key="selected.url" :src="selected.url" controls preload="metadata"></video>
            </div>
            <div class="recording-library-meta">
              <strong :title="selected.name">{{ selected.name }}</strong>
              <span>{{ timeText(selected.time) }} · {{ sizeText(selected.size) }}</span>
            </div>
            <footer class="recording-library-tools">
              <button type="button" class="recording-text-btn" @click="reveal(selected)">打开所在目录</button>
              <button type="button" class="recording-text-btn" @click="startRename(selected)">重命名</button>
              <button type="button" class="recording-text-btn recording-danger" @click="remove(selected)">
                {{ confirmRemove === selected.name ? '确认删除' : '删除' }}
              </button>
            </footer>
            <div class="recording-library-export">
              <label>导出格式
                <select v-model="exportFormat" :disabled="exporting || busy" aria-label="导出格式">
                  <option value="mp4">MP4（H.264）</option>
                  <option value="webm">WebM（VP9）</option>
                  <option value="mkv">MKV（H.264）</option>
                </select>
              </label>
              <button type="button" class="recording-text-btn recording-export-btn"
                :disabled="exporting || busy" @click="exportVideo(selected)">
                {{ exporting ? '导出中 ' + exportPercent + '%' : '导出副本' }}
              </button>
            </div>
            <p class="recording-library-export-hint">
              {{ exporting ? '正在按原视频实时重编码，请保持窗口打开…' : '导出会在同一目录生成一个新文件，耗时约等于视频时长。' }}
            </p>
          </template>
          <p v-else class="recording-library-empty">选择一个视频查看</p>
        </section>
      </div>
      <p v-if="message" class="recording-library-message" role="status">{{ message }}</p>
    </aside>`,
  setup(_, { emit }) {
    const { ref, computed, nextTick, onMounted, onUpdated, onBeforeUnmount } = Vue;
    const api = window.mimoon;
    const pane = ref(null);
    const entries = ref([]);
    const loading = ref(true);
    const selectedName = ref('');
    const editing = ref('');
    const draft = ref('');
    const busy = ref(false);
    const message = ref('');
    const confirmRemove = ref('');
    const exportFormat = ref('mp4');
    const exporting = ref(false);
    const exportPercent = ref(0);
    let observer;
    let shapeRaf = 0;
    let lastShape = '';
    const selected = computed(
      () => entries.value.find((item) => item.name === selectedName.value) || null
    );

    // 只把列表面板这一块留在命中区域，列表外的桌面依然可以操作。
    function applyShape() {
      if (!pane.value) return;
      const rect = pane.value.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const shape = {
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
      const key = [shape.x, shape.y, shape.width, shape.height].join(',');
      if (key === lastShape) return;
      lastShape = key;
      Promise.resolve(api.recordingControl('shape', shape)).catch(() => {});
    }
    function syncShape() {
      if (shapeRaf) cancelAnimationFrame(shapeRaf);
      shapeRaf = requestAnimationFrame(() => {
        shapeRaf = 0;
        applyShape();
      });
    }

    function timeText(time) {
      return new Date(time).toLocaleString('zh-CN', {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    }
    function sizeText(size) {
      const bytes = Number(size) || 0;
      if (bytes < 1024) return bytes + ' B';
      if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
      return (bytes / 1024 / 1024).toFixed(1) + ' MB';
    }

    async function refresh() {
      try {
        const list = await api.recordingLibrary('list');
        entries.value = Array.isArray(list) ? list : [];
        if (!entries.value.some((item) => item.name === selectedName.value))
          selectedName.value = entries.value[0]?.name || '';
      } catch {
        message.value = '无法读取录屏列表，请检查保存目录';
      } finally {
        loading.value = false;
        nextTick(syncShape);
      }
    }
    function choose(item) {
      if (exporting.value) return;
      selectedName.value = item.name;
      confirmRemove.value = '';
      message.value = '';
    }
    function startRename(item) {
      if (exporting.value) return;
      editing.value = item.name;
      draft.value = item.name.replace(/\.webm$/i, '');
      confirmRemove.value = '';
      message.value = '';
      nextTick(() => {
        const input = pane.value?.querySelector('.recording-library-rename');
        input?.focus();
        input?.select();
      });
    }
    function stopRename() {
      editing.value = '';
      draft.value = '';
    }
    async function rename(item) {
      if (busy.value || exporting.value) return;
      const nextName = draft.value.trim();
      if (!nextName) {
        message.value = '请输入文件名';
        return;
      }
      busy.value = true;
      try {
        const result = await api.recordingLibrary('rename', {
          name: item.name,
          nextName,
        });
        if (!result?.ok) {
          message.value = result?.error || '重命名失败';
          return;
        }
        const target =
          result.entry?.name || (/\.webm$/i.test(nextName) ? nextName : nextName + '.webm');
        if (selectedName.value === item.name) selectedName.value = target;
        stopRename();
        await refresh();
        if (entries.value.some((entry) => entry.name === target)) selectedName.value = target;
        message.value = '已重命名';
      } catch {
        message.value = '重命名失败，请重试';
      } finally {
        busy.value = false;
      }
    }
    async function remove(item) {
      if (busy.value || exporting.value) return;
      if (confirmRemove.value !== item.name) {
        confirmRemove.value = item.name;
        message.value = '再次点击「确认删除」将删除这段录屏';
        return;
      }
      busy.value = true;
      try {
        const result = await api.recordingLibrary('remove', { name: item.name });
        if (!result?.ok) {
          message.value = result?.error || '删除失败';
          return;
        }
        confirmRemove.value = '';
        if (selectedName.value === item.name) selectedName.value = '';
        await refresh();
        message.value = '已删除';
      } catch {
        message.value = '删除失败，请重试';
      } finally {
        busy.value = false;
      }
    }
    async function reveal(item) {
      if (exporting.value) return;
      try {
        const result = await api.recordingLibrary('reveal', { name: item.name });
        if (!result?.ok) message.value = result?.error || '无法打开所在目录';
      } catch {
        message.value = '无法打开所在目录';
      }
    }

    // 用 Chromium 自带的解码/编码能力离线转存：video.captureStream() 原样提供画面与声音，
    // MediaRecorder 再按所选容器重编码，不引入 FFmpeg 或任何新依赖。
    function exportMime(format) {
      if (format === 'mp4') return MediaRecorder.isTypeSupported('video/mp4') ? 'video/mp4' : '';
      if (format === 'mkv') {
        return MediaRecorder.isTypeSupported('video/x-matroska;codecs=avc1')
          ? 'video/x-matroska;codecs=avc1'
          : '';
      }
      if (MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')) {
        return 'video/webm;codecs=vp9,opus';
      }
      return MediaRecorder.isTypeSupported('video/webm') ? 'video/webm' : '';
    }
    async function exportVideo(item) {
      if (!item || exporting.value || busy.value) return;
      const mime = exportMime(exportFormat.value);
      if (!mime) {
        message.value = '当前系统内核不支持导出该格式';
        return;
      }
      exporting.value = true;
      exportPercent.value = 0;
      message.value = '正在准备导出…';
      const video = document.createElement('video');
      video.preload = 'auto';
      video.playsInline = true;
      video.src = item.url;
      video.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:2px;height:2px';
      document.body.appendChild(video);
      let recorder = null;
      let audioContext = null;
      let sourceStream = null;
      let timer = 0;
      try {
        await new Promise((resolve, reject) => {
          video.addEventListener('loadedmetadata', resolve, { once: true });
          video.addEventListener('error', () => reject(new Error('无法读取视频')), { once: true });
          if (video.readyState >= 1) resolve();
        });
        sourceStream = video.captureStream();
        const tracks = [...sourceStream.getVideoTracks()];
        if (sourceStream.getAudioTracks().length) {
          try {
            audioContext = new AudioContext();
            const destination = audioContext.createMediaStreamDestination();
            audioContext.createMediaElementSource(video).connect(destination);
            await audioContext.resume();
            tracks.push(...destination.stream.getAudioTracks());
          } catch {
            // 无法接入 WebAudio 时仍只导出画面，不能因此丢掉整个导出。
          }
        }
        const stream = new MediaStream(tracks);
        const bitrate = window.MiCaptureStream?.bitrateFor?.(
          video.videoWidth,
          video.videoHeight,
          30,
          'high'
        );
        recorder = new MediaRecorder(
          stream,
          bitrate ? { mimeType: mime, videoBitsPerSecond: bitrate } : { mimeType: mime }
        );
        const chunks = [];
        recorder.ondataavailable = (event) => {
          if (event.data?.size) chunks.push(event.data);
        };
        const stopped = new Promise((resolve, reject) => {
          recorder.onstop = resolve;
          recorder.onerror = () => reject(new Error('导出编码失败'));
        });
        recorder.start(1000);
        timer = setInterval(() => {
          if (Number.isFinite(video.duration) && video.duration > 0) {
            exportPercent.value = Math.min(99, Math.round((video.currentTime / video.duration) * 100));
          }
        }, 250);
        await video.play();
        await new Promise((resolve, reject) => {
          video.addEventListener('ended', resolve, { once: true });
          video.addEventListener('error', () => reject(new Error('视频播放失败')), { once: true });
        });
        recorder.stop();
        await stopped;
        if (!chunks.length) throw new Error('没有可保存的画面');
        message.value = '正在保存导出文件…';
        const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
        const result = await api.recordingLibrary('export-save', {
          name: item.name,
          format: exportFormat.value,
          bytes,
        });
        if (!result?.ok) {
          message.value = result?.error || '导出失败，请检查保存目录';
          return;
        }
        exportPercent.value = 100;
        message.value = '已导出：' + result.name + '（' + sizeText(bytes.length) + '）';
      } catch {
        message.value = '导出失败：视频无法读取或当前系统不支持该格式';
      } finally {
        clearInterval(timer);
        if (recorder && recorder.state !== 'inactive') {
          try {
            recorder.stop();
          } catch {
            // 已经结束的 recorder 无需处理。
          }
        }
        sourceStream?.getTracks().forEach((track) => track.stop());
        if (audioContext) audioContext.close().catch(() => {});
        video.pause();
        video.removeAttribute('src');
        video.load();
        video.remove();
        exporting.value = false;
        exportPercent.value = 0;
      }
    }

    onMounted(() => {
      observer = new ResizeObserver(syncShape);
      if (pane.value) observer.observe(pane.value);
      syncShape();
      refresh();
    });
    onUpdated(syncShape);
    onBeforeUnmount(() => {
      observer?.disconnect();
      if (shapeRaf) cancelAnimationFrame(shapeRaf);
      Promise.resolve(api.recordingControl('shape', null)).catch(() => {});
    });
    return {
      pane,
      entries,
      loading,
      selectedName,
      selected,
      editing,
      draft,
      busy,
      message,
      confirmRemove,
      exportFormat,
      exporting,
      exportPercent,
      choose,
      startRename,
      stopRename,
      rename,
      remove,
      reveal,
      exportVideo,
      timeText,
      sizeText,
    };
  },
};
