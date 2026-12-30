# miMoon 第三方开源组件与字体说明

更新日期：2026-12-23

本文件用于说明 miMoon 使用的第三方开源组件、字体策略与再分发注意事项。

## 随应用分发的组件

| 组件 | 版本 | 许可证 | 用途 |
| --- | --- | --- | --- |
| Vue | 3.5.45 | MIT | 本地打包于 `vendor/vue.global.prod.js`，用于界面渲染 |
| Ant Design Vue | 4.2.6 | MIT | 按需打包于 `vendor/antd-vendor.js`，当前用于日期选择器，作为后续默认 UI 组件框架基础 |
| Day.js | 1.11.13 | MIT | Ant Design DatePicker 的日期模型与本地化 |
| Electron | 45.3.3 | MIT | 桌面运行时与主进程能力 |
| Heroicons | 参考使用 | MIT | 部分界面 SVG 图标 |
| OpenCC 词典数据 | opencc-js 1.0.5 / OpenCC | MIT | 内嵌于 `src/shared/han-script.js` 的繁简映射数据，只在本地做歌词显示转换 |
| js-yaml | 4.3.2 | MIT | 复制于 `vendor/js-yaml.min.js`，在主进程解析与生成 Clash / Mihomo YAML 配置 |
| [country-flag-icons](https://gitlab.com/catamphetamine/country-flag-icons) | 1.6.20 | MIT | 将 3×2 SVG 合并为 `vendor/country-flags.svg`，在本地显示出口 IP 所在国家或地区的旗帜 |
| 7-Zip SFX (`7zS.sfx`) | 9.20 | LGPL-2.1 | 单文件安装程序的自解压启动模块 |

7-Zip SFX 模块版权归 Igor Pavlov 所有，许可证文本见 `build/sfx/7zS-License.txt`；源码可从
<https://www.7-zip.org/sourcecode.html> 获取。该模块只包含在安装程序中，不进入应用运行包。

```text
7-Zip Extra
License for use and distribution

7-Zip Copyright (C) 1999-2010 Igor Pavlov.
7-Zip Extra files are under the GNU LGPL license.

GNU LGPL information
--------------------
This library is free software; you can redistribute it and/or modify it under the terms of the
GNU Lesser General Public License as published by the Free Software Foundation; either version
2.1 of the License, or (at your option) any later version.
This library is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
You can receive a copy of the GNU Lesser General Public License from http://www.gnu.org/.
```

Ant Design Vue 运行时所需的图标、CSS-in-JS 等依赖随 `antd-vendor.js` 一并打包，均为 MIT 兼容许可证。

Electron 的二进制发行包同时包含 Chromium 及其第三方组件的许可证文件。正式对外分发安装包时，应保留 Electron 自带的
`LICENSE` 与 `LICENSES.chromium.html` 等许可文件。

## 构建工具

`electron-builder`、`Vite` 及其依赖仅用于打包，不会进入应用运行包。扫描结果显示这些依赖全部为 MIT、ISC、Apache-2.0、
BSD-2-Clause、BSD-3-Clause、BlueOak-1.0.0、0BSD、MPL-2.0、Python-2.0、WTFPL 等许可证；除安装程序使用的
7-Zip SFX（LGPL-2.1）外，未发现 GPL、AGPL、LGPL、SSPL、BUSL 或 Commons Clause 许可证。其中 MPL-2.0 来自 Vite 的
`lightningcss` 构建链，不随应用分发。

## 字体

应用不包含任何字体文件，也没有 `@font-face` 声明。界面仅引用操作系统自带字体：

- Segoe UI / Microsoft YaHei（Windows 系统字体）
- PingFang SC / SF Mono（macOS 系统字体）
- system-ui / ui-monospace / Consolas / monospace（系统字体回退）

因此不涉及字体文件的再分发或商业授权问题，也不会给安装包增加字体体积。

## MIT License

以下 MIT 条款适用于本文件中标注为 MIT 的组件，版权分别归各组件作者所有：

```text
MIT License

Copyright (c) the respective contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 版权说明

- Vue：Copyright (c) 2018-present, Yuxi (Evan) You and Vue contributors.
- Ant Design Vue：Copyright (c) 2017-present, Ant Design Vue contributors.
- Day.js：Copyright (c) 2018-present, iamkun.
- js-yaml：Copyright (C) 2011-2015 by Vitaly Puzrin.
- country-flag-icons：Copyright (c) 2020 @catamphetamine <purecatamphetamine@gmail.com>
- Electron：Copyright (c) Electron contributors; Copyright (c) 2013-2020 GitHub Inc.
- Heroicons：Copyright (c) Tailwind Labs, Inc.
- miMoon 应用代码、界面与自有图标：Copyright 星晞。
