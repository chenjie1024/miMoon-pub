// 截图 Agent 动作的纯逻辑：可编辑判断、标签解析、草稿、预览参数与确认补丁。
// 不依赖 DOM/Vue，可被 CaptureView 与 Node 测试共同复用。

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MiCaptureAgentActions = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  // 写入类动作可在确认前展开编辑区，复制和翻译保持一键执行。
  function assistantActionEditable(action) {
    return Boolean(
      action &&
      [
        'create_workbench_task',
        'update_workbench_task',
        'create_calendar_event',
        'set_work_clock',
      ].includes(action.type)
    );
  }

  // 把标签数组转成逗号分隔输入文本。
  function assistantTagsText(tags) {
    return Array.isArray(tags) ? tags.join(', ') : '';
  }

  // 解析用户修改后的标签输入并去重。
  function parseAssistantTags(value) {
    const tags = [];
    const seen = new Set();
    for (const raw of String(value || '').split(/[,，]/)) {
      const tag = raw.trim().slice(0, 20);
      const key = tag.toLowerCase();
      if (!tag || seen.has(key)) continue;
      seen.add(key);
      tags.push(tag);
      if (tags.length >= 5) break;
    }
    return tags;
  }

  // 为可编辑动作生成独立草稿，未点击确认前不修改主进程中的原动作。
  function assistantActionDraft(item) {
    const payload = item && item.payload ? item.payload : {};
    if (item.type === 'create_workbench_task') {
      return {
        title: payload.title || '',
        due: payload.due || '',
        dueTime: payload.dueTime || '',
        priority: payload.priority || 'normal',
        tagsText: assistantTagsText(payload.tags),
      };
    }
    if (item.type === 'update_workbench_task') {
      return {
        status: payload.status || '',
        appendRemark: payload.appendRemark || '',
        due: payload.due || '',
        dueTime: payload.dueTime || '',
        priority: payload.priority || '',
      };
    }
    if (item.type === 'create_calendar_event') {
      return {
        title: payload.title || '',
        day: payload.day || '',
        start: payload.start || '',
        end: payload.end || '',
        remindBeforeMinutes:
          payload.remindBeforeMinutes === null
            ? null
            : Number.isFinite(Number(payload.remindBeforeMinutes))
              ? Number(payload.remindBeforeMinutes)
              : 15,
        tagsText: assistantTagsText(payload.tags),
      };
    }
    if (item.type === 'set_work_clock') {
      return {
        day: payload.day || '',
        time: payload.time || '',
      };
    }
    return null;
  }

  // 生成编辑中或确认后的参数视图，摘要始终跟随当前草稿。
  function assistantPreviewPayload(action) {
    const payload = action && action.payload ? action.payload : {};
    if (!action || !action.editing || !action.draft) return payload;
    const draft = action.draft;
    if (action.type === 'create_workbench_task') {
      return {
        ...payload,
        title: draft.title,
        due: draft.due,
        dueTime: draft.dueTime,
        priority: draft.priority,
        tags: parseAssistantTags(draft.tagsText),
      };
    }
    if (action.type === 'update_workbench_task') {
      const status = draft.status || '';
      const column = (payload.statusOptions || []).find((item) => item.id === status);
      return {
        ...payload,
        status,
        statusTitle: column ? column.title : status,
        appendRemark: draft.appendRemark,
        due: draft.due,
        dueTime: draft.dueTime,
        priority: draft.priority,
      };
    }
    if (action.type === 'create_calendar_event') {
      return {
        ...payload,
        title: draft.title,
        day: draft.day,
        start: draft.start,
        end: draft.end,
        remindBeforeMinutes: draft.remindBeforeMinutes,
        tags: parseAssistantTags(draft.tagsText),
      };
    }
    if (action.type === 'set_work_clock') {
      return {
        ...payload,
        day: draft.day,
        time: draft.time,
      };
    }
    return payload;
  }

  // 只提交当前动作类型允许修改的字段；任务 ID、动作类型等由主进程锁定。
  function assistantActionPatch(action) {
    if (!assistantActionEditable(action) || !action.draft) return undefined;
    const draft = action.draft;
    const original = action.originalPayload || {};
    if (action.type === 'create_workbench_task') {
      return {
        title: draft.title,
        due: draft.due,
        dueTime: draft.dueTime,
        priority: draft.priority,
        tags: parseAssistantTags(draft.tagsText),
      };
    }
    if (action.type === 'update_workbench_task') {
      const patch = {
        status: draft.status || '',
        appendRemark: draft.appendRemark || '',
      };
      if ('due' in original || draft.due) patch.due = draft.due || '';
      if ('dueTime' in original || draft.dueTime) patch.dueTime = draft.dueTime || '';
      if ('priority' in original || draft.priority) patch.priority = draft.priority || '';
      return patch;
    }
    if (action.type === 'create_calendar_event') {
      return {
        title: draft.title,
        day: draft.day,
        start: draft.start,
        end: draft.end,
        remindBeforeMinutes: draft.remindBeforeMinutes,
        tags: parseAssistantTags(draft.tagsText),
      };
    }
    if (action.type === 'set_work_clock') {
      return {
        day: draft.day,
        time: draft.time,
      };
    }
    return undefined;
  }

  return {
    assistantActionEditable,
    assistantTagsText,
    parseAssistantTags,
    assistantActionDraft,
    assistantPreviewPayload,
    assistantActionPatch,
  };
});
