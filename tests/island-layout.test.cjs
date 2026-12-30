// 灵动岛布局测试：宽度估算、左右翻转、贴边与多屏坐标。
const test = require('node:test');
const assert = require('node:assert/strict');

const layout = require('../electron/main/services/window-layout.cjs');

const WORK_AREA = { x: 0, y: 0, width: 1920, height: 1040 };

function baseSettings(extra = {}) {
  return {
    size: 36,
    islandShowTime: true,
    islandShowSeconds: true,
    islandShowDate: false,
    islandShowWeather: true,
    ...extra,
  };
}

function ballAt(centerX, centerY) {
  return { x: centerX - 150, y: centerY - 150, width: 300, height: 300 };
}

test('内容宽度随显示项增加，全关时返回 0', () => {
  const timeOnly = layout.islandContentWidth(
    baseSettings({ islandShowWeather: false, islandShowSeconds: false })
  );
  assert.ok(timeOnly > 0);
  const all = layout.islandContentWidth(
    baseSettings({ islandShowDate: true, islandShowWeather: true })
  );
  assert.ok(all > timeOnly);
  assert.equal(
    layout.islandContentWidth(
      baseSettings({ islandShowTime: false, islandShowDate: false, islandShowWeather: false })
    ),
    0
  );
  assert.equal(
    layout.islandWindowWidth(
      baseSettings({ islandShowTime: false, islandShowDate: false, islandShowWeather: false })
    ),
    0
  );
});

test('窗口宽度夹在上下限内，球越大胶囊越高', () => {
  const narrow = layout.islandWindowWidth(
    baseSettings({ islandShowWeather: false, islandShowSeconds: false })
  );
  assert.ok(narrow >= 120);
  const wide = layout.islandWindowWidth(
    baseSettings({ islandShowDate: true, islandShowWeather: true })
  );
  assert.ok(wide <= 320);
  assert.ok(wide > narrow);
  assert.equal(layout.islandPillHeight(baseSettings({ size: 12 })), 30);
  assert.equal(layout.islandPillHeight(baseSettings({ size: 140 })), 40);
});

test('接管态打开后方控制胶囊时，窗口只向下多留 24px，歌词胶囊仍对齐球心', () => {
  const base = layout.islandBounds(ballAt(960, 520), baseSettings(), WORK_AREA);
  const withControls = layout.islandBounds(ballAt(960, 520), baseSettings(), WORK_AREA, [], null, 0, true);
  assert.equal(withControls.bounds.height, base.bounds.height + 24);
  assert.equal(withControls.bounds.y, base.bounds.y - 12);
  const basePillTop = base.bounds.y + (base.bounds.height - base.pillHeight) / 2;
  const controlPillTop = withControls.bounds.y + (withControls.bounds.height - withControls.pillHeight) / 2;
  assert.equal(controlPillTop, basePillTop);
});

test('有实测宽度时优先按实测展开，不再被旧的 380 估算上限截断', () => {
  const placement = layout.islandBounds(ballAt(960, 520), baseSettings(), WORK_AREA, [], null, 700);
  assert.ok(placement);
  assert.ok(placement.bounds.width >= 700);
  assert.ok(placement.bounds.width <= WORK_AREA.width - 8);
});

test('胶囊形小球按可视宽度计算间距，避免压住球体', () => {
  assert.equal(layout.islandHalfWidth(baseSettings()), 18);
  const pill = baseSettings({
    ballShape: 'pill',
    pillWidth: 400,
    pillHeight: 180,
    pillRadius: 100,
  });
  // 400 / 300 × 36 / 2 = 24，比 size/2 = 18 更宽。
  assert.equal(layout.islandHalfWidth(pill), 24);
  const placement = layout.islandBounds(ballAt(960, 520), pill, WORK_AREA);
  assert.equal(placement.bounds.x, 960 + 24 + 8 - 24);
});

test('大球开启小手内让后，轻拖仍能识别为贴边吸附', () => {
  const settings = baseSettings({
    size: 140,
    ballMargin: 3,
    handsEnabled: true,
    position: 'free',
  });
  const bounds = layout.boundsForPosition({ ...settings, position: 'left' }, WORK_AREA);
  // 内让 36px 后小球盒子距左边 39px；阈值必须跟着放大到 55px。
  assert.equal(layout.snapPosition(bounds, settings, WORK_AREA), 'left');
});

