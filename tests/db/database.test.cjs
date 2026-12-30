// 统一数据库服务测试：版本迁移、旧库兼容、事务回滚、备份与共享连接生命周期。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const {
  openAppDatabase,
  resolveDatabase,
  schemaVersion,
} = require('../../electron/main/db/database.cjs');
const { LATEST_SCHEMA_VERSION, applyMigrations } = require('../../electron/main/db/migrations.cjs');
const { createSettingsStore } = require('../../electron/main/services/settings-store.cjs');
const { createWorkbenchStore } = require('../../electron/main/services/workbench-store.cjs');
const { createWidgetStore } = require('../../electron/main/services/widget-store.cjs');

function withTempDir(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-db-'));
  try {
    return run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function listTables(db) {
  return db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    )
    .all()
    .map((row) => row.name);
}

test('新数据库一次完成基线迁移，表、索引、版本与完整性检查齐全', () => {
  withTempDir((dir) => {
    const file = path.join(dir, 'mimoon.db');
    const handle = openAppDatabase(file);
    assert.equal(handle.ok, true);
    assert.equal(handle.schemaVersion, LATEST_SCHEMA_VERSION);
    assert.equal(handle.migration.fromVersion, 0);
    assert.equal(handle.migration.applied.length, 3);
    assert.equal(handle.backupPath, '');

    const tables = listTables(handle.db);
    assert.equal(tables.length, 22);
    for (const table of [
      'app_settings',
      'workbench_tasks',
      'note_settings',
      'calendar_entries',
      'widgets',
      'widget_repo_settings',
      'water_days',
      'focus_sessions',
      'care_marks',
      'lyrics_cache',
      'ai_settings',
      'network_settings',
      'network_profiles',
      'network_profile_revisions',
    ]) {
      assert.ok(tables.includes(table), `缺少表 ${table}`);
    }
    const indexes = handle.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'")
      .all()
      .map((row) => row.name);
    for (const index of [
      'calendar_entries_day',
      'focus_sessions_day',
      'care_marks_day',
      'lyrics_cache_updated',
    ]) {
      assert.ok(indexes.includes(index), `缺少索引 ${index}`);
    }
    assert.deepEqual(handle.checkIntegrity('quick'), { ok: true, messages: ['ok'] });
    assert.deepEqual(handle.checkIntegrity('full'), { ok: true, messages: ['ok'] });
    handle.close();

    const reopened = openAppDatabase(file);
    assert.equal(reopened.ok, true);
    assert.equal(reopened.migration.applied.length, 0);
    assert.equal(reopened.schemaVersion, LATEST_SCHEMA_VERSION);
    assert.equal(reopened.backupPath, '');
    reopened.close();
  });
});

test('历史 user_version=1 旧库升级到当前版本，保留数据并补齐表和 widgets 列', () => {
  withTempDir((dir) => {
    const file = path.join(dir, 'mimoon.db');
    const legacy = new DatabaseSync(file);
    legacy.exec(`
      CREATE TABLE workbench_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        appearance_mode TEXT NOT NULL,
        appearance_background TEXT NOT NULL,
        appearance_solid TEXT NOT NULL,
        columns_json TEXT NOT NULL,
        tags_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE widgets (
        widget_id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        config_json TEXT NOT NULL,
        sort_order INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        on_island INTEGER NOT NULL DEFAULT 0
      );
      PRAGMA user_version = 1;
    `);
    const now = Date.now();
    legacy
      .prepare(
        `INSERT INTO widgets
          (widget_id, type, config_json, sort_order, created_at, updated_at, on_island)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run('widget-old', 'salary-timer', '{}', 0, now, now, 1);
    legacy.close();

    const handle = openAppDatabase(file);
    assert.equal(handle.ok, true);
    assert.equal(handle.schemaVersion, LATEST_SCHEMA_VERSION);
    assert.equal(handle.migration.fromVersion, 1);
    assert.equal(handle.migration.applied.length, 3);
    assert.ok(handle.backupPath);
    assert.equal(fs.existsSync(handle.backupPath), true);

    const tables = listTables(handle.db);
    assert.ok(tables.includes('app_settings'));
    assert.ok(tables.includes('ai_settings'));
    const widget = handle.db.prepare('SELECT * FROM widgets WHERE widget_id = ?').get('widget-old');
    assert.equal(widget.on_island, 1);
    assert.equal(widget.on_screen, 0);
    assert.equal(widget.screen_x, null);
    assert.equal(widget.screen_y, null);
    assert.equal(handle.checkIntegrity().ok, true);
    handle.close();

    // 自动备份可被重新打开，旧版本数据仍可读取。
    const backup = new DatabaseSync(handle.backupPath, { readOnly: true });
    assert.equal(backup.prepare('PRAGMA user_version').get().user_version, 1);
    assert.equal(backup.prepare('SELECT COUNT(*) AS total FROM widgets').get().total, 1);
    backup.close();
  });
});

test('共享连接下关闭单个 store 不影响其他 store，直到数据库句柄关闭', () => {
  withTempDir((dir) => {
    const file = path.join(dir, 'mimoon.db');
    const handle = openAppDatabase(file);
    const settingsStore = createSettingsStore(handle, path.join(dir, 'settings.json'));
    const workbenchStore = createWorkbenchStore(
      handle,
      path.join(dir, 'workbench.json'),
      path.join(dir, 'workbench.db')
    );
    const widgetStore = createWidgetStore(handle);
    settingsStore.load();
    workbenchStore.load();
    widgetStore.load();

    const saved = settingsStore.set({ ...settingsStore.get(), noticeAutoDismiss: 12 });
    assert.equal(saved.noticeAutoDismiss, 12);
    settingsStore.save();
    settingsStore.close();

    // 第一个 store 关闭后共享连接仍可使用。
    assert.equal(workbenchStore.addTask({ title: '共享连接测试' }).ok, true);
    workbenchStore.save();
    assert.equal(widgetStore.add('salary-timer', { flexMinutes: 15 }).ok, true);
    widgetStore.save();
    assert.equal(handle.isOpen(), true);
    workbenchStore.close();
    widgetStore.close();

    const check = new DatabaseSync(file, { readOnly: true });
    assert.equal(check.prepare('SELECT COUNT(*) AS total FROM workbench_tasks').get().total, 1);
    assert.equal(check.prepare('SELECT COUNT(*) AS total FROM widgets').get().total, 1);
    check.close();
    handle.close();
  });
});

test('路径参数仍由 store 自行打开并关闭，resolveDatabase 正确区分所有权', () => {
  withTempDir((dir) => {
    const file = path.join(dir, 'mimoon.db');
    const shared = openAppDatabase(file);
    const sharedResolved = resolveDatabase(shared);
    assert.equal(sharedResolved.owned, false);
    assert.equal(sharedResolved.db, shared.db);
    assert.equal(sharedResolved.handle, shared);
    shared.close();
    assert.equal(shared.db, null);
    const closedResolved = resolveDatabase(shared);
    assert.equal(closedResolved.owned, false);
    assert.equal(closedResolved.db, null);
    assert.ok(closedResolved.error);

    const ownedResolved = resolveDatabase(path.join(dir, 'other.db'));
    assert.equal(ownedResolved.owned, true);
    assert.equal(ownedResolved.handle.ok, true);
    ownedResolved.handle.close();
    assert.equal(ownedResolved.handle.isOpen(), false);
  });
});

test('transaction 支持提交、异常回滚与嵌套 SAVEPOINT 回滚', () => {
  withTempDir((dir) => {
    const handle = openAppDatabase(path.join(dir, 'mimoon.db'));
    handle.transaction((db) => {
      db.prepare('INSERT INTO app_settings (id, payload_json, updated_at) VALUES (1, ?, ?)').run(
        '{}',
        1
      );
    });
    assert.equal(handle.db.prepare('SELECT COUNT(*) AS total FROM app_settings').get().total, 1);

    assert.throws(() => {
      handle.transaction((db) => {
        db.prepare('UPDATE app_settings SET payload_json = ? WHERE id = 1').run('{"bad":true}');
        throw new Error('rollback outer');
      });
    }, /rollback outer/);
    assert.equal(
      handle.db.prepare('SELECT payload_json FROM app_settings WHERE id = 1').get().payload_json,
      '{}'
    );

    handle.transaction((db) => {
      db.prepare('UPDATE app_settings SET payload_json = ? WHERE id = 1').run('{"outer":true}');
      assert.throws(() => {
        handle.transaction((inner) => {
          inner
            .prepare('UPDATE app_settings SET payload_json = ? WHERE id = 1')
            .run('{"inner":true}');
          throw new Error('rollback inner');
        });
      }, /rollback inner/);
    });
    assert.equal(
      handle.db.prepare('SELECT payload_json FROM app_settings WHERE id = 1').get().payload_json,
      '{"outer":true}'
    );
    handle.close();
  });
});

test('迁移失败回滚并保持原版本；高于当前支持的版本拒绝降级', () => {
  withTempDir((dir) => {
    const file = path.join(dir, 'mimoon.db');
    const db = new DatabaseSync(file);
    db.exec('CREATE TABLE sample (id INTEGER PRIMARY KEY, value TEXT); PRAGMA user_version = 2;');
    db.prepare('INSERT INTO sample (id, value) VALUES (1, ?)').run('before');
    assert.throws(
      () =>
        applyMigrations(db, {
          latestVersion: 3,
          migrations: [
            {
              version: 3,
              name: 'failing',
              up(conn) {
                conn.prepare('UPDATE sample SET value = ? WHERE id = 1').run('after');
                throw new Error('migration boom');
              },
            },
          ],
        }),
      /migration boom/
    );
    assert.equal(schemaVersion(db), 2);
    assert.equal(db.prepare('SELECT value FROM sample WHERE id = 1').get().value, 'before');

    assert.throws(
      () =>
        applyMigrations(db, {
          latestVersion: 1,
          migrations: [],
        }),
      /newer than supported/
    );
    db.close();
  });
});

test('backupTo 生成可打开副本，拒绝覆盖已存在文件，空路径返回不可用句柄', () => {
  withTempDir((dir) => {
    const file = path.join(dir, 'mimoon.db');
    const target = path.join(dir, 'manual-backup.db');
    const handle = openAppDatabase(file);
    handle.db
      .prepare('INSERT INTO app_settings (id, payload_json, updated_at) VALUES (1, ?, ?)')
      .run('{"backup":true}', 1);
    assert.equal(handle.backupTo(target), target);
    assert.equal(fs.existsSync(target), true);
    assert.throws(() => handle.backupTo(target), /already exists/);
    handle.close();

    const copy = new DatabaseSync(target, { readOnly: true });
    assert.equal(
      copy.prepare('SELECT payload_json FROM app_settings WHERE id = 1').get().payload_json,
      '{"backup":true}'
    );
    copy.close();

    const invalid = openAppDatabase('');
    assert.equal(invalid.ok, false);
    assert.equal(invalid.db, null);
    assert.equal(invalid.checkIntegrity().ok, false);
  });
});
