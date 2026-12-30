// 在线组件仓库的本机存储：个人库配置（含加密凭据）与插件安装记录。
// 只操作自己的两张表，连接由统一数据库服务提供或按路径自动解析。

const { resolveDatabase } = require('../../db/database.cjs');

function createWidgetRepoStore(databasePath) {
  const resolved = resolveDatabase(databasePath);
  let db = resolved.db;
  const databaseHandle = resolved.handle;
  const ownsDatabase = resolved.owned;
  const resolvedPath = databaseHandle ? databaseHandle.filePath : databasePath;
  let config = null;
  const installs = new Map();
  if (!db && resolved.error) {
    console.error('open widget repository sqlite failed', resolved.error);
  }

  function readConfig() {
    if (!db) return null;
    try {
      const row = db.prepare('SELECT payload_json FROM widget_repo_settings WHERE id = 1').get();
      if (!row) return null;
      return JSON.parse(row.payload_json);
    } catch (error) {
      console.error('read widget repo config failed', error);
      return null;
    }
  }

  function readInstalls() {
    installs.clear();
    if (!db) return;
    try {
      const rows = db
        .prepare(`
          SELECT plugin_id, version, repo_id, repo_url, package_sha256,
                 publisher_id, installed_at, updated_at
          FROM widget_plugin_installs
        `)
        .all();
      for (const row of rows) {
        installs.set(String(row.plugin_id), {
          id: String(row.plugin_id),
          version: String(row.version),
          repoId: String(row.repo_id),
          repoUrl: String(row.repo_url),
          sha256: String(row.package_sha256),
          publisherId: String(row.publisher_id || ''),
          installedAt: Number(row.installed_at) || 0,
          updatedAt: Number(row.updated_at) || 0,
        });
      }
    } catch (error) {
      console.error('read widget plugin installs failed', error);
    }
  }

  config = readConfig();
  readInstalls();

  return {
    filePath: resolvedPath,
    getConfig: () => (config ? { ...config } : null),
    saveConfig(next) {
      config = next && typeof next === 'object' ? { ...next } : null;
      if (!db) return false;
      try {
        db.prepare(`
          INSERT INTO widget_repo_settings (id, payload_json, updated_at)
          VALUES (1, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            payload_json = excluded.payload_json,
            updated_at = excluded.updated_at
        `).run(JSON.stringify(config || {}), Date.now());
        return true;
      } catch (error) {
        console.error('save widget repo config failed', error);
        return false;
      }
    },
    getInstalls: () => [...installs.values()].map((item) => ({ ...item })),
    getInstall(id) {
      const record = installs.get(String(id || ''));
      return record ? { ...record } : null;
    },
    upsertInstall(record) {
      if (!record || !record.id) return false;
      const now = Date.now();
      const next = {
        id: String(record.id),
        version: String(record.version || ''),
        repoId: String(record.repoId || ''),
        repoUrl: String(record.repoUrl || ''),
        sha256: String(record.sha256 || ''),
        publisherId: String(record.publisherId || ''),
        installedAt: Number(record.installedAt) || now,
        updatedAt: now,
      };
      installs.set(next.id, next);
      if (!db) return false;
      try {
        db.prepare(`
          INSERT INTO widget_plugin_installs (
            plugin_id, version, repo_id, repo_url, package_sha256,
            publisher_id, installed_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(plugin_id) DO UPDATE SET
            version = excluded.version,
            repo_id = excluded.repo_id,
            repo_url = excluded.repo_url,
            package_sha256 = excluded.package_sha256,
            publisher_id = excluded.publisher_id,
            installed_at = excluded.installed_at,
            updated_at = excluded.updated_at
        `).run(
          next.id,
          next.version,
          next.repoId,
          next.repoUrl,
          next.sha256,
          next.publisherId,
          next.installedAt,
          next.updatedAt
        );
        return true;
      } catch (error) {
        console.error('save widget plugin install failed', error);
        return false;
      }
    },
    removeInstall(id) {
      const key = String(id || '');
      const existed = installs.delete(key);
      if (!db) return existed;
      try {
        db.prepare('DELETE FROM widget_plugin_installs WHERE plugin_id = ?').run(key);
        return true;
      } catch (error) {
        console.error('remove widget plugin install failed', error);
        return false;
      }
    },
    // 启动时清理文件夹已不存在的安装记录。
    pruneInstalls(exists) {
      if (typeof exists !== 'function') return;
      for (const id of [...installs.keys()]) {
        let present = false;
        try {
          present = exists(id) === true;
        } catch {
          present = false;
        }
        if (!present) installs.delete(id);
      }
    },
    close() {
      if (!db) return;
      if (ownsDatabase && databaseHandle) {
        try {
          databaseHandle.close();
        } catch (error) {
          console.error('close widget repository sqlite failed', error);
        }
      }
      db = null;
    },
  };
}

module.exports = { createWidgetRepoStore };