test('开启小手后小球贴边内让，灵动岛按小手外缘补距', () => {
  const round = baseSettings({ position: 'left', ballMargin: 3, handsEnabled: true });
  const roundOff = layout.boundsForPosition(
    { ...round, handsEnabled: false },
    WORK_AREA
  );
  const roundOn = layout.boundsForPosition(round, WORK_AREA);
  assert.equal(roundOn.x - roundOff.x, 10);

  const pill = baseSettings({
    position: 'left',
    ballMargin: 3,
    handsEnabled: true,
    ballShape: 'pill',
    pillWidth: 280,
    pillHeight: 180,
    pillRadius: 100,
  });
  const pillOff = layout.boundsForPosition(
    { ...pill, handsEnabled: false },
    WORK_AREA
  );
  const pillOn = layout.boundsForPosition(pill, WORK_AREA);
  // 胶囊小手 10.8px + 1px，窗口取整后内让 12px。
  assert.equal(pillOn.x - pillOff.x, 12);

  // 8px 原间距 + 0.8px 小手补距 + 4px 呼吸位。
  assert.ok(Math.abs(layout.islandGap(baseSettings({ handsEnabled: true })) - 12.8) < 1e-9);
  assert.ok(Math.abs(layout.islandGap(pill) - 14.6) < 1e-9);
});

test('地区名开关控制胶囊宽度，默认不预留地区名', () => {
  const off = baseSettings({ islandShowRegion: false });
  const on = baseSettings({ islandShowRegion: true });
  assert.ok(layout.islandContentWidth(on) > layout.islandContentWidth(off));
  assert.ok(layout.islandWindowWidth(on) <= 380);
  // 不传该字段时按关闭处理，与主进程默认值一致。
  assert.equal(
    layout.islandContentWidth(baseSettings()),
    layout.islandContentWidth(off)
  );
});

test('7 天面板优先在胶囊下方，贴底时翻到上方', () => {
  const below = layout.forecastPlacement(ballAt(960, 520), baseSettings(), WORK_AREA);
  assert.equal(below.placement, 'below');
  assert.equal(below.bounds.width, 540 + 40);
  assert.equal(below.bounds.height, 320 + 40);
  assert.ok(below.card.x >= 0);
  assert.ok(below.card.x + below.card.width <= WORK_AREA.width);

  const above = layout.forecastPlacement(ballAt(960, 1000), baseSettings(), WORK_AREA);
  assert.equal(above.placement, 'above');
  assert.ok(above.card.y >= 0);
  assert.ok(above.card.y + above.card.height <= WORK_AREA.height);

  const top = layout.forecastPlacement(ballAt(960, 21), baseSettings(), WORK_AREA);
  assert.equal(top.placement, 'below');

  const right = layout.forecastPlacement(ballAt(1767, 520), baseSettings(), WORK_AREA);
  assert.equal(right.side, 'left');
  assert.ok(right.card.x >= 0);
  assert.ok(right.card.x + right.card.width <= WORK_AREA.width);
});

test('上岛小工具简略窗口锚定胶囊下方，贴底翻到上方', () => {
  const widgets = [{ id: 'w-salary', type: 'salary-timer' }];
  const below = layout.widgetPlacement(
    ballAt(960, 520),
    baseSettings(),
    WORK_AREA,
    widgets
  );
  assert.equal(below.placement, 'below');
  assert.equal(below.card.width, 320);
  assert.equal(below.card.height, 240);
  assert.equal(below.bounds.width, 320 + 40);
  assert.equal(below.bounds.height, 240 + 40);
  assert.ok(below.card.x >= 0);
  assert.ok(below.card.x + below.card.width <= WORK_AREA.width);

  const above = layout.widgetPlacement(
    ballAt(960, 1000),
    baseSettings(),
    WORK_AREA,
    widgets
  );
  assert.equal(above.placement, 'above');
  assert.ok(above.card.y >= 0);
  assert.ok(above.card.y + above.card.height <= WORK_AREA.height);
});

