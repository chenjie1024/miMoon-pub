// 仅打包工作台需要的 Ant Design Vue 组件，避免把整套组件库打进渲染进程。
import { ConfigProvider, DatePicker, theme } from 'ant-design-vue';
import zhCN from 'ant-design-vue/es/locale/zh_CN';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';

dayjs.locale('zh-cn');

window.MiAntd = {
  ConfigProvider,
  DatePicker,
  locale: zhCN,
  theme,
  dayjs,
};
