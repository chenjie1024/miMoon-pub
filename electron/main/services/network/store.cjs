// 网络代理本地存储：设置与订阅原文写入共享 mimoon.db，不向渲染层暴露订阅地址。
// 数据库不可用时退回内存，避免拖垮应用启动；所有写入都以白名单重新清洗。

const crypto = require('node:crypto');
const { resolveDatabase } = require('../../db/database.cjs');
const { normalizeUsage } = require('./subscription-usage.cjs');
const { validAutoInterval } = require('./subscription-update.cjs');
const {
  NETWORK_DEFAULTS,
  MODES,
  TUN_STACKS,
  MIN_MIXED_PORT,
  MAX_MIXED_PORT,
  MAX_PROFILES,
  MAX_PROXY_GROUPS,
  MAX_CONFIG_BYTES,
  AUTO_UPDATE_DEFAULT_MINUTES,
  MAX_NODE_FAVORITES,
  MAX_NODE_RECENT,
} = require('./constants.cjs');

function plainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function shortText(value, limit) {
  return typeof value === 'string' ? value.trim().slice(0, limit) : '';
}

function validMixedPort(value, fallback = NETWORK_DEFAULTS.mixedPort) {
  const port = Number(value);
  if (!Number.isInteger(port) || port < MIN_MIXED_PORT || port > MAX_MIXED_PORT) return fallback;
  return port;
}

function sanitizeSelections(value) {
  const out = {};
  const source = plainObject(value);
  for (const [profileId, choices] of Object.entries(source).slice(0, MAX_PROFILES)) {
    const id = shortText(profileId, 80);
    const item = plainObject(choices);
    const groups = {};
    for (const [group, name] of Object.entries(item).slice(0, MAX_PROXY_GROUPS + 1)) {
      const groupName = shortText(group, 160);
      const proxyName = shortText(name, 160);
      if (groupName && proxyName) groups[groupName] = proxyName;
    }
    if (id && Object.keys(groups).length) out[id] = groups;
  }
  return out;
}

function sanitizeNodeNames(value, limit) {
  const names = [];
  const seen = new Set();
  for (const raw of Array.isArray(value) ? value : []) {
    const name = shortText(raw, 160);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
    if (names.length >= limit) break;
  }
  return names;
}

// 收藏与最近使用跟着订阅走：切换订阅不会串用，删除订阅时一并清理。
function sanitizeNodePreferences(value) {
  const out = {};
  for (const [profileId, choices] of Object.entries(plainObject(value)).slice(0, MAX_PROFILES)) {
    const id = shortText(profileId, 80);
    if (!id) continue;
    const item = plainObject(choices);
    const favorites = sanitizeNodeNames(item.favorites, MAX_NODE_FAVORITES);
    const recent = sanitizeNodeNames(item.recent, MAX_NODE_RECENT);
    if (favorites.length || recent.length) out[id] = { favorites, recent };
  }
  return out;
}

function sanitizeUsage(value) {
  const records = [];
  for (const [id, usage] of Object.entries(plainObject(value)).slice(0, MAX_PROFILES)) {
    const normalized = normalizeUsage(usage);
    if (id && normalized) records.push([id, normalized]);
  }
  return Object.fromEntries(records);
}

function boundedInteger(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(number)));
}

// 通知记录只保存已经展示过的条件标识，用于避免每次刷新重复提醒。
function sanitizeUsageReminder(value) {
  const source = plainObject(value);
  const defaults = NETWORK_DEFAULTS.usageReminder;
  const notified = {};
  for (const [id, raw] of Object.entries(plainObject(source.notified)).slice(0, MAX_PROFILES)) {
    const profileId = shortText(id, 80);
    if (!profileId) continue;
    const item = plainObject(raw);
    const record = {};
    const low = Number(item.low);
    if (Number.isFinite(low) && low > 0 && low <= 100) record.low = Math.floor(low);
    const expire = Number(item.expire);
    if (Number.isFinite(expire) && expire > 0) record.expire = Math.floor(expire);
    if (record.low || record.expire) notified[profileId] = record;
  }
  return {
    enabled: source.enabled !== false,
    thresholdPercent: boundedInteger(source.thresholdPercent, 0, 100, defaults.thresholdPercent),
    expireDays: boundedInteger(source.expireDays, 0, 30, defaults.expireDays),
    notified,
  };
}