test('屏幕中部优先放在小球右侧，窗口与球心垂直对齐', () => {
  const placement = layout.islandBounds(ballAt(960, 520), baseSettings(), WORK_AREA);
  assert.equal(placement.side, 'right');
  assert.equal(placement.gap, 8);
  // 窗口左边 = 球心 + 半径 + 间距 - 阴影留白。
  assert.equal(placement.bounds.x, 960 + 18 + 8 - 24);
  assert.equal(placement.bounds.width, layout.islandWindowWidth(baseSettings()));
  assert.equal(placement.bounds.height, 88);
  // 胶囊中心与球心重合，窗口可能超出屏幕上下边缘。
  assert.equal(placement.bounds.y + 88 / 2, 520);
});

test('小球贴右边时自动翻到左侧', () => {
  const placement = layout.islandBounds(ballAt(1767, 520), baseSettings(), WORK_AREA);
  assert.equal(placement.side, 'left');
  assert.ok(placement.bounds.x + placement.bounds.width <= 1920);
  assert.ok(placement.bounds.x >= 0);
});

test('小球贴顶时胶囊仍保持可见，窗口允许部分移出屏幕', () => {
  const placement = layout.islandBounds(ballAt(960, 21), baseSettings(), WORK_AREA);
  assert.equal(placement.side, 'right');
  assert.ok(placement.bounds.y < 0);
  const pillTop = placement.bounds.y + (88 - placement.pillHeight) / 2;
  assert.ok(pillTop >= 4);
});

test('多显示器使用工作区坐标而不是绝对屏幕坐标', () => {
  const workArea = { x: 1920, y: -200, width: 1600, height: 900 };
  const placement = layout.islandBounds(ballAt(2920, 250), baseSettings(), workArea);
  assert.equal(placement.side, 'right');
  assert.ok(placement.bounds.x >= workArea.x);
  assert.ok(placement.bounds.x + placement.bounds.width <= workArea.x + workArea.width);
});

test('全部内容关闭时不生成窗口边界', () => {
  const placement = layout.islandBounds(
    ballAt(960, 520),
    baseSettings({ islandShowTime: false, islandShowDate: false, islandShowWeather: false }),
    WORK_AREA
  );
  assert.equal(placement, null);
});

test('上岛小工具增加胶囊宽度，并且可单独撑起灵动岛', () => {
  const widget = { id: 'widget-1', type: 'salary-timer', onIsland: true };
  const withoutWidget = baseSettings();
  const withWidget = baseSettings();
  assert.ok(
    layout.islandContentWidth(withWidget, [widget]) >
      layout.islandContentWidth(withoutWidget, [])
  );

  const widgetOnlySettings = baseSettings({
    islandShowTime: false,
    islandShowDate: false,
    islandShowWeather: false,
  });
  assert.equal(layout.islandContentWidth(widgetOnlySettings, []), 0);
  assert.ok(layout.islandContentWidth(widgetOnlySettings, [widget]) > 0);
  const placement = layout.islandBounds(
    ballAt(960, 520),
    widgetOnlySettings,
    WORK_AREA,
    [widget]
  );
  assert.ok(placement);
  assert.equal(placement.bounds.width, layout.islandWindowWidth(widgetOnlySettings, [widget]));

  // 关掉 onIsland 的组件不应参与宽度。
  assert.equal(
    layout.islandContentWidth(widgetOnlySettings, [{ ...widget, onIsland: false }]),
    0
  );

  // 插件清单声明的 chipWidth 参与首帧估算。
  const narrowChip = { id: 'plugin-1', type: 'hello-widget', onIsland: true, chipWidth: 60 };
  const wideChip = { id: 'plugin-2', type: 'hello-widget', onIsland: true, chipWidth: 140 };
  assert.ok(
    layout.islandContentWidth(widgetOnlySettings, [wideChip]) >
      layout.islandContentWidth(widgetOnlySettings, [narrowChip])
  );
});

