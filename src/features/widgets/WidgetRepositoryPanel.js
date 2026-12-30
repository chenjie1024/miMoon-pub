                                        
                               

(function () {
  const { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } = Vue;
  const {
    pluginDefaultConfig: defaultConfig,
    pluginSurfaceLabels: pluginSurfaces,
    surfaceLabel,
  } = window.MiWidgetsHelpers;

  const FILTERS = [
    { id: 'all', label: '全部' },
    { id: 'updates', label: '可更新' },
    { id: 'installed', label: '已安装' },
    { id: 'mine', label: '我的发布' },
  ];

  function icon(name) {
    return (window.HeroIcons && window.HeroIcons[name]) || '';
  }

  function formatBytes(value) {
    const number = Number(value) || 0;
    if (number < 1024) return `${number} B`;
    if (number < 1024 * 1024) return `${(number / 1024).toFixed(1)} KB`;
    return `${(number / 1024 / 1024).toFixed(2)} MB`;
  }

  function formatTime(value) {
    const number = Number(value) || 0;
    if (!number) return '';
    const date = new Date(number);
    const pad = (part) => String(part).padStart(2, '0');
    return `${date.getMonth() + 1}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  const WidgetRepositoryPanel = {
    components: {
      WidgetPluginSurface: window.MiWidgetPluginSurface,
    },
    props: {
      active: { type: Boolean, default: false },
      theme: { type: String, default: 'light' },
      pluginsRev: { type: Number, default: 0 },
      installed: { type: Array, default: () => [] },
      boardTypes: { type: Array, default: () => [] },
      focusId: { type: String, default: '' },
    },
    emits: ['changed', 'toast', 'add', 'open-board'],
    template: `
      <section class="wgr">
        <header class="wgr-toolbar">
          <div class="wgr-toolbar-head">
            <div>
              <h3 class="wgr-title">在线组件库</h3>
              <p class="wgr-subtitle">官方组件库与我的组件库；预览不安装，下载后才可用。</p>
            </div>
            <div class="wgr-dev-actions">
              <button class="wgr-mini" type="button" @click="openPluginFolder">打开插件目录</button>
              <button class="wgr-mini" type="button" @click="createSample">创建示例插件</button>
              <button class="wgr-mini" type="button" @click="exportDevKit">导出开发包</button>
              <button class="wgr-mini" type="button" @click="copyPrompt">复制 AI 提示词</button>
            </div>
          </div>
          <div class="wgr-toolbar-row">
            <label class="wgr-search">
              <span class="icon" v-html="icon('search')"></span>
              <input v-model="search" type="search" placeholder="搜索名称、描述、标签" />
            </label>
            <div class="wgr-filters" role="tablist" aria-label="筛选在线组件">
              <button
                v-for="item in filters"
                :key="item.id"
                type="button"
                :class="{ active: filter === item.id }"
                @click="filter = item.id"
              >{{ item.label }}</button>
            </div>
            <div class="wgr-toolbar-buttons">
              <button class="wg-btn ghost" type="button" :disabled="!!loading || !!busy" @click="refreshAll">
                <span class="icon" v-html="icon('arrowPath')"></span>
                刷新
              </button>
              <button class="wg-btn ghost" type="button" @click="openSettings">
                <span class="icon" v-html="icon('settings')"></span>
                发布设置
              </button>
              <button class="wg-btn primary" type="button" :disabled="!!busy" @click="beginPublish">
                <span class="icon" v-html="icon('arrowUp')"></span>
                发布插件
              </button>
            </div>
          </div>
        </header>

        <div v-if="progress && progress.task !== 'publish'" class="wgr-progress">
          <b>{{ progress.task === 'install' ? '正在安装…' : '正在准备预览…' }}</b>
          <span v-if="progress.total">
            {{ Math.round((Number(progress.received) || 0) / progress.total * 100) }}%
          </span>
        </div>

        <div v-if="loading && !repos.length" class="wgr-loading">正在读取组件库…</div>

        <section v-for="group in repoGroups" :key="group.repo.id" class="wgr-repo">
          <header class="wgr-repo-head">
            <div>
              <h4>
                {{ group.repo.name }}
                <span class="wgr-status" :class="'is-' + group.repo.status">{{ statusLabel(group.repo) }}</span>
                <span v-if="group.repo.writable" class="wgr-status is-writable">可发布</span>
              </h4>
              <p>{{ repoHint(group.repo) }}</p>
            </div>
            <div class="wgr-repo-actions">
              <span v-if="group.repo.fromCache" class="wgr-cache">缓存于 {{ fmtTime(group.repo.fetchedAt) }}</span>
              <button
                class="wg-btn ghost"
                type="button"
                :disabled="!!loading || !!busy"
                @click="refreshRepo(group.repo.id)"
              >
                <span class="icon" v-html="icon('arrowPath')"></span>
                刷新此库
              </button>
            </div>
          </header>

          <div v-if="group.repo.error" class="wgr-error">
            <div>
              <b>组件库读取失败</b>
              <span>{{ group.repo.error.message }}</span>
            </div>
            <button class="wgr-mini" type="button" @click="refreshRepo(group.repo.id)">重试</button>
          </div>

          <div v-if="group.plugins.length" class="wgr-grid">
            <article v-for="plugin in group.plugins" :key="group.repo.id + ':' + plugin.id" class="wgr-card">
              <header class="wgr-card-head">
                <span class="wgr-card-icon">
                  <img v-if="plugin.iconUrl" :src="plugin.iconUrl" alt="" loading="lazy" referrerpolicy="no-referrer" />
                  <span v-else v-html="icon('square2Stack')"></span>
                </span>
                <div class="wgr-card-title">
                  <h5>{{ plugin.name }}</h5>
                  <p>{{ plugin.description || '没有填写描述' }}</p>
                </div>
                <span class="wgr-version">v{{ plugin.version }}</span>
              </header>

              <ul v-if="plugin.tags && plugin.tags.length" class="wgr-tags">
                <li v-for="tag in plugin.tags" :key="tag">{{ tag }}</li>
              </ul>
              <ul class="wgr-surfaces">
                <li v-for="surface in pluginSurfaces(plugin)" :key="surface">{{ surface }}</li>
              </ul>

              <p class="wgr-source">
                <span>{{ plugin.author || plugin.publisherName || '匿名' }}</span>
                <span v-if="plugin.mine" class="wgr-mine">我的发布</span>
                <span v-if="plugin.incompatible" class="wgr-warn">需要更新 miMoon</span>
              </p>
              <p v-if="plugin.installed && !plugin.present" class="wgr-state wgr-state--warn">
                安装文件缺失，可重新下载恢复
              </p>
              <p v-else-if="plugin.installed" class="wgr-state">
                已安装 v{{ plugin.installedVersion }}
                <span v-if="plugin.sourceConflict">· 来自{{ sourceName(plugin.installedRepoId) }}</span>
                <span v-else-if="plugin.updateAvailable">· 可更新到 v{{ plugin.version }}</span>
              </p>
              <p v-else-if="plugin.localConflict" class="wgr-state wgr-state--warn">本地已有同名插件</p>
              <p v-else class="wgr-state">未安装 · {{ plugin.package ? fmtBytes(plugin.package.size) : '' }}</p>

              <footer class="wgr-card-foot">
                <button
                  class="wg-btn ghost"
                  type="button"
                  :disabled="!!busy || plugin.incompatible"
                  @click="openPreview(group.repo, plugin)"
                >预览</button>

                <button
                  v-if="plugin.installed && plugin.updateAvailable"
                  class="wg-btn primary"
                  type="button"
                  :disabled="!!busy"
                  @click="installPlugin(group.repo, plugin)"
                >更新到 v{{ plugin.version }}</button>

                <button
                  v-else-if="plugin.installed && !plugin.present"
                  class="wg-btn primary"
                  type="button"
                  :disabled="!!busy"
                  @click="installPlugin(group.repo, plugin)"
                >重新下载</button>

                <button
                  v-else-if="plugin.installed && plugin.sourceConflict"
                  class="wg-btn ghost"
                  type="button"
                  :disabled="!!busy"
                  @click="askInstall(group.repo, plugin, 'switch')"
                >切换来源</button>

                <button
                  v-else-if="plugin.installed"
                  class="wg-btn ghost"
                  type="button"
                  :disabled="!!busy || isOnBoard(plugin)"
                  @click="emitAdd(plugin)"
                >{{ isOnBoard(plugin) ? '已在看板' : '添加到看板' }}</button>

                <button
                  v-else-if="plugin.localConflict"
                  class="wg-btn ghost"
                  type="button"
                  :disabled="!!busy"
                  @click="askInstall(group.repo, plugin, 'local')"
                >覆盖安装</button>

                <button
                  v-else
                  class="wg-btn primary"
                  type="button"
                  :disabled="!!busy || plugin.incompatible"
                  @click="installPlugin(group.repo, plugin)"
                >下载安装</button>

                <button
                  v-if="plugin.installed"
                  class="wgr-danger"
                  type="button"
                  title="删除本地插件文件"
                  aria-label="删除本地插件文件"
                  @click="askRemove(group.repo, plugin)"
                ><span class="icon" v-html="icon('trash')"></span></button>
                <button
                  v-if="plugin.mine && group.repo.writable"
                  class="wgr-link"
                  type="button"
                  @click="beginPublish"
                >发布更新</button>
              </footer>
            </article>
          </div>
          <p v-else-if="!group.repo.error" class="wgr-empty">{{ emptyText(group.repo) }}</p>
        </section>

        <section v-if="config && !config.personal.indexUrl" class="wgr-repo wgr-repo--prompt">
          <header class="wgr-repo-head">
            <div>
              <h4>我的组件库 <span class="wgr-status">未配置</span></h4>
              <p>配置自己的 OSS 后，这里会显示你发布或收藏的插件。</p>
            </div>
          </header>
          <p class="wgr-empty">官方库可以直接下载；想发布自己的插件，先配置一个发布仓库。</p>
          <div>
            <button class="wg-btn ghost" type="button" @click="openSettings">
              <span class="icon" v-html="icon('settings')"></span>
              配置发布仓库
            </button>
          </div>
        </section>

        <p v-if="!repoGroups.length && !loading && (search || filter !== 'all')" class="wgr-empty">
          没有匹配的插件。
        </p>
        <p v-else-if="!repos.length && !loading" class="wgr-empty">还没有可用的组件库。</p>

        <!-- 预览 -->
        <div v-if="preview.open" class="wg-modal-layer wgr-modal-layer" @click.self="closePreview">
          <div class="wg-modal wgr-preview-modal" role="dialog" aria-modal="true" aria-label="在线预览插件">
            <header class="wg-modal-head">
              <div>
                <span class="wg-eyebrow">在线预览 · 不安装</span>
                <h2>{{ preview.entry ? preview.entry.name : '插件预览' }}</h2>
                <p v-if="preview.entry">
                  v{{ preview.entry.version }} · {{ preview.repo ? preview.repo.name : '' }}
                </p>
              </div>
              <button class="wg-modal-close" type="button" aria-label="关闭预览" @click="closePreview">
                <span class="icon" v-html="icon('close')"></span>
              </button>
            </header>
            <div class="wgr-preview-body">
              <div class="wgr-preview-main">
                <div class="wgr-preview-tabs">
                  <button
                    v-for="surface in previewSurfaces"
                    :key="surface"
                    type="button"
                    :class="{ active: preview.surface === surface }"
                    @click="preview.surface = surface"
                  >{{ surfaceLabel(surface) }}</button>
                </div>
                <div class="wgr-preview-stage" :class="'is-' + preview.surface">
                  <div v-if="preview.loading" class="wgr-loading">正在下载并校验预览…</div>
                  <div v-else-if="preview.error" class="wgr-error">
                    <div><b>预览失败</b><span>{{ preview.error }}</span></div>
                  </div>
                  <widget-plugin-surface
                    v-else-if="preview.plugin && previewWidget"
                    :key="preview.plugin.rev + ':' + preview.surface"
                    :widget="previewWidget"
                    :plugin="preview.plugin"
                    :surface="preview.surface"
                    :theme="theme"
                    :preview="true"
                  ></widget-plugin-surface>
                </div>
              </div>
              <aside class="wgr-preview-info">
                <dl>
                  <div><dt>来源</dt><dd>{{ preview.repo ? preview.repo.name : '--' }}</dd></div>
                  <div><dt>版本</dt><dd>v{{ preview.entry ? preview.entry.version : '--' }}</dd></div>
                  <div><dt>大小</dt><dd>{{ preview.entry && preview.entry.package ? fmtBytes(preview.entry.package.size) : '--' }}</dd></div>
                  <div><dt>SHA-256</dt><dd class="wgr-mono">{{ preview.entry && preview.entry.package ? preview.entry.package.sha256.slice(0, 16) + '…' : '--' }}</dd></div>
                </dl>
                <p v-if="preview.entry && preview.entry.tags && preview.entry.tags.length" class="wgr-tags">
                  <span v-for="tag in preview.entry.tags" :key="tag">{{ tag }}</span>
                </p>
                <h3>插件介绍</h3>
                <pre class="wgr-readme">{{ preview.readme || preview.entry && preview.entry.description || '没有提供 README。' }}</pre>
              </aside>
            </div>
            <footer class="wgr-modal-foot">
              <button class="wg-btn ghost" type="button" @click="closePreview">关闭</button>
              <button
                v-if="preview.entry && !preview.entry.installed"
                class="wg-btn primary"
                type="button"
                :disabled="!!busy"
                @click="installFromPreview"
              >下载安装</button>
            </footer>
          </div>
        </div>

        <!-- 发布 -->
        <div v-if="publish.open" class="wg-modal-layer wgr-modal-layer" @click.self="closePublish">
          <div class="wg-modal wgr-publish-modal" role="dialog" aria-modal="true" aria-label="发布插件">
            <header class="wg-modal-head">
              <div>
                <span class="wg-eyebrow">发布到 {{ publish.targetName || '组件库' }}</span>
                <h2>发布插件</h2>
                <p>只允许选择一个文件夹，插件代码与说明都要在这个文件夹里。</p>
              </div>
              <button class="wg-modal-close" type="button" aria-label="关闭发布" @click="closePublish">
                <span class="icon" v-html="icon('close')"></span>
              </button>
            </header>

            <div v-if="publish.step === 'beginning'" class="wgr-loading">正在校验文件夹…</div>

            <div v-else-if="publish.step === 'report'" class="wgr-publish-body">
              <div v-if="publish.error" class="wgr-error">
                <div><b>暂不能发布</b><span>{{ publish.error }}</span></div>
              </div>
              <div v-if="publish.report" class="wgr-summary">
                <div><span>插件</span><b>{{ publish.report.name || '--' }}（{{ publish.report.id || '--' }}）</b></div>
                <div><span>版本</span><b>v{{ publish.report.version || '--' }}</b></div>
                <div><span>文件</span><b>{{ publish.report.files }} 个 · {{ fmtBytes(publish.report.totalBytes) }}</b></div>
                <div><span>说明</span><b>{{ publish.report.readme ? 'README.md 已包含' : '缺少 README.md' }}</b></div>
                <div><span>目标</span><b>{{ publish.targetName }}</b></div>
                <div v-if="publish.report.existing"><span>线上版本</span><b>v{{ publish.report.existing.version }}</b></div>
              </div>

              <div v-if="publish.errors.length" class="wgr-findings">
                <h3>需要修复（{{ publish.errors.length }}）</h3>
                <ul>
                  <li v-for="(item, index) in publish.errors" :key="'e' + index">
                    <b>{{ item.file || '插件' }}</b>
                    <span>{{ item.message }}</span>
                  </li>
                </ul>
              </div>
              <div v-if="publish.warnings.length" class="wgr-findings wgr-findings--warn">
                <h3>提醒（{{ publish.warnings.length }}）</h3>
                <ul>
                  <li v-for="(item, index) in publish.warnings" :key="'w' + index">
                    <b>{{ item.file || '插件' }}</b>
                    <span>{{ item.message }}</span>
                  </li>
                </ul>
              </div>

              <p v-if="!publish.targetWritable" class="wgr-note wgr-note--warn">
                当前没有可用的发布凭据，先关闭弹层到「发布设置」填写 OSS 凭据。
              </p>

              <label v-if="needForeignConfirm" class="wgr-check">
                <input v-model="publish.allowForeign" type="checkbox" />
                这个插件由其他发布者上传，我确认覆盖线上版本
              </label>
            </div>

            <div v-else-if="publish.step === 'uploading'" class="wgr-publish-progress">
              <b>正在上传…</b>
              <p>{{ publish.progressText }}</p>
            </div>

            <div v-else-if="publish.step === 'done'" class="wgr-publish-done">
              <span class="wgr-done-icon" v-html="icon('check')"></span>
              <h3>发布成功</h3>
              <p>{{ publish.doneText }}</p>
              <ul v-if="publish.warnings.length" class="wgr-findings wgr-findings--warn">
                <li v-for="(item, index) in publish.warnings" :key="'d' + index">{{ item }}</li>
              </ul>
            </div>

            <footer class="wgr-modal-foot">
              <button class="wg-btn ghost" type="button" @click="closePublish">取消</button>
              <button
                v-if="publish.step === 'report'"
                class="wg-btn primary"
                type="button"
                :disabled="!canCommitPublish || !!busy"
                @click="commitPublish"
              >确认发布</button>
              <button
                v-if="publish.step === 'done'"
                class="wg-btn primary"
                type="button"
                @click="closePublish"
              >完成</button>
            </footer>
          </div>
        </div>

        <!-- 发布设置 -->
        <div v-if="settings.open" class="wg-modal-layer wgr-modal-layer" @click.self="closeSettings">
          <div class="wg-modal wgr-settings-modal" role="dialog" aria-modal="true" aria-label="发布设置">
            <header class="wg-modal-head">
              <div>
                <span class="wg-eyebrow">在线组件库</span>
                <h2>发布设置</h2>
                <p>凭据只保存在本机；Secret 使用系统加密，不会回传到页面。</p>
              </div>
              <button class="wg-modal-close" type="button" aria-label="关闭设置" @click="closeSettings">
                <span class="icon" v-html="icon('close')"></span>
              </button>
            </header>
            <div class="wgr-settings-body">
              <div class="wgr-settings-layout">
                <aside class="wgr-settings-aside">
                  <div class="wgr-settings-badge">
                    <span class="wgr-status" :class="{ 'is-writable': credentialsConfigured }">
                      {{ credentialsConfigured ? '凭据已配置' : '凭据未配置' }}
                    </span>
                    <span v-if="!encryptionAvailable" class="wgr-status is-offline">弱保护</span>
                  </div>
                  <h3>我的组件库</h3>
                  <p>官方库默认可用；配置自己的 OSS 后，组件仓库会多一个个人来源。</p>
                  <dl class="wgr-settings-summary">
                    <div>
                      <dt>索引</dt>
                      <dd :title="settings.form.indexUrl">{{ hostLabel(settings.form.indexUrl) }}</dd>
                    </div>
                    <div>
                      <dt>Bucket</dt>
                      <dd :title="settings.form.ossBucket">{{ settings.form.ossBucket || '--' }}</dd>
                    </div>
                    <div>
                      <dt>AccessKey</dt>
                      <dd>{{ settings.config && settings.config.personal.accessKeyIdMasked || '未保存' }}</dd>
                    </div>
                  </dl>
                  <div class="wgr-settings-aside-actions">
                    <button class="wgr-mini" type="button" @click="fillOfficial">使用官方 OSS</button>
                    <button class="wgr-mini" type="button" @click="disablePersonal">停用个人库</button>
                    <button
                      v-if="credentialsConfigured"
                      class="wgr-link wgr-link--danger"
                      type="button"
                      @click="clearCredentials"
                    >清除已保存凭据</button>
                  </div>
                </aside>

                <div class="wgr-settings-main">
                  <section class="wgr-form-section">
                    <header class="wgr-form-section-head">
                      <div>
                        <h3>仓库</h3>
                        <p>组件库索引地址与发布者信息。</p>
                      </div>
                    </header>
                    <div class="wgr-field-grid wgr-field-grid--repo">
                      <label class="wgr-field">
                        <span>个人库索引地址</span>
                        <input v-model="settings.form.indexUrl" type="url" placeholder="https://.../widgets/index.json" />
                      </label>
                      <label class="wgr-field">
                        <span>发布者名称</span>
                        <input v-model="settings.form.publisherName" type="text" maxlength="40" placeholder="显示在组件卡片上" />
                      </label>
                    </div>
                    <p class="wgr-note">索引必须以 /index.json 结尾，目录名建议与 OSS 前缀一致；发布者留空时使用插件清单里的 author。</p>
                  </section>

                  <section class="wgr-form-section">
                    <header class="wgr-form-section-head">
                      <div>
                        <h3>OSS 发布凭据</h3>
                        <p>上传插件包、媒体与索引到你的 OSS 仓库。</p>
                      </div>
                      <span v-if="credentialsConfigured" class="wgr-status is-writable">已保存</span>
                    </header>
                    <div class="wgr-field-grid wgr-field-grid--3">
                      <label class="wgr-field">
                        <span>OSS Endpoint</span>
                        <input v-model="settings.form.ossEndpoint" type="text" placeholder="oss-cn-shanghai.aliyuncs.com" />
                      </label>
                      <label class="wgr-field">
                        <span>Bucket</span>
                        <input v-model="settings.form.ossBucket" type="text" placeholder="mimoon" />
                      </label>
                      <label class="wgr-field">
                        <span>OSS 前缀</span>
                        <input v-model="settings.form.ossPrefix" type="text" placeholder="widgets" />
                      </label>
                    </div>
                    <div class="wgr-field-grid">
                      <label class="wgr-field">
                        <span>AccessKey ID</span>
                        <input v-model="settings.form.accessKeyId" type="text" autocomplete="off" :placeholder="settings.config && settings.config.personal.accessKeyIdMasked || 'LTAI...'" />
                      </label>
                      <label class="wgr-field">
                        <span>AccessKey Secret</span>
                        <input v-model="settings.form.accessKeySecret" type="password" autocomplete="off" placeholder="留空表示不修改" />
                      </label>
                    </div>
                    <p class="wgr-note">Secret 只写不读；留空表示沿用本机已有凭据。</p>
                    <p v-if="!encryptionAvailable" class="wgr-note wgr-note--warn">
                      系统加密不可用，凭据会以弱保护形式保存。
                    </p>
                  </section>

                  <p v-if="settings.error" class="wgr-error-inline">{{ settings.error }}</p>
                  <ul v-if="settings.errors && settings.errors.length" class="wgr-findings">
                    <li v-for="(item, index) in settings.errors" :key="'se' + index">{{ item.message }}</li>
                  </ul>
                  <ul v-if="settings.warnings && settings.warnings.length" class="wgr-findings wgr-findings--warn">
                    <li v-for="(item, index) in settings.warnings" :key="'sw' + index">{{ item.message }}</li>
                  </ul>
                </div>
              </div>
            </div>
            <footer class="wgr-settings-footer">
              <span class="wgr-settings-footer-note">凭据只保存在本机，不会写入组件库索引。</span>
              <div class="wgr-settings-footer-actions">
                <button class="wg-btn ghost" type="button" @click="closeSettings">取消</button>
                <button class="wg-btn ghost" type="button" :disabled="settings.testing" @click="testCredentials">
                  {{ settings.testing ? '测试中…' : '测试连接' }}
                </button>
                <button class="wg-btn primary" type="button" :disabled="settings.saving" @click="saveSettings">
                  {{ settings.saving ? '保存中…' : '保存设置' }}
                </button>
              </div>
            </footer>
          </div>
        </div>

        <!-- 安装确认 -->
        <div v-if="installAsk.open" class="wg-modal-layer wgr-modal-layer" @click.self="closeInstallAsk">
          <div class="wg-modal wgr-confirm-modal" role="dialog" aria-modal="true" aria-label="确认安装">
            <header class="wg-modal-head">
              <div>
                <span class="wg-eyebrow">安装确认</span>
                <h2>{{ installAsk.entry ? installAsk.entry.name : '插件' }}</h2>
              </div>
            </header>
            <div class="wgr-confirm-body">
              <p v-if="installAsk.mode === 'switch'">
                这个插件已经来自{{ sourceName(installAsk.entry && installAsk.entry.installedRepoId) }}。
                切换来源会覆盖本地插件文件夹，看板实例保留，但不同插件的配置字段可能重置。
              </p>
              <p v-else>
                本地插件目录里已有同名文件夹。继续会先备份再覆盖，看板实例与配置保留。
              </p>
            </div>
            <footer class="wgr-modal-foot">
              <button class="wg-btn ghost" type="button" @click="closeInstallAsk">取消</button>
              <button class="wg-btn primary" type="button" :disabled="!!busy" @click="confirmInstallAsk">确认继续</button>
            </footer>
          </div>
        </div>

        <!-- 删除确认 -->
        <div v-if="removeAsk.open" class="wg-modal-layer wgr-modal-layer" @click.self="closeRemoveAsk">
          <div class="wg-modal wgr-confirm-modal" role="dialog" aria-modal="true" aria-label="删除插件">
            <header class="wg-modal-head">
              <div>
                <span class="wg-eyebrow">删除本地插件</span>
                <h2>{{ removeAsk.entry ? removeAsk.entry.name : '插件' }}</h2>
                <p>删除插件文件夹后，可以从在线组件库重新下载。</p>
              </div>
            </header>
            <div class="wgr-confirm-body">
              <label class="wgr-check">
                <input v-model="removeAsk.removeInstances" type="checkbox" />
                同时移除看板中的实例（实例私有数据会一起删除）
              </label>
            </div>
            <footer class="wgr-modal-foot">
              <button class="wg-btn ghost" type="button" @click="closeRemoveAsk">取消</button>
              <button class="wgr-danger wg-btn" type="button" :disabled="!!busy" @click="confirmRemove">删除</button>
            </footer>
          </div>
        </div>
      </section>
    `,
    setup(props, { emit }) {
      const api = window.mimoon;
      const repos = ref([]);
      const config = ref(null);
      const loading = ref(false);
      const busy = ref('');
      const search = ref('');
      const filter = ref('all');
      const progress = ref(null);
      const unwatchers = [];

      const preview = reactive({
        open: false,
        loading: false,
        error: '',
        repo: null,
        entry: null,
        plugin: null,
        readme: '',
        surface: 'board',
      });

      const publish = reactive({
        open: false,
        step: 'beginning',
        token: '',
        report: null,
        targetName: '',
        targetWritable: false,
        errors: [],
        warnings: [],
        error: '',
        allowForeign: false,
        progressText: '准备上传…',
        doneText: '',
      });

      const settings = reactive({
        open: false,
        saving: false,
        testing: false,
        error: '',
        errors: [],
        warnings: [],
        config: null,
        form: {
          indexUrl: '',
          publisherName: '',
          ossEndpoint: '',
          ossBucket: '',
          ossPrefix: 'widgets',
          accessKeyId: '',
          accessKeySecret: '',
        },
      });

      const installAsk = reactive({
        open: false,
        repo: null,
        entry: null,
        mode: 'switch',
      });

      const removeAsk = reactive({
        open: false,
        repo: null,
        entry: null,
        removeInstances: false,
      });

      const filters = FILTERS;
      const credentialsConfigured = computed(
        () =>
          Boolean(
            settings.config &&
              settings.config.personal &&
              settings.config.personal.credentialsConfigured
          )
      );
      const encryptionAvailable = computed(
        () =>
          !(
            settings.config &&
            settings.config.personal &&
            settings.config.personal.encryptionAvailable === false
          )
      );
      const previewSurfaces = computed(() => {
        const plugin = preview.plugin;
        if (!plugin || !plugin.surfaces) return ['board'];
        return ['board', 'compact', 'screen'].filter(
          (surface) => surface === 'board' || plugin.surfaces[surface]
        );
      });
      const previewWidget = computed(() => {
        if (!preview.plugin) return null;
        return {
          id: 'preview-widget',
          type: preview.plugin.id,
          config: defaultConfig(preview.plugin.configFields),
        };
      });
      const repoGroups = computed(() => {
        const keyword = search.value.trim().toLowerCase();
        return repos.value
          .map((repo) => {
            const plugins = (repo.plugins || []).filter((plugin) => {
              if (filter.value === 'updates' && !plugin.updateAvailable) return false;
              if (filter.value === 'installed' && !plugin.installed) return false;
              if (filter.value === 'mine' && !plugin.mine) return false;
              if (!keyword) return true;
              const haystack = [
                plugin.id,
                plugin.name,
                plugin.description,
                plugin.author,
                plugin.publisherName,
                ...(plugin.tags || []),
              ]
                .join(' ')
                .toLowerCase();
              return haystack.includes(keyword);
            });
            return { repo, plugins };
          })
          .filter((group) => {
            if (keyword || filter.value !== 'all') return group.plugins.length > 0;
            return true;
          });
      });
      const needForeignConfirm = computed(() => {
        const existing = publish.report && publish.report.existing;
        return Boolean(existing && existing.publisherId && !existing.mine);
      });
      const canCommitPublish = computed(
        () =>
          publish.step === 'report' &&
          publish.token &&
          publish.targetWritable &&
          publish.errors.length === 0 &&
          publish.report &&
          publish.report.files > 0 &&
          (!needForeignConfirm.value || publish.allowForeign)
      );

      function applySnapshot(snapshot) {
        if (!snapshot) return;
        repos.value = Array.isArray(snapshot.repositories) ? snapshot.repositories : [];
        config.value = snapshot.config || null;
        busy.value = snapshot.busy || '';
      }

      async function load() {
        loading.value = true;
        try {
          applySnapshot(await api.getWidgetRepo());
        } catch (error) {
          console.error('load widget repo failed', error);
          emit('toast', '读取在线组件库失败');
        } finally {
          loading.value = false;
        }
      }

      async function refreshAll() {
        loading.value = true;
        try {
          const result = await api.refreshWidgetRepo('all');
          if (result && result.snapshot) applySnapshot(result.snapshot);
          if (result && result.ok === false && result.error === 'busy') emit('toast', '正在处理其他任务');
        } catch (error) {
          console.error('refresh widget repo failed', error);
          emit('toast', '刷新组件库失败');
        } finally {
          loading.value = false;
        }
      }

      async function refreshRepo(repoId) {
        loading.value = true;
        try {
          const result = await api.refreshWidgetRepo(repoId);
          if (result && result.snapshot) applySnapshot(result.snapshot);
        } catch (error) {
          console.error('refresh widget repo failed', error);
          emit('toast', '刷新组件库失败');
        } finally {
          loading.value = false;
        }
      }

      async function openPreview(repo, plugin) {
        progress.value = null;
        preview.open = true;
        preview.loading = true;
        preview.error = '';
        preview.repo = repo;
        preview.entry = plugin;
        preview.plugin = null;
        preview.readme = '';
        preview.surface = 'board';
        try {
          const result = await api.previewWidgetRepoPlugin(repo.id, plugin.id);
          if (!result || !result.ok) {
            preview.error = (result && result.message) || '预览失败';
            preview.loading = false;
            return;
          }
          preview.plugin = result.plugin;
          preview.readme = result.readme || '';
          preview.loading = false;
          await nextTick();
        } catch (error) {
          console.error('preview widget repo plugin failed', error);
          preview.error = '预览失败，请稍后重试';
          preview.loading = false;
        } finally {
          progress.value = null;
        }
      }

      async function closePreview() {
        if (!preview.open) return;
        preview.open = false;
        preview.plugin = null;
        preview.entry = null;
        preview.repo = null;
        preview.readme = '';
        try {
          await api.closeWidgetRepoPreview();
        } catch (error) {
          console.error('close widget repo preview failed', error);
        }
      }

      async function installPlugin(repo, plugin, options) {
        if (!repo || !plugin || busy.value) return;
        progress.value = null;
        busy.value = 'install';
        try {
          const result = await api.installWidgetRepoPlugin(repo.id, plugin.id, options || {});
          if (!result || !result.ok) {
            if (result && (result.error === 'source-conflict' || result.error === 'local-conflict')) {
              installAsk.open = true;
              installAsk.repo = repo;
              installAsk.entry = plugin;
              installAsk.mode = result.error === 'source-conflict' ? 'switch' : 'local';
              return;
            }
            emit('toast', (result && result.message) || '安装失败');
            return;
          }
          emit('toast', `已安装 ${plugin.name} v${result.version || plugin.version}`);
          emit('changed');
          await load();
        } catch (error) {
          console.error('install widget repo plugin failed', error);
          emit('toast', '安装失败，请稍后重试');
        } finally {
          busy.value = '';
          progress.value = null;
        }
      }

      function askInstall(repo, plugin, mode) {
        installAsk.open = true;
        installAsk.repo = repo;
        installAsk.entry = plugin;
        installAsk.mode = mode;
      }

      function closeInstallAsk() {
        installAsk.open = false;
        installAsk.repo = null;
        installAsk.entry = null;
      }

      async function confirmInstallAsk() {
        const repo = installAsk.repo;
        const plugin = installAsk.entry;
        const mode = installAsk.mode;
        closeInstallAsk();
        await installPlugin(repo, plugin, {
          switchSource: mode === 'switch',
          overwriteLocal: mode === 'local',
        });
      }

      function installFromPreview() {
        if (!preview.repo || !preview.entry) return;
        const repo = preview.repo;
        const entry = preview.entry;
        closePreview();
        installPlugin(repo, entry);
      }

      function askRemove(repo, plugin) {
        removeAsk.open = true;
        removeAsk.repo = repo;
        removeAsk.entry = plugin;
        removeAsk.removeInstances = false;
      }

      function closeRemoveAsk() {
        removeAsk.open = false;
        removeAsk.repo = null;
        removeAsk.entry = null;
      }

      async function confirmRemove() {
        const entry = removeAsk.entry;
        if (!entry) return;
        busy.value = 'delete';
        try {
          const result = await api.deleteWidgetPlugin(entry.id, removeAsk.removeInstances);
          if (!result || !result.ok) {
            emit('toast', (result && result.message) || '删除失败');
            return;
          }
          closeRemoveAsk();
          emit('toast', `已删除 ${entry.name}，可随时从在线组件库重新下载`);
          emit('changed');
          await load();
        } catch (error) {
          console.error('delete widget plugin failed', error);
          emit('toast', '删除失败，请稍后重试');
        } finally {
          busy.value = '';
        }
      }

      function emitAdd(plugin) {
        emit('add', plugin.id);
      }

      function isOnBoard(plugin) {
        return props.boardTypes.includes(plugin.id);
      }

      async function beginPublish() {
        if (busy.value) return;
        publish.open = true;
        publish.step = 'beginning';
        publish.token = '';
        publish.report = null;
        publish.errors = [];
        publish.warnings = [];
        publish.error = '';
        publish.allowForeign = false;
        try {
          const result = await api.beginWidgetRepoPublish();
          if (!result || result.error === 'cancelled') {
            publish.open = false;
            return;
          }
          if (result.error === 'no-target') {
            publish.open = false;
            openSettings();
            emit('toast', '先配置我的组件库，或使用「填入官方库」');
            return;
          }
          publish.token = result.token || '';
          publish.report = result.summary || null;
          publish.errors = Array.isArray(result.errors) ? result.errors : [];
          publish.warnings = Array.isArray(result.warnings) ? result.warnings : [];
          publish.targetName = result.target ? result.target.name : '';
          publish.targetWritable = Boolean(result.target && result.target.writable);
          publish.error = result.ok ? '' : (result.message || (result.errors && result.errors[0] && result.errors[0].message) || '校验未通过');
          publish.step = 'report';
        } catch (error) {
          console.error('begin widget publish failed', error);
          publish.error = '校验失败，请稍后重试';
          publish.step = 'report';
        }
      }

      async function commitPublish() {
        if (!publish.token || !canCommitPublish.value) return;
        publish.step = 'uploading';
        publish.progressText = '准备上传…';
        try {
          const result = await api.commitWidgetRepoPublish(publish.token, {
            allowForeign: publish.allowForeign,
          });
          if (!result || !result.ok) {
            publish.step = 'report';
            publish.token = '';
            publish.error = (result && result.message) || '发布失败';
            if (result && Array.isArray(result.errors)) publish.errors = result.errors;
            return;
          }
          publish.step = 'done';
          publish.doneText = result.noop
            ? '线上已经是这个版本，无需重复发布。'
            : '插件包、说明与索引已上传，其他设备刷新后即可看到。';
          publish.warnings = Array.isArray(result.warnings) ? result.warnings : [];
          emit('changed');
          await load();
        } catch (error) {
          console.error('commit widget publish failed', error);
          publish.step = 'report';
          publish.token = '';
          publish.error = '发布失败，请稍后重试';
        }
      }

      function closePublish() {
        if (publish.step === 'uploading') return;
        if (publish.token && publish.step === 'report') {
          api.cancelWidgetRepoPublish(publish.token).catch(() => {});
        }
        publish.open = false;
        publish.token = '';
        publish.report = null;
        publish.targetWritable = false;
      }

      function openSettings() {
        const personal = (config.value && config.value.personal) || {};
        settings.form.indexUrl = personal.indexUrl || '';
        settings.form.publisherName = personal.publisherName || '';
        settings.form.ossEndpoint = personal.oss ? personal.oss.endpoint : '';
        settings.form.ossBucket = personal.oss ? personal.oss.bucket : '';
        settings.form.ossPrefix = personal.oss ? personal.oss.prefix : 'widgets';
        settings.form.accessKeyId = '';
        settings.form.accessKeySecret = '';
        settings.error = '';
        settings.errors = [];
        settings.warnings = [];
        settings.config = config.value;
        settings.open = true;
      }

      function closeSettings() {
        settings.open = false;
      }

      function fillOfficial() {
        const official = config.value && config.value.officialOss;
        if (!official || !config.value) return;
        settings.form.indexUrl = config.value.officialIndexUrl;
        settings.form.ossEndpoint = official.endpoint;
        settings.form.ossBucket = official.bucket;
        settings.form.ossPrefix = official.prefix;
        emit('toast', '已填入官方库地址，请补 AccessKey 后保存');
      }

      function disablePersonal() {
        settings.form.indexUrl = '';
        settings.form.accessKeyId = '';
        settings.form.accessKeySecret = '';
        settings.form.ossEndpoint = '';
        settings.form.ossBucket = '';
        settings.form.ossPrefix = 'widgets';
      }

      function settingsPayload(extra = {}) {
        const payload = {
          indexUrl: settings.form.indexUrl,
          publisherName: settings.form.publisherName,
          ossEndpoint: settings.form.ossEndpoint,
          ossBucket: settings.form.ossBucket,
          ossPrefix: settings.form.ossPrefix,
          ...extra,
        };
                                                        
        if (settings.form.accessKeyId) payload.accessKeyId = settings.form.accessKeyId;
        if (settings.form.accessKeySecret) payload.accessKeySecret = settings.form.accessKeySecret;
        return payload;
      }

      async function saveSettings() {
        if (settings.saving) return;
        settings.saving = true;
        settings.error = '';
        settings.errors = [];
        settings.warnings = [];
        try {
          const result = await api.saveWidgetRepoConfig(settingsPayload());
          if (!result || !result.ok) {
            settings.errors = (result && result.errors) || [];
            settings.warnings = (result && result.warnings) || [];
            settings.error = (result && result.message) || '';
            return;
          }
          applySnapshot(result.snapshot);
          settings.warnings = result.warnings || [];
          const warning = settings.warnings[0];
          emit('toast', warning ? warning.message : '发布设置已保存');
          closeSettings();
          if (result.snapshot && result.snapshot.personalConfigured) refreshAll();
        } catch (error) {
          console.error('save widget repo config failed', error);
          settings.error = '保存失败，请稍后重试';
        } finally {
          settings.saving = false;
        }
      }

      async function clearCredentials() {
        if (settings.saving) return;
        settings.saving = true;
        settings.error = '';
        try {
          const result = await api.saveWidgetRepoConfig(settingsPayload({ clearCredentials: true }));
          if (!result || !result.ok) {
            settings.errors = (result && result.errors) || [];
            settings.error = (result && result.message) || '';
            return;
          }
          settings.form.accessKeyId = '';
          settings.form.accessKeySecret = '';
          applySnapshot(result.snapshot);
          settings.config = config.value;
          emit('toast', '已清除本机 OSS 凭据');
        } catch (error) {
          console.error('clear widget repo credentials failed', error);
          settings.error = '清除凭据失败';
        } finally {
          settings.saving = false;
        }
      }

      async function testCredentials() {
        if (settings.testing) return;
        settings.testing = true;
        settings.error = '';
        try {
          const result = await api.testWidgetRepoCredentials();
          if (!result || !result.ok) {
            settings.error = (result && result.message) || '连接失败';
            return;
          }
          emit(
            'toast',
            result.cleanup ? 'OSS 连接正常' : '写入成功，但探针清理失败（不影响发布）'
          );
        } catch (error) {
          console.error('test widget repo credentials failed', error);
          settings.error = '连接测试失败';
        } finally {
          settings.testing = false;
        }
      }

      async function openPluginFolder() {
        try {
          const result = await api.openWidgetPluginFolder();
          if (!result || !result.ok) emit('toast', '打开插件目录失败');
        } catch (error) {
          console.error('open widget plugin folder failed', error);
          emit('toast', '打开插件目录失败');
        }
      }

      async function createSample() {
        try {
          const result = await api.createSampleWidgetPlugin();
          if (result && result.sample && result.sample.ok) {
            emit('toast', '示例插件已创建，可在插件目录中修改');
            emit('changed');
          } else if (result && result.sample && result.sample.error === 'exists') {
            emit('toast', '示例插件已存在');
          } else {
            emit('toast', '创建示例插件失败');
          }
        } catch (error) {
          console.error('create sample widget plugin failed', error);
          emit('toast', '创建示例插件失败');
        }
      }

      async function exportDevKit() {
        try {
          const result = await api.exportWidgetDevKit();
          if (!result || !result.ok) {
            if (result && result.error !== 'cancelled') emit('toast', '导出开发包失败');
            return;
          }
          emit('toast', `开发包已导出：${result.path}`);
        } catch (error) {
          console.error('export widget dev kit failed', error);
          emit('toast', '导出开发包失败');
        }
      }

      async function copyPrompt() {
        try {
          const result = await api.copyWidgetDevPrompt();
          if (result && result.ok) emit('toast', 'AI 提示词已复制');
          else emit('toast', '复制失败');
        } catch (error) {
          console.error('copy widget dev prompt failed', error);
          emit('toast', '复制失败');
        }
      }

      function statusLabel(repo) {
        if (!repo) return '';
        if (repo.status === 'loading') return '读取中';
        if (repo.status === 'error') return '读取失败';
        if (repo.status === 'offline') return '离线缓存';
        if (repo.status === 'empty') return '还没有插件';
        if (repo.status === 'ready') return '已就绪';
        return '未加载';
      }

      function repoHint(repo) {
        if (!repo) return '';
        if (repo.error) return repo.error.message;
        if (repo.id === 'official') {
          return repo.writable ? '官方组件库，可发布' : 'miMoon 官方组件库，默认只读';
        }
        if (repo.writable) return '你自己的 OSS 组件库，可发布';
        return '你自己的 OSS 组件库，只读浏览';
      }

      function emptyText(repo) {
        if (!repo) return '';
        if (repo.id === 'official') return '官方组件库还没有插件。';
        if (!repo.writable) return '个人组件库还没有内容；补全 OSS 凭据后可以发布。';
        return '个人组件库还没有插件，点「发布插件」上传第一个。';
      }

      function sourceName(repoId) {
        return repoId === 'personal' ? '我的组件库' : '官方组件库';
      }

      function fmtBytes(value) {
        return formatBytes(value);
      }

      function fmtTime(value) {
        return formatTime(value);
      }

      function hostLabel(value) {
        const text = String(value || '');
        if (!text) return '未配置';
        try {
          return new URL(text).host || text;
        } catch {
          return text.length > 24 ? `${text.slice(0, 24)}…` : text;
        }
      }

      function onProgress(payload) {
        if (!payload) return;
        progress.value = payload;
        if (payload.task === 'publish' && publish.open) {
          const stage = payload.stage;
          publish.progressText =
            stage === 'package'
              ? '正在上传插件包…'
              : stage === 'media'
                ? '正在上传图标、预览图与说明…'
                : stage === 'index'
                  ? '正在更新组件库索引…'
                  : '正在处理…';
        }
      }

      function onRepoState(snapshot) {
        if (snapshot) applySnapshot(snapshot);
      }

                                          
      const REFRESH_TTL = 5 * 60 * 1000;
      function needsRefresh() {
        return repos.value.some(
          (repo) => !repo.fetchedAt || Date.now() - Number(repo.fetchedAt) > REFRESH_TTL
        );
      }

      watch(
        () => props.active,
        (active) => {
          if (!active) return;
          if (needsRefresh()) refreshAll();
        }
      );

      watch(
        () => props.pluginsRev,
        () => {
          load();
        }
      );

      watch(
        () => props.focusId,
        (id) => {
          if (!id) return;
          search.value = id;
          filter.value = 'all';
        }
      );

      onMounted(async () => {
        await load();
        unwatchers.push(api.onWidgetRepoProgress(onProgress));
        unwatchers.push(api.onWidgetRepoState(onRepoState));
        if (props.active && needsRefresh()) refreshAll();
      });

      onBeforeUnmount(() => {
        for (const unwatch of unwatchers.splice(0)) {
          if (typeof unwatch === 'function') unwatch();
        }
        if (preview.open) closePreview();
      });

      return {
        repos,
        config,
        loading,
        busy,
        progress,
        search,
        filter,
        filters,
        repoGroups,
        preview,
        previewSurfaces,
        previewWidget,
        publish,
        settings,
        credentialsConfigured,
        encryptionAvailable,
        installAsk,
        removeAsk,
        needForeignConfirm,
        canCommitPublish,
        statusLabel,
        repoHint,
        emptyText,
        pluginSurfaces,
        surfaceLabel,
        sourceName,
        fmtBytes,
        fmtTime,
        hostLabel,
        icon,
        load,
        refreshAll,
        refreshRepo,
        openPreview,
        closePreview,
        installPlugin,
        askInstall,
        closeInstallAsk,
        confirmInstallAsk,
        installFromPreview,
        askRemove,
        closeRemoveAsk,
        confirmRemove,
        emitAdd,
        isOnBoard,
        beginPublish,
        commitPublish,
        closePublish,
        openSettings,
        closeSettings,
        fillOfficial,
        disablePersonal,
        saveSettings,
        clearCredentials,
        testCredentials,
        openPluginFolder,
        createSample,
        exportDevKit,
        copyPrompt,
      };
    },
  };

  window.MiWidgetRepositoryPanel = WidgetRepositoryPanel;
})();