function nonNegativeInteger(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 0;
  return Math.min(Math.floor(number), Number.MAX_SAFE_INTEGER);
}

// 每份订阅独立记录自动更新间隔、上次结果与错误；未知字段不进入设置表。
function sanitizeAutoUpdate(value) {
  const records = [];
  for (const [id, raw] of Object.entries(plainObject(value)).slice(0, MAX_PROFILES)) {
    const profileId = shortText(id, 80);
    if (!profileId) continue;
    const source = plainObject(raw);
    records.push([
      profileId,
      {
        enabled: source.enabled === true,
        intervalMinutes: validAutoInterval(
          source.intervalMinutes === undefined ? AUTO_UPDATE_DEFAULT_MINUTES : source.intervalMinutes
        ),
        enabledAt: nonNegativeInteger(source.enabledAt),
        lastCheckedAt: nonNegativeInteger(source.lastCheckedAt),
        lastUpdatedAt: nonNegativeInteger(source.lastUpdatedAt),
        lastStatus: ['updated', 'unchanged', 'error'].includes(source.lastStatus) ? source.lastStatus : '',
        lastMethod: ['hot', 'restart', 'saved', 'none'].includes(source.lastMethod) ? source.lastMethod : '',
        lastMessage: shortText(source.lastMessage, 240),
      },
    ]);
  }
  return Object.fromEntries(records);
}

// 只保留可恢复的代理原值；未知来源的数据一律丢弃。
function sanitizeProxyBackup(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const backup = {};
  for (const key of ['ProxyEnable', 'ProxyServer', 'ProxyOverride']) {
    const item = value[key];
    if (!item || typeof item !== 'object') continue;
    backup[key] = {
      exists: item.exists === true,
      value: String(item.value == null ? '' : item.value).slice(0, 2048),
      type: item.type === 'DWORD' ? 'DWORD' : 'SZ',
    };
  }
  if (!backup.ProxyEnable && !backup.ProxyServer && !backup.ProxyOverride) return null;
  const applied = value.applied && typeof value.applied === 'object' ? value.applied : {};
  backup.applied = {
    ProxyEnable: applied.ProxyEnable === 1 || applied.ProxyEnable === true ? 1 : 0,
    ProxyServer: String(applied.ProxyServer || '').slice(0, 2048),
    ProxyOverride: String(applied.ProxyOverride || '').slice(0, 2048),
  };
  return backup;
}

function sanitizeSettings(raw) {
  const source = plainObject(raw);
  return {
    activeProfileId: shortText(source.activeProfileId, 80),
    mode: MODES.includes(source.mode) ? source.mode : NETWORK_DEFAULTS.mode,
    systemProxy: source.systemProxy === true,
    tunEnabled: source.tunEnabled === true,
    tunStack: TUN_STACKS.includes(source.tunStack) ? source.tunStack : NETWORK_DEFAULTS.tunStack,
    mixedPort: validMixedPort(source.mixedPort),
    selections: sanitizeSelections(source.selections),
    subscriptionUsage: sanitizeUsage(source.subscriptionUsage),
    subscriptionAutoUpdate: sanitizeAutoUpdate(source.subscriptionAutoUpdate),
    nodePreferences: sanitizeNodePreferences(source.nodePreferences),
    usageReminder: sanitizeUsageReminder(source.usageReminder),
    proxyBackup: sanitizeProxyBackup(source.proxyBackup),
  };
}

function sanitizeProfileRecord(input) {
  const source = plainObject(input);
  const rawYaml = typeof source.rawYaml === 'string' ? source.rawYaml : '';
  if (Buffer.byteLength(rawYaml, 'utf8') > MAX_CONFIG_BYTES) throw new Error('订阅配置过大');
  const profileId = shortText(source.id, 64);
  if (!profileId) throw new Error('缺少订阅标识');
  const name = shortText(source.name, 80) || '未命名订阅';
  const sourceType = source.sourceType === 'url' ? 'url' : 'yaml';
  const sourceUrl = sourceType === 'url' ? shortText(source.sourceUrl, 2048) : '';
  const now = Date.now();
  return {
    id: profileId,
    name,
    sourceType,
    sourceUrl,
    rawYaml,
    nodeCount: Math.max(0, Math.round(Number(source.nodeCount) || 0)),
    createdAt: Number(source.createdAt) || now,
    updatedAt: Number(source.updatedAt) || now,
  };
}

