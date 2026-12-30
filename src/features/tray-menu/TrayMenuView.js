// 托盘菜单：自绘紧凑菜单，去掉原生菜单预留的图标 / 勾选列留白。

(function () {
  const { reactive, ref, computed, watch, onMounted, onBeforeUnmount, nextTick } = Vue;

  const api = window.mimoon;
  const STATUS = { stopped: '已停止', starting: '启动中', running: '运行中', stopping: '停止中', error: '异常' };
  const MODES = { rule: '规则', global: '全局', direct: '直连' };

  const DEFAULT_STATE = {
    autoStart: false,
    pureMode: false,
    noteOpen: false,
    clickThrough: false,
    updateLabel: '检查更新',
    placement: 'bottom',
    network: null,
  };

  const TrayMenuView = {
    template: `
      <div
        class="tray-menu"
        :class="'placement-' + state.placement"
        @pointerdown.self="close"
        @contextmenu.prevent
      >
        <section
          ref="panelRef"
          class="tray-menu-panel"
          role="menu"
          aria-label="miMoon 菜单"
          tabindex="-1"
          @mouseleave="scheduleCloseSub"
        >
          <button class="tray-item" type="button" role="menuitem" @click="run('workbench')" @mouseenter="closeSub">
            <span class="tray-label">工作台</span>
          </button>

          <button class="tray-item" type="button" role="menuitem" @click="run('calendar')" @mouseenter="closeSub">
            <span class="tray-label">日历</span>
          </button>

          <button class="tray-item" type="button" role="menuitem" @click="run('convert')" @mouseenter="closeSub">
            <span class="tray-label">格式转换</span>
          </button>

          <button
            class="tray-item tray-item--sub"
            type="button"
            role="menuitem"
            data-sub="note"
            aria-haspopup="menu"
            :aria-expanded="subOpen === 'note'"
            :class="{ open: subOpen === 'note' }"
            @click="openSub('note', true)"
            @mouseenter="openSub('note')"
          >
            <span class="tray-label">便签</span>
            <span class="tray-arrow" aria-hidden="true">›</span>
          </button>

          <button class="tray-item tray-item--sub" type="button" role="menuitem" data-sub="network"
            aria-haspopup="menu" :aria-expanded="subOpen === 'network'" :class="{ open: subOpen === 'network' }"
            @click="openSub('network', true)" @mouseenter="openSub('network')">
            <span class="tray-label">网络</span>
            <em class="tray-meta tray-network-status" :class="{ running }">{{ networkStatus }}</em>
            <span class="tray-arrow" aria-hidden="true">›</span>
          </button>

          <button class="tray-item" type="button" role="menuitem" @click="run('settings')" @mouseenter="closeSub">
            <span class="tray-label">设置</span>
          </button>

          <button
            class="tray-item"
            type="button"
            role="menuitemcheckbox"
            :aria-checked="state.pureMode === true"
            @click="run('pure-mode')"
            @mouseenter="closeSub"
          >
            <span class="tray-label">纯净模式</span>
            <em class="tray-meta tray-pure-state" :class="{ on: state.pureMode === true }">{{ state.pureMode === true ? '已开启' : '未开启' }}</em>
          </button>

          <button class="tray-item" type="button" role="menuitem" @click="run('autostart')" @mouseenter="closeSub">
            <span class="tray-label">开机自启</span>
            <em class="tray-meta">{{ state.autoStart ? '已开启' : '已关闭' }}</em>
          </button>

          <div class="tray-sep"></div>

          <button
            class="tray-item"
            type="button"
            role="menuitem"
            :title="state.updateLabel"
            @click="run('update')"
            @mouseenter="closeSub"
          >
            <span class="tray-label">{{ state.updateLabel }}</span>
          </button>

          <button class="tray-item" type="button" role="menuitem" @click="run('about')" @mouseenter="closeSub">
            <span class="tray-label">关于 miMoon</span>
          </button>

          <div class="tray-sep"></div>

          <button
            class="tray-item tray-item--danger"
            type="button"
            role="menuitem"
            @click="run('quit')"
            @mouseenter="closeSub"
          >
            <span class="tray-label">退出</span>
          </button>

          <div
            v-if="subOpen === 'note'"
            class="tray-menu-flyout"
            role="menu"
            aria-label="便签操作"
            @mouseenter="cancelCloseSub"
            @mouseleave="scheduleCloseSub"
          >
            <button class="tray-item tray-item--nested" type="button" role="menuitem" @click="run('note-open')">
              <span class="tray-label">打开便签</span>
            </button>
            <button
              class="tray-item tray-item--nested"
              type="button"
              role="menuitem"
              :disabled="!state.noteOpen"
              @click="run('note-through')"
            >
              <span class="tray-label">鼠标穿透</span>
              <em class="tray-meta">{{ state.clickThrough ? '开' : '关' }}</em>
            </button>
            <div class="tray-sep tray-sep--nested"></div>
            <button
              class="tray-item tray-item--nested"
              type="button"
              role="menuitem"
              :disabled="!state.noteOpen"
              @click="run('note-close')"
            >
              <span class="tray-label">关闭便签</span>
            </button>
          </div>

          <div v-else-if="subOpen === 'network'" class="tray-menu-flyout tray-network"
            role="menu" aria-label="网络操作" @mouseenter="cancelCloseSub" @mouseleave="scheduleCloseSub">
            <template v-if="network">
              <button class="tray-item" type="button" role="menuitem" :disabled="busy || (!running && !ready)"
                @click="changeNetwork(running ? 'stop' : 'start')">
                <span>{{ running ? '停止代理' : '启动代理' }}</span>
                <em v-if="busy" class="tray-meta">处理中…</em>
                <em v-else-if="running && network.runningPort" class="tray-meta">端口 {{ network.runningPort }}</em>
              </button>
              <small v-if="!ready" class="tray-network-hint">{{ network.installed ? '请先在仪表盘添加订阅' : '请先在仪表盘下载内核' }}</small>
              <button class="tray-item" type="button" role="menuitemcheckbox" :aria-checked="network.systemProxy"
                :disabled="busy || (!running && !network.systemProxy)" :title="running ? '系统代理' : '启动代理后可开启'"
                @click="changeNetwork('system-proxy', !network.systemProxy)">
                系统代理<span class="mi-toggle" aria-hidden="true"></span>
              </button>
              <button class="tray-item" type="button" role="menuitemcheckbox" :aria-checked="network.tun.enabled"
                :disabled="busy || (!ready && !network.tun.enabled)" aria-describedby="tray-tun-hint"
                @click="changeNetwork('tun', !network.tun.enabled)">
                TUN 模式<span class="mi-toggle" aria-hidden="true"></span>
              </button>
              <button v-if="running && network.tun.pending" id="tray-tun-hint" type="button" role="menuitem"
                class="tray-item tray-tun-retry" :disabled="busy" @click="changeNetwork('tun', true)">未生效，重新请求管理员授权</button>
              <small v-else id="tray-tun-hint" class="tray-network-hint">{{ tunHint }}</small>
              <div class="tray-sep"></div>
              <div class="tray-network-caption">代理模式</div>
              <div class="tray-modes" role="group" aria-label="代理模式">
                <button v-for="(label, mode) in modes" :key="mode" type="button" class="tray-item"
                  role="menuitemradio" :aria-checked="network.mode === mode" :disabled="busy"
                  @click="network.mode !== mode && changeNetwork('mode', mode)">{{ label }}</button>
              </div>
              <div v-if="running && quickGroups.length" class="tray-quick-nodes" role="group" aria-label="快速切换节点">
                <div class="tray-network-caption">代理组</div>
                <button v-if="primaryGroup" type="button" class="tray-item tray-node-summary"
                  role="menuitem" aria-haspopup="menu" :aria-expanded="nodeGroupName === primaryGroup.group"
                  :class="{ open: nodeGroupName === primaryGroup.group }" :disabled="busy"
                  :data-node-group="primaryGroup.group" :title="'当前节点：' + groupCurrentText(primaryGroup)"
                  @click="toggleNodeGroup(primaryGroup, $event)"
                  @keydown.right.prevent.stop="openNodeGroup(primaryGroup, true)">
                  <span class="tray-label tray-node-summary-label">当前节点</span>
                  <span class="tray-label tray-node-summary-value">{{ groupCurrentText(primaryGroup) }}</span>
                  <span class="tray-arrow" aria-hidden="true">›</span>
                </button>
                <div class="tray-group-list" role="group" aria-label="代理组">
                  <button v-for="group in quickGroups" :key="group.group" type="button"
                    class="tray-item tray-group-item" role="menuitem" aria-haspopup="menu"
                    :aria-expanded="nodeGroupName === group.group" :class="{ open: nodeGroupName === group.group }"
                    :disabled="busy" :data-node-group="group.group"
                    :title="group.group + ' · ' + (group.current || '未选择')"
                    @click="toggleNodeGroup(group, $event)"
                    @keydown.right.prevent.stop="openNodeGroup(group, true)">
                    <span class="tray-label">{{ group.group }}</span>
                    <em class="tray-meta tray-group-current">{{ group.current || '未选择' }}</em>
                    <span class="tray-arrow" aria-hidden="true">›</span>
                  </button>
                </div>
              </div>
              <button class="tray-item tray-profile-trigger" :class="{ open: profilesOpen }" type="button"
                role="menuitem" aria-haspopup="menu" :aria-expanded="profilesOpen"
                :disabled="busy || !network.profiles.length" :title="profileTitle" @click="toggleProfiles"
                @keydown.right.prevent.stop="openProfiles(true)">
                <span class="tray-label">切换订阅</span>
                <span class="tray-profile-name">{{ profileName }}</span>
                <span class="tray-arrow" aria-hidden="true">›</span>
              </button>
              <button class="tray-item tray-refresh-delays" type="button" role="menuitem"
                :disabled="busy || !running || !primaryGroup"
                @click="refreshNodeDelays(primaryGroup && primaryGroup.group)">
                <span>刷新节点延迟</span>
                <em v-if="primaryGroup && refreshingGroup === primaryGroup.group" class="tray-meta">测速中…</em>
              </button>
              <small v-if="networkError || network.error" class="tray-network-error" role="alert">{{ network.error || networkError }}</small>
              <div class="tray-sep"></div>
            </template>
            <button class="tray-item tray-dashboard" type="button" role="menuitem" @click="run({ network: 'dashboard' })">
              仪表盘<span aria-hidden="true">↗</span>
            </button>
          </div>

          <div v-if="subOpen === 'network' && profilesOpen && network && network.profiles.length"
            class="tray-menu-flyout tray-subflyout tray-profile-flyout" role="menu" aria-label="切换订阅"
            @mouseenter="cancelCloseSub" @mouseleave="scheduleCloseSub">
            <div class="tray-network-caption tray-sub-caption">
              <span class="tray-label">切换订阅</span>
            </div>
            <button v-for="profile in network.profiles" :key="profile.id" type="button" class="tray-item"
              role="menuitemradio" :aria-checked="profile.id === network.activeProfileId" :disabled="busy"
              :title="profile.name" @click="selectProfile(profile.id)">
              <span class="tray-label">{{ profile.name }}</span>
              <span v-if="profile.id === network.activeProfileId" class="tray-sub-check" aria-hidden="true">✓</span>
            </button>
          </div>

          <div v-if="subOpen === 'network' && activeGroup" class="tray-menu-flyout tray-subflyout tray-group-flyout"
            role="menu" :aria-label="activeGroup.group + ' 节点'"
            @mouseenter="cancelCloseSub" @mouseleave="scheduleCloseSub">
            <div class="tray-network-caption tray-sub-caption">
              <span class="tray-label" :title="activeGroup.group">{{ activeGroup.group }}</span>
              <em class="tray-meta">{{ activeGroup.current || '未选择' }}</em>
            </div>
            <div class="tray-node-list">
              <button v-for="node in activeGroup.nodes" :key="node.name" type="button"
                class="tray-item tray-node-item" role="menuitemradio" :aria-checked="node.current"
                :disabled="busy || node.current" :title="node.name" @click="chooseNode(activeGroup, node)">
                <span class="tray-label">{{ node.name }}</span>
                <span v-if="node.favorite" class="tray-node-star" title="已收藏" aria-label="已收藏">★</span>
                <span v-else-if="node.recent" class="tray-node-recent" title="最近使用">最近</span>
                <em v-if="node.delay != null" class="tray-meta tray-node-delay">{{ node.delay }} ms</em>
                <span v-if="node.current" class="tray-node-current" aria-hidden="true">✓</span>
              </button>
            </div>
            <button class="tray-item tray-node-refresh" type="button" role="menuitem" :disabled="busy"
              @click="refreshNodeDelays(activeGroup.group)">
              <span class="tray-label">刷新本组延迟</span>
              <em v-if="refreshingGroup === activeGroup.group" class="tray-meta">测速中…</em>
            </button>
            <button class="tray-item tray-node-more" type="button" role="menuitem" @click="openNodeDashboard()">
              <span class="tray-label">更多节点</span>
              <em v-if="activeGroup.hidden" class="tray-meta">还有 {{ activeGroup.hidden }} 个</em>
              <span class="tray-arrow" aria-hidden="true">↗</span>
            </button>
          </div>
        </section>
      </div>
    `,
    setup() {
      const state = reactive({ ...DEFAULT_STATE });
      const panelRef = ref(null);
      const subOpen = ref('');
      const profilesOpen = ref(false);
      const network = computed(() => state.network);
      const nodeQuick = computed(() => network.value?.nodeQuick || null);
      const networkStatus = computed(() => STATUS[network.value?.status] || '准备中');
      const running = computed(() => network.value?.status === 'running');
      const ready = computed(() => Boolean(network.value?.installed && network.value.activeProfileId));
      const sending = ref(false);
      const networkError = ref('');
      const busy = computed(() => sending.value || network.value?.busy);
      const quickGroups = computed(() => {
        const quick = nodeQuick.value;
        if (!quick) return [];
        if (Array.isArray(quick.groups) && quick.groups.length) return quick.groups;
        // 兼容旧快照：没有 groups 时仍把单组快切当作唯一代理组。
        return Array.isArray(quick.nodes) && quick.nodes.length ? [quick] : [];
      });
      const primaryGroup = computed(() => {
        const quick = nodeQuick.value;
        if (!quick) return null;
        return quickGroups.value.find((group) => group.group === quick.group) || quickGroups.value[0] || null;
      });
      const nodeGroupName = ref('');
      const activeGroup = computed(
        () => quickGroups.value.find((group) => group.group === nodeGroupName.value) || null
      );
      const refreshingGroup = ref('');
      watch(quickGroups, (groups) => {
        if (nodeGroupName.value && !groups.some((group) => group.group === nodeGroupName.value)) {
          nodeGroupName.value = '';
        }
      });
      const profileName = computed(() => {
        const { profiles, activeProfileId } = network.value;
        return profiles.find((item) => item.id === activeProfileId)?.name || (profiles.length ? '未选择' : '无订阅');
      });
      const profileTitle = computed(() => {
        if (!running.value) return profileName.value;
        const tun = network.value.tun;
        const warning = tun.enabled && !tun.admin ? '切换会重启内核并请求管理员授权' : '切换会重启内核';
        return profileName.value + ' · ' + warning;
      });
      const tunHint = computed(() => {
        const { admin, enabled } = network.value.tun;
        if (!running.value) return admin ? '启动代理后生效' : '启用后，启动时需管理员授权';
        if (enabled) return '关闭时会重启内核';
        return admin ? '启用时会重启内核' : '启用需管理员授权并重启内核';
      });
      let subTimer = 0;

      // 合并主进程推送的菜单状态。
      function applyState(next) {
        if (!next || typeof next !== 'object') return;
        Object.assign(state, next);
        if (next.network) networkError.value = '';
      }

      async function changeNetwork(action, value, extra = {}) {
        if (busy.value) return;
        const focused = document.activeElement;
        sending.value = true;
        networkError.value = '';
        try {
          const ok = await api.trayMenuAction({ network: action, value, ...extra });
          if (!ok) networkError.value = '操作未完成，请检查当前状态';
        } catch {
          networkError.value = '网络操作失败，请重试';
        } finally {
          sending.value = false;
          await nextTick();
          if (document.activeElement === document.body && focused.isConnected) focused.focus();
        }
      }

      function groupCurrentText(group) {
        if (!group) return '';
        const current = group.current || '未选择';
        const node = (group.nodes || []).find((item) => item.name === group.current);
        return node && node.delay != null ? current + ' · ' + node.delay + ' ms' : current;
      }

      async function chooseNode(group, node) {
        if (!group || !node || node.current || busy.value) return;
        await changeNetwork('node', node.name, { group: group.group });
      }

      function openProfiles(focusFirst = false) {
        if (busy.value || !network.value.profiles.length) return;
        nodeGroupName.value = '';
        profilesOpen.value = true;
        nextTick(() => {
          const root = panelRef.value?.querySelector('.tray-profile-flyout');
          if (!root) return;
          root.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: 'nearest' });
          if (focusFirst) root.querySelector('.tray-item:not(:disabled)')?.focus();
        });
      }

      function toggleProfiles(event) {
        if (busy.value || !network.value.profiles.length) return;
        if (profilesOpen.value) {
          profilesOpen.value = false;
          panelRef.value?.querySelector('.tray-profile-trigger')?.focus();
          return;
        }
        openProfiles(Boolean(event && event.detail === 0));
      }

      function openNodeGroup(group, focusFirst = false) {
        if (!group || busy.value) return;
        profilesOpen.value = false;
        nodeGroupName.value = group.group;
        nextTick(() => {
          const root = panelRef.value?.querySelector('.tray-group-flyout');
          if (!root) return;
          root.querySelector('.tray-node-item[aria-checked="true"]')?.scrollIntoView({ block: 'nearest' });
          if (focusFirst) root.querySelector('.tray-item:not(:disabled)')?.focus();
        });
      }

      function toggleNodeGroup(group, event) {
        if (!group || busy.value) return;
        if (nodeGroupName.value === group.group) {
          nodeGroupName.value = '';
          return;
        }
        openNodeGroup(group, Boolean(event && event.detail === 0));
      }

      async function refreshNodeDelays(groupName) {
        if (!groupName || busy.value) return;
        refreshingGroup.value = groupName;
        try {
          await changeNetwork('refresh-delays', groupName);
        } finally {
          if (refreshingGroup.value === groupName) refreshingGroup.value = '';
        }
      }

      function openNodeDashboard() {
        run({ network: 'dashboard', target: 'proxies' });
      }

      async function selectProfile(id) {
        profilesOpen.value = false;
        nodeGroupName.value = '';
        if (id !== network.value.activeProfileId) await changeNetwork('profile', id);
        if (subOpen.value === 'network') panelRef.value?.querySelector('.tray-profile-trigger')?.focus();
      }

      function clearSubTimer() {
        if (!subTimer) return;
        window.clearTimeout(subTimer);
        subTimer = 0;
      }

      function openSub(name, focusFirst = false) {
        clearSubTimer();
        if (subOpen.value !== name || focusFirst) {
          profilesOpen.value = false;
          nodeGroupName.value = '';
        }
        subOpen.value = name;
        if (focusFirst) nextTick(() => panelRef.value?.querySelector('.tray-menu-flyout .tray-item:not(:disabled)')?.focus());
      }

      function closeSub() {
        clearSubTimer();
        subOpen.value = '';
        profilesOpen.value = false;
        nodeGroupName.value = '';
      }

      function scheduleCloseSub() {
        clearSubTimer();
        subTimer = window.setTimeout(closeSub, 180);
      }

      function cancelCloseSub() {
        clearSubTimer();
      }

      // 执行菜单动作，由主进程负责隐藏窗口。
      function run(action) {
        const result = api.trayMenuAction(action);
        if (result && typeof result.catch === 'function') result.catch(() => {});
      }

      function close() {
        api.closeTrayMenu();
      }

      function backToParent() {
        if (profilesOpen.value) {
          profilesOpen.value = false;
          panelRef.value.querySelector('.tray-profile-trigger')?.focus();
          return;
        }
        if (nodeGroupName.value) {
          const groupName = nodeGroupName.value;
          nodeGroupName.value = '';
          const groupButton = Array.from(
            panelRef.value.querySelectorAll('.tray-group-item, .tray-node-summary')
          ).find((item) => item.dataset.nodeGroup === groupName);
          groupButton?.focus();
          return;
        }
        const trigger = panelRef.value.querySelector('[data-sub="' + subOpen.value + '"]');
        closeSub();
        trigger?.focus();
      }

      function moveFocus(delta) {
        const active = document.activeElement;
        const flyout = active.closest('.tray-menu-flyout');
        const parent = flyout || panelRef.value;
        const selector = flyout ? '.tray-item:not(:disabled)' : ':scope > .tray-item:not(:disabled)';
        const items = Array.from(parent.querySelectorAll(selector));
        if (!items.length) return;
        if (!flyout) closeSub();
        let index = items.indexOf(active);
        if (index < 0) index = delta > 0 ? -1 : 0;
        const next = (index + delta + items.length) % items.length;
        items[next].focus();
      }

      // 焦点在当前层循环，退出子菜单时回到对应的一级入口。
      function onKeydown(event) {
        if (event.key === 'Escape') {
          event.preventDefault();
          if (subOpen.value) backToParent();
          else close();
          return;
        }
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          moveFocus(1);
          return;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          moveFocus(-1);
          return;
        }
        if (event.key === 'ArrowRight') {
          const name = document.activeElement.dataset.sub;
          if (name) {
            event.preventDefault();
            openSub(name, true);
          }
          return;
        }
        if (event.key === 'ArrowLeft' && subOpen.value) {
          event.preventDefault();
          backToParent();
        }
      }

      // 窗口重新获得焦点时收起子项并把焦点交给菜单面板。
      function onWindowFocus() {
        closeSub();
        if (panelRef.value) panelRef.value.focus();
        api.getTrayMenuState().then(applyState).catch(() => {});
      }

      onMounted(() => {
        window.addEventListener('keydown', onKeydown);
        window.addEventListener('focus', onWindowFocus);
        api.onTrayMenuState((next) => applyState(next));
        api.getTrayMenuState().then(applyState).catch(() => {});
        nextTick(() => {
          if (panelRef.value) panelRef.value.focus();
        });
      });

      onBeforeUnmount(() => {
        clearSubTimer();
        window.removeEventListener('keydown', onKeydown);
        window.removeEventListener('focus', onWindowFocus);
      });

      return {
        state,
        panelRef,
        subOpen,
        network, networkStatus, running, ready, busy, networkError, tunHint, modes: MODES,
        profilesOpen, profileName, profileTitle, nodeQuick, toggleProfiles, openProfiles, selectProfile,
        quickGroups, primaryGroup, nodeGroupName, activeGroup, refreshingGroup, groupCurrentText,
        changeNetwork, chooseNode, toggleNodeGroup, openNodeGroup, refreshNodeDelays, openNodeDashboard,
        openSub,
        closeSub,
        scheduleCloseSub,
        cancelCloseSub,
        run,
        close,
      };
    },
  };

  window.MiTrayMenuView = TrayMenuView;
})();
