// 应用数据库统一入口：单连接、统一 PRAGMA、版本化迁移、事务与备份。
// 业务 store 可以传入数据库句柄共享连接，也可以传路径自行打开（测试和独立使用）。

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { MIGRATIONS, applyMigrations, schemaVersion } = require('./migrations.cjs');

const DATABASE_HANDLE = Symbol.for('mimoon.database.handle');
const MAX_BACKUPS = 5;

function isDatabaseHandle(value) {
  return Boolean(value && typeof value === 'object' && value[DATABASE_HANDLE] === true);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// 自动备份只保留最近几份，避免长期升级累积大量文件。
function pruneBackups(filePath, keep = MAX_BACKUPS) {
  const dir = path.dirname(filePath);
  const base = path.basename(filePath);
  const pattern = new RegExp(`^${escapeRegExp(base)}\\.bak-v\\d+-\\d+(?:-\\d+)?$`);
  let files = [];
  try {
    files = fs
      .readdirSync(dir)
      .filter((name) => pattern.test(name))
      .sort()
      .reverse();
  } catch {
    return;
  }
  for (const name of files.slice(keep)) {
    try {
      fs.unlinkSync(path.join(dir, name));
    } catch {
      // 备份清理失败不影响当前迁移。
    }
  }
}

function createBackupFile(db, filePath) {
  const dir = path.dirname(filePath);
  const base = path.basename(filePath);
  const version = schemaVersion(db);
  const stamp = Date.now();
  let targetPath = path.join(dir, `${base}.bak-v${version}-${stamp}`);
  let suffix = 1;
  while (fs.existsSync(targetPath)) {
    targetPath = path.join(dir, `${base}.bak-v${version}-${stamp}-${suffix}`);
    suffix += 1;
  }
  db.prepare('VACUUM INTO ?').run(targetPath);
  pruneBackups(filePath);
  return targetPath;
}

function tableCount(db) {
  const row = db
    .prepare(
      "SELECT COUNT(*) AS total FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
    )
    .get();
  return Number(row && row.total) || 0;
}

function createUnavailableHandle(filePath, error) {
  return {
    [DATABASE_HANDLE]: true,
    ok: false,
    db: null,
    filePath,
    schemaVersion: 0,
    error,
    close() {},
    transaction() {
      throw error || new Error('database unavailable');
    },
    checkIntegrity() {
      return {
        ok: false,
        messages: [String((error && error.message) || error || 'database unavailable')],
      };
    },
    backupTo() {
      throw error || new Error('database unavailable');
    },
  };
}

function openAppDatabase(filePath, options = {}) {
  const databasePath = typeof filePath === 'string' ? filePath : '';
  if (!databasePath) {
    return createUnavailableHandle(databasePath, new Error('database path is required'));
  }
  let db = null;
  try {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    db = new DatabaseSync(databasePath);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 3000;
      PRAGMA foreign_keys = ON;
    `);

    const fromVersion = schemaVersion(db);
    const migrations = Array.isArray(options.migrations) ? options.migrations : MIGRATIONS;
    const latestVersion = Number.isInteger(options.latestVersion)
      ? options.latestVersion
      : Math.max(0, ...migrations.map((item) => Number(item.version) || 0));
    let backupPath = '';
    if (fromVersion < latestVersion && tableCount(db) > 0 && options.backup !== false) {
      backupPath = createBackupFile(db, databasePath);
    }
    const migrationResult = applyMigrations(db, {
      migrations,
      latestVersion,
    });
    const currentVersion = migrationResult.toVersion;
    let closed = false;
    let transactionDepth = 0;

    const handle = {
      [DATABASE_HANDLE]: true,
      ok: true,
      db,
      filePath: databasePath,
      schemaVersion: currentVersion,
      migration: migrationResult,
      backupPath,
      isOpen: () => !closed && Boolean(db),
      // 支持嵌套调用：外层 BEGIN IMMEDIATE，内层使用 SAVEPOINT。
      transaction(fn) {
        if (closed || !db) throw new Error('database is closed');
        const depth = transactionDepth;
        const savepoint = depth > 0 ? `mimoon_sp_${depth}` : '';
        if (savepoint) db.exec(`SAVEPOINT ${savepoint}`);
        else db.exec('BEGIN IMMEDIATE');
        transactionDepth += 1;
        try {
          const result = fn(db);
          if (savepoint) db.exec(`RELEASE SAVEPOINT ${savepoint}`);
          else db.exec('COMMIT');
          return result;
        } catch (error) {
          try {
            if (savepoint) {
              db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
              db.exec(`RELEASE SAVEPOINT ${savepoint}`);
            } else {
              db.exec('ROLLBACK');
            }
          } catch {
            // 保留原始业务异常。
          }
          throw error;
        } finally {
          transactionDepth = depth;
        }
      },
      checkIntegrity(mode = 'quick') {
        if (closed || !db) return { ok: false, messages: ['database is closed'] };
        const pragma = mode === 'full' ? 'integrity_check' : 'quick_check';
        const rows = db.prepare(`PRAGMA ${pragma}`).all();
        const messages = rows.map((row) => String(row[pragma] || Object.values(row)[0] || ''));
        return {
          ok: messages.length === 1 && messages[0] === 'ok',
          messages,
        };
      },
      backupTo(targetPath) {
        if (closed || !db) throw new Error('database is closed');
        const target = typeof targetPath === 'string' ? targetPath : '';
        if (!target) throw new Error('backup path is required');
        if (fs.existsSync(target)) throw new Error('backup target already exists');
        fs.mkdirSync(path.dirname(target), { recursive: true });
        db.prepare('VACUUM INTO ?').run(target);
        return target;
      },
      close() {
        if (closed || !db) return;
        closed = true;
        try {
          db.close();
        } finally {
          db = null;
          handle.db = null;
        }
      },
    };
    return handle;
  } catch (error) {
    if (db) {
      try {
        db.close();
      } catch {
        // 打开失败时关闭连接失败可以忽略。
      }
    }
    return createUnavailableHandle(databasePath, error);
  }
}

// store 第一参数兼容共享句柄与路径：共享句柄不归 store 所有，路径由 store 自行关闭。
function resolveDatabase(target, options = {}) {
  if (isDatabaseHandle(target)) {
    const available =
      target.ok === true && (typeof target.isOpen !== 'function' || target.isOpen());
    return {
      db: available ? target.db : null,
      handle: target,
      owned: false,
      error: available ? null : target.error || new Error('database is closed'),
    };
  }
  if (typeof target === 'string' && target) {
    const handle = openAppDatabase(target, options);
    return {
      db: handle.db,
      handle,
      owned: true,
      error: handle.error || null,
    };
  }
  return { db: null, handle: null, owned: false, error: null };
}

module.exports = {
  DATABASE_HANDLE,
  isDatabaseHandle,
  openAppDatabase,
  resolveDatabase,
  schemaVersion,
};
