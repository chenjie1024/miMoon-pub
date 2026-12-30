// 预加载 API 组合入口：领域工厂只声明自己的白名单方法，这里统一暴露给 window.mimoon。

const { createAppApi } = require('./app.cjs');
const { createBallApi } = require('./ball.cjs');
const { createIslandApi } = require('./island.cjs');
const { createFocusApi } = require('./focus.cjs');
const { createQuickAddApi } = require('./quick-add.cjs');
const { createWorkbenchApi } = require('./workbench.cjs');
const { createNoteApi } = require('./note.cjs');
const { createCalendarApi } = require('./calendar.cjs');
const { createWidgetsApi } = require('./widgets.cjs');
const { createQuickAppsApi } = require('./quick-apps.cjs');
const { createSearchApi } = require('./search.cjs');
const { createConvertApi } = require('./convert.cjs');
const { createMediaApi } = require('./media.cjs');
const { createNotificationsApi } = require('./notifications.cjs');
const { createCaptureApi } = require('./capture.cjs');
const { createUpdateApi } = require('./update.cjs');
const { createInstallApi } = require('./install.cjs');
const { createTranslateAiApi } = require('./translate-ai.cjs');
const { createNetworkApi } = require('./network.cjs');

const FACTORIES = [
  createAppApi,
  createBallApi,
  createIslandApi,
  createFocusApi,
  createQuickAddApi,
  createWorkbenchApi,
  createNoteApi,
  createCalendarApi,
  createWidgetsApi,
  createQuickAppsApi,
  createSearchApi,
  createConvertApi,
  createMediaApi,
  createNotificationsApi,
  createCaptureApi,
  createUpdateApi,
  createInstallApi,
  createTranslateAiApi,
  createNetworkApi,
];

function createPreloadApi({ ipcRenderer, webUtils, kind }) {
  const api = { kind };
  for (const factory of FACTORIES) {
    const domain = factory({ ipcRenderer, webUtils });
    for (const [name, method] of Object.entries(domain)) {
      if (Object.prototype.hasOwnProperty.call(api, name)) {
        throw new Error(`duplicate preload api method: ${name}`);
      }
      api[name] = method;
    }
  }
  return api;
}

module.exports = { createPreloadApi };