test('说话时窗口按台词估算宽度：只显示这句话，长句更宽但不超上限', () => {
  const settings = baseSettings();
  const shortSpeech = { text: '在呢。' };
  const longSpeech = { text: '有 12 件事过期了，记得看一下。' };

  const shortWidth = layout.islandWindowWidth(settings, [], shortSpeech);
  const longWidth = layout.islandWindowWidth(settings, [], longSpeech);
  assert.ok(shortWidth >= 120);
  assert.ok(longWidth > shortWidth);
  assert.ok(longWidth <= 380);

  // 说话期间窗口取“普通内容 / 台词”里更宽的一档，避免切换时裁字。
  const widget = { id: 'w', type: 'salary-timer', onIsland: true };
  assert.ok(
    layout.islandContentWidth(settings, [widget], shortSpeech) >= layout.speechWidth(shortSpeech)
  );
  assert.ok(
    layout.islandContentWidth(settings, [widget], shortSpeech) >=
      layout.islandContentWidth(settings, [widget])
  );
  const bare = baseSettings({
    islandShowTime: false,
    islandShowDate: false,
    islandShowWeather: false,
  });
  assert.equal(layout.islandContentWidth(bare, [], longSpeech), layout.speechWidth(longSpeech));
  assert.equal(layout.islandContentWidth(settings, [], { text: '' }), layout.islandContentWidth(settings));
  assert.ok(layout.speechWidth({ text: '一'.repeat(80) }) <= 300);
});

test('日程芯片比普通小工具更宽；一句话输入条锚定在胶囊旁', () => {
  const settings = baseSettings();
  const salary = { id: 'w', type: 'salary-timer', onIsland: true };
  const schedule = { id: 'schedule', type: 'schedule', onIsland: true };
  assert.ok(
    layout.islandContentWidth(settings, [schedule]) >
      layout.islandContentWidth(settings, [salary])
  );

  const placement = layout.quickAddPlacement(ballAt(960, 520), settings, WORK_AREA);
  assert.ok(placement);
  assert.equal(placement.card.width, 360);
  assert.equal(placement.placement, 'below');
  assert.ok(placement.card.x >= WORK_AREA.x);
  assert.ok(placement.card.y + placement.card.height <= WORK_AREA.y + WORK_AREA.height);
});

test('上岛小工具右键菜单贴着胶囊，下方放不下翻到上方，左右夹到工作区', () => {
  const island = { x: 900, y: 300, width: 220, height: 88 };
  const below = layout.islandMenuPlacement(island, WORK_AREA, {
    left: 100,
    width: 40,
    height: 20,
  });
  assert.equal(below.placement, 'below');
  assert.equal(below.bounds.width, 188);
  assert.equal(below.bounds.height, 112);
  assert.equal(below.bounds.x, 926);
  // 菜单窗口含 8px 透明边；卡片顶边距胶囊底边 8px，而不是距整窗底边 8px。
  assert.equal(below.bounds.y, 364);
  assert.equal(below.bounds.y + 8, 300 + 88 - 24 + 8);

  // 胶囊贴底：菜单翻到上方，卡片底边同样只离胶囊顶边 8px。
  const above = layout.islandMenuPlacement(
    { x: 900, y: 1000, width: 220, height: 88 },
    WORK_AREA,
    { left: 100, width: 40 }
  );
  assert.equal(above.placement, 'above');
  assert.equal(above.bounds.y + 8 + 96, 1000 + 24 - 8);

  // 贴右 / 贴左：菜单不越出工作区。
  const right = layout.islandMenuPlacement(
    { x: 1800, y: 300, width: 100, height: 88 },
    WORK_AREA,
    { left: 60, width: 40 }
  );
  assert.equal(right.bounds.x, WORK_AREA.x + WORK_AREA.width - 188 - 4);

  const left = layout.islandMenuPlacement(
    { x: 0, y: 300, width: 100, height: 88 },
    WORK_AREA,
    { left: 0, width: 10 }
  );
  assert.equal(left.bounds.x, WORK_AREA.x + 4);
});

test('渲染层实测宽度优先，胶囊不再被 380 卡住', () => {
  const settings = baseSettings({ islandShowDate: true });
  // 估算路径仍夹在上限内（老行为，供首帧摆位用）。
  const estimated = layout.islandWindowWidth(settings);
  assert.ok(estimated <= 380);

  // 实测 520px：窗口 = 内容 + 两侧留白 + 4px 余量，允许超过原来的 380。
  const measured = layout.islandWindowWidth(settings, [], null, { measured: 520 });
  assert.equal(measured, 520 + 24 * 2 + 4);
  assert.ok(measured > 380);

  // 摆位同样按实测宽度，胶囊位置要留够。
  const placement = layout.islandBounds(ballAt(960, 520), settings, WORK_AREA, [], null, 520);
  assert.equal(placement.bounds.width, measured);
  assert.ok(placement.bounds.x >= 0);
  assert.ok(placement.bounds.x + placement.bounds.width <= WORK_AREA.width);
});

