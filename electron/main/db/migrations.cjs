// 应用数据库 schema 版本与迁移：统一在打开 mimoon.db 时执行。
// 历史版本的 workbench-store 单独写过 user_version=1，但它不代表完整 schema，
// 因此第一个统一基线迁移使用版本 2；新库和旧库都会安全补齐到 2。

const LATEST_SCHEMA_VERSION = 4;

// 旧版 widgets 表缺少部分列，统一在基线迁移里补齐。
function hasColumn(db, table, column) {
  return db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .some((row) => row.name === column);
}

// 仅用于内部固定表结构迁移，表名和列定义不来自外部输入。
function addColumnIfMissing(db, table, column, definition) {
  if (!hasColumn(db, table, column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

const MIGRATIONS = [
  {
    version: 2,
    name: 'unified-baseline',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS app_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          payload_json TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS workbench_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          appearance_mode TEXT NOT NULL,
          appearance_background TEXT NOT NULL,
          appearance_solid TEXT NOT NULL,
          columns_json TEXT NOT NULL,
          tags_json TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS workbench_tasks (
          id TEXT PRIMARY KEY,
          payload_json TEXT NOT NULL,
          sort_order INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS note_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          skin TEXT NOT NULL,
          width INTEGER NOT NULL,
          height INTEGER NOT NULL,
          opacity REAL NOT NULL,
          always_on_top INTEGER NOT NULL,
          click_through INTEGER NOT NULL,
          collapsed INTEGER NOT NULL,
          window_x INTEGER,
          window_y INTEGER,
          visible INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS note_pinned_tasks (
          task_id TEXT PRIMARY KEY,
          sort_order INTEGER NOT NULL,
          pinned_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS calendar_entries (
          entry_id TEXT PRIMARY KEY,
          day TEXT NOT NULL,
          kind TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS calendar_entries_day ON calendar_entries (day);

        CREATE TABLE IF NOT EXISTS calendar_tags (
          tag_id TEXT PRIMARY KEY,
          payload_json TEXT NOT NULL,
          sort_order INTEGER NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS calendar_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          payload_json TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS widgets (
          widget_id TEXT PRIMARY KEY,
          type TEXT NOT NULL,
          config_json TEXT NOT NULL,
          sort_order INTEGER NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          on_island INTEGER NOT NULL DEFAULT 0,
          on_screen INTEGER NOT NULL DEFAULT 0,
          screen_x INTEGER,
          screen_y INTEGER
        );

        CREATE TABLE IF NOT EXISTS widget_plugin_data (
          widget_id TEXT NOT NULL,
          data_key TEXT NOT NULL,
          value_json TEXT NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (widget_id, data_key)
        );

        CREATE TABLE IF NOT EXISTS widget_flex_clocks (
          widget_id TEXT NOT NULL,
          day TEXT NOT NULL,
          clock_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (widget_id, day)
        );

        CREATE TABLE IF NOT EXISTS widget_plugin_installs (
          plugin_id TEXT PRIMARY KEY,
          version TEXT NOT NULL,
          repo_id TEXT NOT NULL,
          repo_url TEXT NOT NULL,
          package_sha256 TEXT NOT NULL,
          publisher_id TEXT NOT NULL DEFAULT '',
          installed_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS widget_repo_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          payload_json TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS water_days (
          day TEXT PRIMARY KEY,
          cups INTEGER NOT NULL DEFAULT 0,
          ml INTEGER NOT NULL DEFAULT 0,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS reminder_marks (
          kind TEXT PRIMARY KEY,
          at INTEGER NOT NULL,
          day TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS focus_sessions (
          session_id TEXT PRIMARY KEY,
          day TEXT NOT NULL,
          started_at INTEGER NOT NULL,
          ended_at INTEGER,
          planned_ms INTEGER NOT NULL,
          focused_ms INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL,
          state_json TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS focus_sessions_day ON focus_sessions (day);

        CREATE TABLE IF NOT EXISTS care_marks (
          key TEXT PRIMARY KEY,
          at INTEGER NOT NULL,
          day TEXT NOT NULL,
          kind TEXT NOT NULL DEFAULT 'care',
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS care_marks_day ON care_marks (day);

        CREATE TABLE IF NOT EXISTS lyrics_cache (
          track_key TEXT PRIMARY KEY,
          title TEXT NOT NULL DEFAULT '',
          artist TEXT NOT NULL DEFAULT '',
          album TEXT NOT NULL DEFAULT '',
          duration_ms INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL,
          source TEXT NOT NULL,
          lrc TEXT NOT NULL DEFAULT '',
          offset_ms INTEGER NOT NULL DEFAULT 0,
          external_id TEXT NOT NULL DEFAULT '',
          updated_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS lyrics_cache_updated ON lyrics_cache (updated_at);

        CREATE TABLE IF NOT EXISTS ai_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          payload_json TEXT NOT NULL,
          api_key_enc TEXT NOT NULL DEFAULT '',
          updated_at INTEGER NOT NULL
        );
      `);

      addColumnIfMissing(db, 'widgets', 'on_island', 'INTEGER NOT NULL DEFAULT 0');
      addColumnIfMissing(db, 'widgets', 'on_screen', 'INTEGER NOT NULL DEFAULT 0');
      addColumnIfMissing(db, 'widgets', 'screen_x', 'INTEGER');
      addColumnIfMissing(db, 'widgets', 'screen_y', 'INTEGER');
      addColumnIfMissing(db, 'widget_plugin_installs', 'publisher_id', "TEXT NOT NULL DEFAULT ''");
    },
  },
  {
    version: 3,
    name: 'network-proxy',
    up(db) {
      // 网络代理设置与订阅原文只存本地库；凭据和运行时 secret 不进入本表。
      db.exec(`
        CREATE TABLE IF NOT EXISTS network_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          payload_json TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS network_profiles (
          profile_id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          source_type TEXT NOT NULL,
          source_url TEXT NOT NULL DEFAULT '',
          raw_yaml TEXT NOT NULL,
          node_count INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
      `);
    },
  },
  {
    version: 4,
    name: 'network-profile-revisions',
    up(db) {
      // 每份订阅只保留上一份可用配置；更新或回滚成功前一直留在这里，失败时可直接恢复。
      db.exec(`
        CREATE TABLE IF NOT EXISTS network_profile_revisions (
          profile_id TEXT PRIMARY KEY,
          raw_yaml TEXT NOT NULL,
          node_count INTEGER NOT NULL DEFAULT 0,
          saved_at INTEGER NOT NULL
        );
      `);
    },
  },
];

function schemaVersion(db) {
  const row = db.prepare('PRAGMA user_version').get();
  return Number(row && row.user_version) || 0;
}

// 单向执行待应用迁移；单个迁移失败时回滚并保持原 user_version。
function applyMigrations(db, options = {}) {
  const migrations = Array.isArray(options.migrations) ? options.migrations : MIGRATIONS;
  const latest = Number.isInteger(options.latestVersion)
    ? options.latestVersion
    : Math.max(0, ...migrations.map((item) => Number(item.version) || 0));
  const fromVersion = schemaVersion(db);
  if (fromVersion > latest) {
    throw new Error(
      `database schema version ${fromVersion} is newer than supported version ${latest}`
    );
  }
  const pending = migrations
    .filter((item) => Number(item.version) > fromVersion)
    .sort((left, right) => left.version - right.version);
  const applied = [];
  for (const migration of pending) {
    const version = Number(migration.version);
    if (!Number.isInteger(version) || version <= 0) {
      throw new Error(`invalid migration version: ${migration.version}`);
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      migration.up(db);
      db.exec(`PRAGMA user_version = ${version}`);
      db.exec('COMMIT');
      applied.push({ version, name: migration.name || '' });
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // 回滚失败时保留原始迁移异常，便于定位。
      }
      throw error;
    }
  }
  return {
    fromVersion,
    toVersion: schemaVersion(db),
    applied,
  };
}

module.exports = {
  LATEST_SCHEMA_VERSION,
  MIGRATIONS,
  applyMigrations,
  schemaVersion,
};
