// 小工具看板存储：组件实例、上屏位置与插件私有数据写入应用 SQLite 数据库。
// 内置/插件定义由调用方注入；存储层只做白名单清洗、迁移与读写。

const crypto = require('crypto');
const { BUILTIN_WIDGETS, BUILTIN_TYPES } = require('./widget-plugins/builtin.cjs');
const { resolveDatabase } = require('../db/database.cjs');

const MAX_WIDGETS = 20;
const WIDGET_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
// 未知/暂时缺失的插件仍要能读回来，type 只做格式校验，不在这里白名单拒绝。
const PLUGIN_TYPE = /^[a-z][a-z0-9-]{1,63}$/;
const DATA_KEY = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
const MAX_PLUGIN_DATA_KEYS = 100;
const MAX_PLUGIN_DATA_VALUE = 16 * 1024;
const MAX_PLUGIN_DATA_TOTAL = 256 * 1024;
const MAX_UNKNOWN_CONFIG = 16 * 1024;
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_CLOCK_AT = 8.64e15;

// 生成带前缀的唯一 ID。
function createWidgetId() {
  return `widget-${crypto.randomUUID()}`;
}

// 定义列表转 Map；数组、Map 都可以传，方便主进程和测试复用。
function createDefinitionMap(definitions) {
  const map = new Map();
  const list = definitions instanceof Map ? definitions.values() : definitions || [];
  for (const definition of list) {
    if (!definition || typeof definition.type !== 'string') continue;
    map.set(definition.type, definition);
  }
  return map;
}