test('实测宽度再长也不会顶出屏幕', () => {
  const placement = layout.islandBounds(ballAt(960, 520), baseSettings(), WORK_AREA, [], null, 4000);
  assert.ok(placement.bounds.width <= WORK_AREA.width - 4 * 2);
  assert.ok(placement.bounds.x >= 0);
  assert.ok(placement.bounds.x + placement.bounds.width <= WORK_AREA.width);

  // 左侧展开时右边缘对齐球边，同样不越界。
  const left = layout.islandBounds(ballAt(1780, 520), baseSettings(), WORK_AREA, [], null, 4000);
  assert.ok(left.bounds.x >= 0);
  assert.ok(left.bounds.x + left.bounds.width <= WORK_AREA.width);
});

test('说话时窗口宽度不小于台词估算，说完不会突然变窄', () => {
  const speech = { text: '今天还有三个任务没做完，先挑最紧急的那个开始吧' };
  const measured = 140;
  const width = layout.islandContentWidth(baseSettings(), [], speech, measured);
  assert.ok(width >= layout.speechWidth(speech));
  assert.ok(width >= measured);
});

test('小工具对齐可见胶囊左边，反向展开时排除窗口余量，其他浮层沿用原对齐', () => {
  for (const cx of [520, 1690]) {
    const args = [ballAt(cx, 520), baseSettings(), WORK_AREA, [], null, 438];
    const island = layout.islandBounds(...args);
    const widget = layout.widgetPlacement(...args);
    const expected = island.bounds.x + 24 + (island.side === 'left' ? 4 : 0);
    assert.equal(widget.card.x, expected);
    assert.equal(widget.bounds.x + 20, expected);
    if (island.side === 'left') {
      for (const place of [
        layout.forecastPlacement,
        layout.calendarBriefPlacement,
        layout.quickAddPlacement,
        layout.nowPlayingPlacement,
      ]) {
        const { card } = place(...args);
        assert.equal(card.x + card.width, island.bounds.x + island.bounds.width - 24);
      }
    }
  }
});

test('副屏右下角的窄胶囊只向内让出必要距离', () => {
  const area = { ...WORK_AREA, x: -1920 };
  const widget = layout.widgetPlacement(ballAt(-60, 1000), baseSettings(), area, [], null, 120);
  assert.equal(widget.placement, 'above');
  assert.equal(widget.card.x, -326);
});

test('设置窗口在小球所在屏幕的工作区居中', () => {
  const area = { x: -1920, y: -50, width: 1920, height: 1040 };
  const panel = layout.panelBounds(area);
  assert.equal(panel.x, area.x + Math.round((area.width - panel.width) / 2));
  assert.equal(panel.y, area.y + Math.round((area.height - panel.height) / 2));
});

test('小屏幕上的设置窗口缩至工作区内，保留四周边距', () => {
  const area = { x: -800, y: 100, width: 800, height: 560 };
  const panel = layout.panelBounds(area);
  assert.deepEqual(panel, { x: -792, y: 108, width: 784, height: 544 });
});

test('小球菜单优先避开岛，四角与负坐标副屏也能完整容纳六个入口', () => {
  const area = { ...WORK_AREA, x: -1920, y: -150 };
  for (const size of [12, 36, 72, 140]) {
    for (const handsEnabled of [true, false]) {
      const settings = baseSettings({ size, handsEnabled, position: 'free', ballMargin: 3 });
      for (const x of [-1920, -960, 0]) {
        for (const y of [-150, 350, 890]) {
          const ball = layout.boundsForPosition({ ...settings, x: x - 150, y: y - 150 }, area);
          const island = layout.islandBounds(ball, settings, area, [], null, 460);
          const menu = layout.ballMenuPlacement(ball, settings, area, island.bounds);
          const left = ball.x + menu.left;
          const top = ball.y + menu.top;
          const right = left + menu.width;
          const bottom = top + menu.height;
          assert.ok(left >= area.x && right <= area.x + area.width);
          assert.ok(top >= area.y && bottom <= area.y + area.height);
          assert.ok(menu.left >= 0 && menu.left + menu.width <= ball.width);
          assert.ok(menu.top >= 0 && menu.top + menu.height <= ball.height);
          const pill = island.bounds;
          assert.ok(
            right <= pill.x + 24 || left >= pill.x + pill.width - 24 ||
            bottom <= pill.y + 24 || top >= pill.y + pill.height - 24
          );
          assert.ok(menu.width >= 98 && menu.height >= 68);
          if (x === -960) assert.equal(menu.left + menu.width / 2, 150);
        }
      }
    }
  }
});