function createNetworkStore(filePath) {
  const resolved = resolveDatabase(filePath);
  let db = resolved.db;
  const databaseHandle = resolved.handle;
  const ownsDatabase = resolved.owned;
  let memorySettings = sanitizeSettings({});
  let memoryProfiles = new Map();
  let memoryRevisions = new Map();

  if (!db && resolved.error) console.error('open network sqlite failed', resolved.error);

  function getSettings() {
    if (!db) return sanitizeSettings(memorySettings);
    try {
      const row = db.prepare('SELECT payload_json FROM network_settings WHERE id = 1').get();
      return sanitizeSettings(row ? JSON.parse(row.payload_json) : {});
    } catch (error) {
      console.error('read network settings failed', error);
      return sanitizeSettings({});
    }
  }

  function saveSettings(patch) {
    const next = sanitizeSettings({ ...getSettings(), ...plainObject(patch) });
    if (!db) {
      memorySettings = next;
      return { ...next };
    }
    try {
      db.prepare(
        `INSERT INTO network_settings (id, payload_json, updated_at)
         VALUES (1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`
      ).run(JSON.stringify(next), Date.now());
    } catch (error) {
      console.error('write network settings failed', error);
      throw error;
    }
    return { ...next };
  }

  function toProfileSummary(row) {
    return {
      id: row.profile_id,
      name: row.name,
      sourceType: row.source_type,
      sourceUrl: row.source_url,
      nodeCount: Number(row.node_count) || 0,
      createdAt: Number(row.created_at) || 0,
      updatedAt: Number(row.updated_at) || 0,
      hasPrevious: row.has_previous === 1 || row.has_previous === true,
      revisionSavedAt: Number(row.revision_saved_at) || 0,
    };
  }

  function listProfiles() {
    if (!db) {
      return [...memoryProfiles.values()].map(({ rawYaml, ...summary }) => {
        const revision = memoryRevisions.get(summary.id);
        return { ...summary, hasPrevious: Boolean(revision), revisionSavedAt: revision ? revision.savedAt : 0 };
      });
    }
    const plainQuery = `SELECT profile_id, name, source_type, source_url, node_count, created_at, updated_at
                        FROM network_profiles ORDER BY created_at ASC, profile_id ASC`;
    try {
      return db
        .prepare(
          `SELECT p.profile_id, p.name, p.source_type, p.source_url, p.node_count,
                  p.created_at, p.updated_at,
                  CASE WHEN r.profile_id IS NULL THEN 0 ELSE 1 END AS has_previous,
                  COALESCE(r.saved_at, 0) AS revision_saved_at
           FROM network_profiles p
           LEFT JOIN network_profile_revisions r ON r.profile_id = p.profile_id
           ORDER BY p.created_at ASC, p.profile_id ASC`
        )
        .all()
        .map(toProfileSummary);
    } catch (error) {
      // 共享连接在旧库尚未迁移时会缺回滚表；仍返回订阅列表，不让整页报错。
      try {
        return db.prepare(plainQuery).all().map(toProfileSummary);
      } catch (fallbackError) {
        console.error('list network profiles failed', fallbackError || error);
        return [];
      }
    }
  }

  function countProfiles() {
    if (!db) return memoryProfiles.size;
    return db.prepare('SELECT COUNT(*) AS total FROM network_profiles').get().total;
  }

  function getProfile(profileId) {
    const id = shortText(profileId, 64);
    if (!id) return null;
    if (!db) return memoryProfiles.get(id) ? { ...memoryProfiles.get(id) } : null;
    try {
      const row = db.prepare('SELECT * FROM network_profiles WHERE profile_id = ?').get(id);
      return row ? { ...toProfileSummary(row), rawYaml: row.raw_yaml } : null;
    } catch (error) {
      console.error('read network profile failed', error);
      return null;
    }
  }

  function addProfile(input) {
    const record = sanitizeProfileRecord(input);
    if (countProfiles() >= MAX_PROFILES) throw new Error(`最多保存 ${MAX_PROFILES} 份订阅`);
    if (getProfile(record.id)) throw new Error('订阅标识重复');
    if (!db) {
      memoryProfiles.set(record.id, { ...record });
      return { ...record };
    }
    db.prepare(
      `INSERT INTO network_profiles
       (profile_id, name, source_type, source_url, raw_yaml, node_count, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      record.id,
      record.name,
      record.sourceType,
      record.sourceUrl,
      record.rawYaml,
      record.nodeCount,
      record.createdAt,
      record.updatedAt
    );
    return { ...record };
  }

  function updateProfile(profileId, patch) {
    const current = getProfile(profileId);
    if (!current) throw new Error('订阅不存在');
    const record = sanitizeProfileRecord({ ...current, ...plainObject(patch), id: current.id });
    record.updatedAt = Date.now();
    if (!db) {
      memoryProfiles.set(record.id, { ...record });
      return { ...record };
    }
    db.prepare(
      `UPDATE network_profiles
       SET name = ?, source_type = ?, source_url = ?, raw_yaml = ?, node_count = ?, updated_at = ?
       WHERE profile_id = ?`
    ).run(
      record.name,
      record.sourceType,
      record.sourceUrl,
      record.rawYaml,
      record.nodeCount,
      record.updatedAt,
      record.id
    );
    return { ...record };
  }

  function removeProfile(profileId) {
    const id = shortText(profileId, 64);
    if (!id) return false;
    const current = getProfile(id);
    if (!current) return false;
    if (!db) {
      memoryProfiles.delete(id);
      memoryRevisions.delete(id);
      return true;
    }
    db.prepare('DELETE FROM network_profiles WHERE profile_id = ?').run(id);
    try {
      db.prepare('DELETE FROM network_profile_revisions WHERE profile_id = ?').run(id);
    } catch (error) {
      console.error('remove network profile revision failed', error);
    }
    return true;
  }

  function getRevision(profileId) {
    const id = shortText(profileId, 64);
    if (!id) return null;
    if (!db) {
      const item = memoryRevisions.get(id);
      return item ? { ...item } : null;
    }
    try {
      const row = db
        .prepare('SELECT raw_yaml, node_count, saved_at FROM network_profile_revisions WHERE profile_id = ?')
        .get(id);
      if (!row) return null;
      return {
        rawYaml: row.raw_yaml,
        nodeCount: Number(row.node_count) || 0,
        savedAt: Number(row.saved_at) || 0,
      };
    } catch (error) {
      console.error('read network profile revision failed', error);
      return null;
    }
  }

  // 回滚副本与当前订阅分开存放，列表查询不会读取其中的 YAML 大文本。
  function saveRevision(profileId, input) {
    const id = shortText(profileId, 64);
    if (!id) throw new Error('缺少订阅标识');
    const source = plainObject(input);
    const rawYaml = typeof source.rawYaml === 'string' ? source.rawYaml : '';
    if (Buffer.byteLength(rawYaml, 'utf8') > MAX_CONFIG_BYTES) throw new Error('订阅配置过大');
    const record = {
      rawYaml,
      nodeCount: Math.max(0, Math.round(Number(source.nodeCount) || 0)),
      savedAt: nonNegativeInteger(source.savedAt) || Date.now(),
    };
    if (!db) {
      memoryRevisions.set(id, { ...record });
      return { ...record };
    }
    db.prepare(
      `INSERT INTO network_profile_revisions (profile_id, raw_yaml, node_count, saved_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(profile_id) DO UPDATE SET
         raw_yaml = excluded.raw_yaml, node_count = excluded.node_count, saved_at = excluded.saved_at`
    ).run(id, record.rawYaml, record.nodeCount, record.savedAt);
    return { ...record };
  }

  function clearRevision(profileId) {
    const id = shortText(profileId, 64);
    if (!id) return false;
    if (!db) return memoryRevisions.delete(id);
    const result = db.prepare('DELETE FROM network_profile_revisions WHERE profile_id = ?').run(id);
    return Number(result.changes) > 0;
  }

  function close() {
    if (!db) return;
    if (ownsDatabase && databaseHandle) {
      try {
        databaseHandle.close();
      } catch (error) {
        console.error('close network sqlite failed', error);
      }
    }
    db = null;
  }

  return {
    filePath: databaseHandle ? databaseHandle.filePath : typeof filePath === 'string' ? filePath : '',
    getSettings,
    saveSettings,
    listProfiles,
    countProfiles,
    getProfile,
    addProfile,
    updateProfile,
    removeProfile,
    getRevision,
    saveRevision,
    clearRevision,
    close,
  };
}

function newProfileId() {
  return crypto.randomUUID();
}

module.exports = {
  createNetworkStore,
  sanitizeSettings,
  sanitizeAutoUpdate,
  validMixedPort,
  newProfileId,
};