// 未知插件配置只做 JSON 往返与大小限制，保留用户数据，避免插件临时失效就丢配置。
function sanitizeUnknownConfig(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  try {
    const text = JSON.stringify(value);
    if (!text || text.length > MAX_UNKNOWN_CONFIG) return {};
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

// 按类型清洗组件配置；未知插件返回通用 JSON 清洗结果，非法内置类型返回 null。
function sanitizeWidgetConfig(type, value, definitions = BUILTIN_WIDGETS) {
  const map = definitions instanceof Map ? definitions : createDefinitionMap(definitions);
  const definition = map.get(String(type || '').trim());
  if (!definition) return null;
  const config = definition.sanitizeConfig(value);
  return config && typeof config === 'object' ? config : null;
}

// 清洗单条组件记录，非法记录返回 null。
function sanitizeWidget(raw, index, definitions) {
  if (!raw || typeof raw !== 'object') return null;
  const type = String(raw.type || '').trim();
  const definition = definitions.get(type);
  let config = null;
  if (definition) {
    config = definition.sanitizeConfig(raw.config);
    if (!config) return null;
  } else if (PLUGIN_TYPE.test(type)) {
    config = sanitizeUnknownConfig(raw.config);
  } else {
    return null;
  }
  let id = String(raw.id || '').trim();
  if (!WIDGET_ID.test(id)) id = createWidgetId();
  const createdAt = Number.isFinite(Number(raw.createdAt))
    ? Math.round(Number(raw.createdAt))
    : Date.now();
  const updatedAt = Number.isFinite(Number(raw.updatedAt))
    ? Math.round(Number(raw.updatedAt))
    : createdAt;
  const screen =
    raw.screen && typeof raw.screen === 'object'
      ? {
          x:
            raw.screen.x == null || !Number.isFinite(Number(raw.screen.x))
              ? null
              : Math.round(Number(raw.screen.x)),
          y:
            raw.screen.y == null || !Number.isFinite(Number(raw.screen.y))
              ? null
              : Math.round(Number(raw.screen.y)),
        }
      : { x: null, y: null };
  return {
    id,
    type,
    config,
    onIsland: Boolean(raw.onIsland),
    onScreen: Boolean(raw.onScreen),
    screen,
    order: Number.isFinite(Number(raw.order)) ? Math.max(0, Math.round(Number(raw.order))) : index,
    createdAt,
    updatedAt,
  };
}

// 清洗完整组件列表：按 id 去重、限制数量并重新排序。
// 不在这里按 type 去重：插件 multiInstance 可能变化，按 type 去重会在重载时丢实例；
// 单实例约束放在 add() 里。
function sanitizeWidgets(value, definitions = createDefinitionMap(BUILTIN_WIDGETS)) {
  const map = definitions instanceof Map ? definitions : createDefinitionMap(definitions);
  const list = [];
  const seenIds = new Set();
  for (const raw of Array.isArray(value) ? value : []) {
    const widget = sanitizeWidget(raw, list.length, map);
    if (!widget) continue;
    if (seenIds.has(widget.id)) continue;
    seenIds.add(widget.id);
    list.push(widget);
    if (list.length >= MAX_WIDGETS) break;
  }
  return list.map((widget, index) => ({ ...widget, order: index }));
}

// 创建小工具看板持久化实例。
function createWidgetStore(filePath, options = {}) {
  let state = { widgets: [] };
  let definitions = createDefinitionMap(options.definitions || BUILTIN_WIDGETS);
  const resolved = resolveDatabase(filePath);
  let db = resolved.db;
  const databaseHandle = resolved.handle;
  const ownsDatabase = resolved.owned;
  const databasePath = databaseHandle ? databaseHandle.filePath : filePath;
  if (!db && resolved.error) console.error('open widgets sqlite failed', resolved.error);

  // 读取组件列表，兼容缺失或损坏的配置。
  function readState() {
    if (!db) {
      state = { widgets: [] };
      return state;
    }
    const rows = db
      .prepare(`
        SELECT widget_id, type, config_json, sort_order, created_at, updated_at,
               on_island, on_screen, screen_x, screen_y
        FROM widgets
        ORDER BY sort_order ASC
      `)
      .all();
    const widgets = [];
    for (const row of rows) {
      let config = null;
      try {
        config = JSON.parse(row.config_json);
      } catch {
        config = null;
      }
      widgets.push({
        id: row.widget_id,
        type: row.type,
        config,
        onIsland: Boolean(row.on_island),
        onScreen: Boolean(row.on_screen),
        screen: { x: row.screen_x, y: row.screen_y },
        order: row.sort_order,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      });
    }
    state = { widgets: sanitizeWidgets(widgets, definitions) };
    return state;
  }

  // 将完整组件列表写回 SQLite；同时清掉已删除实例的插件私有数据。
  function writeState() {
    if (!db) return;
    const now = Date.now();
    databaseHandle.transaction(() => {
      db.prepare('DELETE FROM widgets').run();
      const insert = db.prepare(`
        INSERT INTO widgets (
          widget_id, type, config_json, sort_order, created_at, updated_at,
          on_island, on_screen, screen_x, screen_y
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      state.widgets.forEach((widget, index) => {
        insert.run(
          widget.id,
          widget.type,
          JSON.stringify(widget.config),
          index,
          widget.createdAt || now,
          widget.updatedAt || now,
          widget.onIsland ? 1 : 0,
          widget.onScreen ? 1 : 0,
          widget.screen && widget.screen.x != null && Number.isFinite(Number(widget.screen.x))
            ? Math.round(Number(widget.screen.x))
            : null,
          widget.screen && widget.screen.y != null && Number.isFinite(Number(widget.screen.y))
            ? Math.round(Number(widget.screen.y))
            : null
        );
      });
      const ids = state.widgets.map((widget) => widget.id);
      if (ids.length) {
        const placeholders = ids.map(() => '?').join(', ');
        db.prepare(`DELETE FROM widget_plugin_data WHERE widget_id NOT IN (${placeholders})`).run(
          ...ids
        );
        db.prepare(`DELETE FROM widget_flex_clocks WHERE widget_id NOT IN (${placeholders})`).run(
          ...ids
        );
      } else {
        db.prepare('DELETE FROM widget_plugin_data').run();
        db.prepare('DELETE FROM widget_flex_clocks').run();
      }
    });
  }

  // 数据表里值必须是可 JSON 化的普通值。
  function serializeDataValue(value) {
    try {
      const text = JSON.stringify(value);
      if (text == null) return null;
      if (text.length > MAX_PLUGIN_DATA_VALUE) return null;
      return text;
    } catch {
      return null;
    }
  }

  return {
    filePath: databasePath,
    get: () => state,
    // 插件注册表重载后调用：新的定义立即参与清洗与新增校验。
    setDefinitions(next) {
      definitions = createDefinitionMap(next || BUILTIN_WIDGETS);
      state = { widgets: sanitizeWidgets(state.widgets, definitions) };
      return state;
    },
    set(next) {
      const source = next && typeof next === 'object' ? next : {};
      state = { widgets: sanitizeWidgets(source.widgets, definitions) };
      return state;
    },
    load() {
      return readState();
    },
    // 添加组件；内置单实例，插件按 multiInstance 决定能否重复添加。
    add(type, config) {
      const kind = String(type || '').trim();
      const definition = definitions.get(kind);
      if (!definition) return { ok: false, error: 'type' };
      if (
        definition.multiInstance !== true &&
        state.widgets.some((widget) => widget.type === kind)
      ) {
        return { ok: false, error: 'exists' };
      }
      if (state.widgets.length >= MAX_WIDGETS) {
        return { ok: false, error: 'limit' };
      }
      const now = Date.now();
      const widget = {
        id: createWidgetId(),
        type: kind,
        config: definition.sanitizeConfig(config),
        onIsland: false,
        onScreen: false,
        screen: { x: null, y: null },
        order: state.widgets.length,
        createdAt: now,
        updatedAt: now,
      };
      if (!widget.config) return { ok: false, error: 'config' };
      state.widgets = [...state.widgets, widget];
      return { ok: true, widget };
    },
    // 更新组件配置。
    update(id, config) {
      const widgetId = String(id || '');
      const index = state.widgets.findIndex((widget) => widget.id === widgetId);
      if (index < 0) return { ok: false, error: 'missing' };
      const widget = state.widgets[index];
      const definition = definitions.get(widget.type);
      if (!definition) return { ok: false, error: 'type' };
      const nextConfig = definition.sanitizeConfig(config);
      if (!nextConfig) return { ok: false, error: 'config' };
      const updated = {
        ...widget,
        config: nextConfig,
        updatedAt: Date.now(),
      };
      state.widgets = state.widgets.map((entry) =>
        entry.id === widgetId ? updated : entry
      );
      return { ok: true, widget: updated };
    },
    // 设置组件是否显示在灵动岛上。
    setIsland(id, value) {
      const widgetId = String(id || '');
      const index = state.widgets.findIndex((widget) => widget.id === widgetId);
      if (index < 0) return { ok: false, error: 'missing' };
      const widget = state.widgets[index];
      const updated = {
        ...widget,
        onIsland: Boolean(value),
        updatedAt: Date.now(),
      };
      state.widgets = state.widgets.map((entry) =>
        entry.id === widgetId ? updated : entry
      );
      return { ok: true, widget: updated };
    },
    // 设置组件是否上屏，并记录窗口位置（位置由主进程拖动后回写）。
    setScreen(id, patch) {
      const widgetId = String(id || '');
      const index = state.widgets.findIndex((widget) => widget.id === widgetId);
      if (index < 0) return { ok: false, error: 'missing' };
      const widget = state.widgets[index];
      const source = patch && typeof patch === 'object' ? patch : {};
      const nextScreen = {
        x:
          source.x === null
            ? null
            : Number.isFinite(Number(source.x))
              ? Math.round(Number(source.x))
              : widget.screen.x,
        y:
          source.y === null
            ? null
            : Number.isFinite(Number(source.y))
              ? Math.round(Number(source.y))
              : widget.screen.y,
      };
      const updated = {
        ...widget,
        onScreen:
          source.visible === undefined ? widget.onScreen : Boolean(source.visible),
        screen: nextScreen,
        updatedAt: Date.now(),
      };
      state.widgets = state.widgets.map((entry) =>
        entry.id === widgetId ? updated : entry
      );
      return { ok: true, widget: updated };
    },
    // 读取组件某天的弹性到岗时刻（当天首次活动时间戳）。
    getFlexClock(id, day) {
      if (!db) return null;
      const widgetId = String(id || '');
      const dayKey = String(day || '');
      if (!widgetId || !DAY_KEY.test(dayKey)) return null;
      const row = db
        .prepare('SELECT clock_at FROM widget_flex_clocks WHERE widget_id = ? AND day = ?')
        .get(widgetId, dayKey);
      const at = Math.round(Number(row && row.clock_at));
      return Number.isFinite(at) && at > 0 ? at : null;
    },
    // 写入组件某天的弹性到岗时刻；一天一条，重复写入沿用同一天记录。
    setFlexClock(id, day, at) {
      if (!db) return { ok: false, error: 'store' };
      const widgetId = String(id || '');
      const widget = state.widgets.find((entry) => entry.id === widgetId);
      if (!widget) return { ok: false, error: 'missing' };
      const dayKey = String(day || '');
      if (!DAY_KEY.test(dayKey)) return { ok: false, error: 'day' };
      const value = Math.round(Number(at));
      if (!Number.isFinite(value) || value <= 0 || value > MAX_CLOCK_AT) {
        return { ok: false, error: 'at' };
      }
      db.prepare(`
        INSERT INTO widget_flex_clocks (widget_id, day, clock_at, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(widget_id, day) DO UPDATE SET
          clock_at = excluded.clock_at,
          updated_at = excluded.updated_at
      `).run(widgetId, dayKey, value, Date.now());
      return { ok: true };
    },
    // 读取某个插件实例的私有键值数据。
    getPluginData(id) {
      if (!db) return {};
      const widgetId = String(id || '');
      const rows = db
        .prepare('SELECT data_key, value_json FROM widget_plugin_data WHERE widget_id = ?')
        .all(widgetId);
      const data = {};
      for (const row of rows) {
        if (!DATA_KEY.test(String(row.data_key || ''))) continue;
        try {
          data[row.data_key] = JSON.parse(row.value_json);
        } catch {
          // 损坏的单条数据直接跳过，不影响其他键。
        }
      }
      return data;
    },
    // 写入插件私有数据；按实例限制键数量、单值大小与总量。
    setPluginData(id, key, value) {
      const widgetId = String(id || '');
      const widget = state.widgets.find((entry) => entry.id === widgetId);
      if (!widget) return { ok: false, error: 'missing' };
      const definition = definitions.get(widget.type);
      if (!definition || definition.source !== 'plugin') {
        return { ok: false, error: 'type' };
      }
      const dataKey = String(key || '');
      if (!DATA_KEY.test(dataKey)) return { ok: false, error: 'key' };
      if (!db) return { ok: false, error: 'store' };
      const valueJson = serializeDataValue(value);
      if (valueJson == null) return { ok: false, error: 'value' };
      const rows = db
        .prepare('SELECT data_key, value_json FROM widget_plugin_data WHERE widget_id = ?')
        .all(widgetId);
      let total = 0;
      let exists = false;
      for (const row of rows) {
        if (row.data_key === dataKey) {
          exists = true;
          continue;
        }
        total += String(row.value_json || '').length;
      }
      if (!exists && rows.length >= MAX_PLUGIN_DATA_KEYS) {
        return { ok: false, error: 'quota' };
      }
      if (total + valueJson.length > MAX_PLUGIN_DATA_TOTAL) {
        return { ok: false, error: 'quota' };
      }
      db.prepare(`
        INSERT INTO widget_plugin_data (widget_id, data_key, value_json, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(widget_id, data_key) DO UPDATE SET
          value_json = excluded.value_json,
          updated_at = excluded.updated_at
      `).run(widgetId, dataKey, valueJson, Date.now());
      return { ok: true };
    },
    // 删除一个插件私有键。
    removePluginData(id, key) {
      if (!db) return { ok: false, error: 'store' };
      const widgetId = String(id || '');
      const widget = state.widgets.find((entry) => entry.id === widgetId);
      if (!widget) return { ok: false, error: 'missing' };
      const definition = definitions.get(widget.type);
      if (!definition || definition.source !== 'plugin') {
        return { ok: false, error: 'type' };
      }
      const dataKey = String(key || '');
      if (!DATA_KEY.test(dataKey)) return { ok: false, error: 'key' };
      db.prepare('DELETE FROM widget_plugin_data WHERE widget_id = ? AND data_key = ?').run(
        widgetId,
        dataKey
      );
      return { ok: true };
    },
    // 移除组件；同时清理私有数据，避免下次复用 id 时串数据。
    remove(id) {
      const widgetId = String(id || '');
      const exists = state.widgets.some((widget) => widget.id === widgetId);
      if (!exists) return { ok: false, error: 'missing' };
      state.widgets = state.widgets
        .filter((widget) => widget.id !== widgetId)
        .map((widget, index) => ({ ...widget, order: index }));
      if (db) {
        db.prepare('DELETE FROM widget_plugin_data WHERE widget_id = ?').run(widgetId);
        db.prepare('DELETE FROM widget_flex_clocks WHERE widget_id = ?').run(widgetId);
      }
      return { ok: true };
    },
    save() {
      try {
        writeState();
      } catch (error) {
        console.error('save widgets sqlite failed', error);
      }
    },
    close() {
      if (!db) return;
      if (ownsDatabase && databaseHandle) {
        try {
          databaseHandle.close();
        } catch (error) {
          console.error('close widgets sqlite failed', error);
        }
      }
      db = null;
    },
  };
}

module.exports = {
  createWidgetStore,
  sanitizeWidgetConfig,
  sanitizeWidgets,
  WIDGET_TYPES: BUILTIN_TYPES,
  MAX_WIDGETS,
  MAX_PLUGIN_DATA_KEYS,
  MAX_PLUGIN_DATA_VALUE,
  MAX_PLUGIN_DATA_TOTAL,
};
