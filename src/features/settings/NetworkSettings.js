// 只在进入「网络」页后读取代理状态。操作和独立窗口共用同一份主进程状态。
(function () {
  const { ref, computed, watch, onMounted, onBeforeUnmount } = Vue;
  const STATUS = { stopped: '已停止', starting: '启动中', running: '运行中', stopping: '停止中', error: '运行异常' };
  const MODES = { rule: '规则', global: '全局', direct: '直连' };

  window.MiNetworkSettings = {
    props: { visible: Boolean },
    emits: ['open'],
    template: `
      <div class="settings-body network-settings">
        <section class="field">
          <div class="network-controls">
            <div class="network-status" :class="{ running }" role="status">
              <b>{{ state ? status : '网络代理' }}</b>
              <small>{{ hint }}</small>
            </div>
            <button type="button" class="btn" :class="running ? 'ghost' : 'primary'"
              :disabled="busy || (!running && !ready)" @click="toggleRuntime">
              {{ running ? '停止代理' : '启动代理' }}
            </button>
            <button type="button" class="btn ghost" @click="$emit('open')">
              打开网络代理
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7M7 7h10v10"/></svg>
            </button>
          </div>
          <dl v-if="state" class="network-summary">
            <div><dt>当前订阅</dt><dd>{{ profile?.name || '未选择' }}</dd></div>
            <div><dt>剩余流量</dt><dd>{{ remaining }}</dd></div>
            <div><dt>节点数量</dt><dd>{{ profile ? (profile.nodeCount ?? '动态获取') : '—' }}</dd></div>
            <div><dt>混合端口</dt><dd>{{ state.runningPort || state.mixedPort }}</dd></div>
            <div v-if="running" class="network-current">
              <dt title="访问 www.gstatic.com 时实际使用的节点，其他网站可能走不同线路">当前节点</dt>
              <dd>
                <span :title="nodeName">{{ nodeName }}</span>
                <output aria-label="当前节点延迟">{{ delayText }}</output>
                <button type="button" class="settings-link" :disabled="busy || testing" @click="refreshDelay"
                  title="只测试当前线路的延迟，不下载测速文件">刷新延迟</button>
              </dd>
            </div>
          </dl>
          <p v-if="error || state?.lastError || state?.portConflict" class="network-error" role="alert">
            {{ error || state.lastError || '混合端口冲突。' }}
            <button v-if="state?.portConflict && !running" class="settings-link" type="button"
              :disabled="busy || !ready" @click="startWithFreePort">本次使用空闲端口启动</button>
          </p>
        </section>
        <section v-if="state" class="field">
          <div class="field-title">代理模式</div>
          <div class="seg" role="group" aria-label="代理模式">
            <button v-for="(label, mode) in modes" :key="mode" type="button" :class="{ active: state.mode === mode }"
              :disabled="busy" :aria-pressed="state.mode === mode" @click="setMode(mode)">{{ label }}</button>
          </div>
          <label class="network-toggle">
            <span><b>系统代理</b><small>{{ running ? '让遵循 Windows 代理设置的应用通过当前线路连接。' : '启动代理后可开启。' }}</small></span>
            <input class="mi-toggle" type="checkbox" :checked="state.systemProxy" :disabled="busy || (!running && !state.systemProxy)"
              @click.prevent="setSystemProxy(!state.systemProxy)" />
          </label>
          <label class="network-toggle">
            <span><b>TUN 虚拟网卡</b><small>{{ tunHint }}</small></span>
            <input class="mi-toggle" type="checkbox" :checked="state.tun.enabled" :disabled="busy || (!ready && !state.tun.enabled)"
              @click.prevent="setTun(!state.tun.enabled)" />
          </label>
          <button v-if="running && state.tun.pending" type="button" class="settings-link" :disabled="busy" @click="setTun(true)">重新请求管理员授权</button>
        </section>
      </div>
    `,
    setup(props) {
      const api = window.mimoon;
      const state = ref(null);
      const pending = ref(false);
      const error = ref('');
      const latency = ref(null);
      const testing = ref(false);
      const profile = computed(() => state.value?.profiles.find((p) => p.active));
      const running = computed(() => state.value?.status === 'running');
      const ready = computed(() => Boolean(state.value?.core.installed && profile.value));
      const busy = computed(() => pending.value || state.value?.busy);
      const status = computed(() => STATUS[state.value.status]);
      const nodeName = computed(() => {
        const name = latency.value?.node;
        if (state.value?.mode === 'direct' || name === 'DIRECT') return '直连';
        if (name) return name;
        return testing.value ? '正在识别…' : '未识别';
      });
      const delayText = computed(() => {
        if (testing.value) return '测试中…';
        const result = latency.value;
        if (result?.delay) return result.delay + ' ms';
        return result?.error || '—';
      });
      const remaining = computed(() => {
        const bytes = profile.value?.usage?.remaining;
        if (bytes == null) return profile.value?.sourceType === 'url' ? '暂未提供' : '—';
        return bytes === 0 ? '0 B' : window.MiSystemMonitor.formatBytes(bytes, 2);
      });
      const hint = computed(() => {
        const current = state.value;
        if (!current) return error.value ? '未能读取状态' : '正在读取状态…';
        if (current.busyLabel) return current.busyLabel;
        if (!current.core.installed) return '请打开网络代理，下载 mihomo 内核。';
        if (!profile.value) return '请打开网络代理，添加并启用订阅。';
        return 'mihomo ' + current.core.version;
      });
      const tunHint = computed(() => {
        const tun = state.value.tun;
        if (running.value && tun.pending) return '尚未生效，请重新授权。';
        const action = running.value ? '切换时会重启内核。' : '启动代理后生效。';
        const authorization = tun.admin ? '' : '启用 TUN 需要 Windows 管理员授权。';
        return action + authorization;
      });

      let delayRequest = 0;
      async function refreshDelay() {
        if (!props.visible || !running.value || testing.value) return;
        const request = ++delayRequest;
        testing.value = true;
        try {
          const result = await api.networkTestCurrentProxy();
          if (request === delayRequest) latency.value = result;
        } catch {
          if (request === delayRequest) latency.value = { error: '测试失败' };
        } finally {
          if (request === delayRequest) testing.value = false;
        }
      }

      // 只在页面可见且实际线路变化时触发，避免同一次操作的多次状态广播重复发请求。
      watch([() => props.visible, running, () => state.value?.activeProfileId,
        () => state.value?.mode, () => state.value?.routeVersion], () => {
        delayRequest++;
        latency.value = null;
        testing.value = false;
        refreshDelay();
      });

      let unsubscribe;
      async function run(action) {
        if (pending.value) return;
        pending.value = true;
        error.value = '';
        try {
          state.value = await action();
        } catch (reason) {
          error.value = String(reason.message || reason).replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');
        } finally {
          pending.value = false;
        }
      }

      onMounted(() => {
        unsubscribe = api.onNetworkState((snapshot) => {
          state.value = snapshot;
          error.value = '';
        });
        return run(api.getNetworkState);
      });
      onBeforeUnmount(() => {
        delayRequest++;
        unsubscribe?.();
      });

      return {
        state, status, profile, remaining, running, busy, ready, error, hint, tunHint,
        nodeName, delayText, testing, refreshDelay,
        modes: MODES,
        toggleRuntime: () => run(running.value ? api.networkStop : api.networkStart),
        startWithFreePort: () => run(() => api.networkStart(true)),
        setMode(mode) {
          if (mode !== state.value.mode) return run(() => api.networkSetMode(mode));
        },
        setSystemProxy: (enabled) => run(() => api.networkSetSystemProxy(enabled)),
        setTun: (enabled) => run(() => api.networkSetTun(enabled)),
      };
    },
  };
})();