test('贴顶菜单位于球心正下方，左右贴边菜单朝内垂直居中，给岛留出间隔', () => {
  const area = { ...WORK_AREA, x: -1920, y: -150 };
  for (const size of [12, 36, 72, 140]) {
    for (const handsEnabled of [true, false]) {
      for (const position of ['top', 'left', 'right']) {
        const settings = baseSettings({ size, handsEnabled, position, ballMargin: 3 });
        const ball = layout.boundsForPosition(settings, area);
        const island = layout.islandBounds(ball, settings, area, [], null, 460, true);
        const menu = layout.ballMenuPlacement(ball, settings, area, island.bounds);
        if (position === 'top') {
          assert.equal(menu.side, 'below');
          assert.equal(menu.left + menu.width / 2, 150);
          assert.ok(ball.y + menu.top >= island.bounds.y + island.bounds.height);
          continue;
        }
        const shifted = layout.islandAreaWithMenu(ball, settings, area);
        const pill = layout.islandBounds(ball, settings, shifted, [], null, 460).bounds;
        assert.equal(menu.top + menu.height / 2, 150);
        assert.ok(menu.left >= 0 && menu.left + menu.width <= ball.width);
        if (position === 'left') {
          assert.equal(menu.side, 'right');
          assert.ok(pill.x + 24 >= ball.x + menu.left + menu.width + 10);
        } else {
          assert.equal(menu.side, 'left');
          assert.ok(pill.x + pill.width - 24 <= ball.x + menu.left - 10);
        }
      }
    }
  }
});

test('菜单随自定义入口数量收缩，六项以内都完整落在球窗口与工作区内', () => {
  const options = ['openQuickCreate', 'openSearch', 'openWorkbench', 'openWidgets', 'openConvert', 'openSettings'];
  for (const position of ['left', 'right', 'free', 'top']) {
    for (let count = 1; count <= 6; count += 1) {
      const settings = baseSettings({ position, ballMenuItems: options.slice(0, count) });
      const ball = ballAt(960, 520);
      const island = layout.islandBounds(ball, settings, WORK_AREA, [], null, 460);
      const menu = layout.ballMenuPlacement(ball, settings, WORK_AREA, island.bounds);
      const columns = position === 'left' || position === 'right' ? (count === 1 ? 1 : 2) : count <= 3 ? count : count === 4 ? 2 : 3;
      assert.equal(menu.columns, columns, `${position} / ${count} 项应有 ${columns} 列`);
      assert.ok(menu.width > 0 && menu.height > 0);
      const left = ball.x + menu.left;
      const top = ball.y + menu.top;
      assert.ok(left >= WORK_AREA.x && left + menu.width <= WORK_AREA.x + WORK_AREA.width);
      assert.ok(top >= WORK_AREA.y && top + menu.height <= WORK_AREA.y + WORK_AREA.height);
      assert.ok(menu.left >= 0 && menu.left + menu.width <= ball.width);
      assert.ok(menu.top >= 0 && menu.top + menu.height <= ball.height);
    }
  }
  // 少量入口不再撑成六项时的固定大网格：一项、三项的上下菜单高度与六项不同。
  const below = (count) =>
    layout.ballMenuPlacement(
      ballAt(960, 520),
      baseSettings({ position: 'top', ballMenuItems: options.slice(0, count) }),
      WORK_AREA,
      null
    );
  assert.equal(below(1).height, 63);
  assert.equal(below(3).height, 63);
  assert.equal(below(3).width, 232);
  assert.equal(below(4).height, 116);
  assert.equal(below(6).height, 116);
});
