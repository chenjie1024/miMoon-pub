// 小球与设置预览共用的短动作。双手、键帽和球面共用位移，菜单和通知锚点保持原坐标。
(function () {
  const levels = {
    quiet: { label: '安静', hint: '轻轻抬眼和点头，适合专心工作。', lift: 1.4, tilt: 3, interval: 1.8, doubleBlink: 0 },
    standard: { label: '标准', hint: '轻跳回应，庆祝时侧转一圈，甩出彩带。', lift: 5, tilt: 8, interval: 1, doubleBlink: .14 },
    lively: { label: '活泼', hint: '跳得更高，彩带和撒花更热闹。', lift: 10, tilt: 16, interval: .72, doubleBlink: .26 },
  };

  // 限定取消范围，避免中断呼吸、眼睛几何过渡和手部敲击。
  function stop(body) {
    if (!body) return;
    for (const animation of body.getAnimations({ subtree: true })) {
      if (animation.id === 'ball-reaction') animation.cancel();
    }
  }

  // 顶部默认只有 3px 留白，跳跃空间不足时向屏幕内侧弹。
  function jumpHeight(settings) {
    const height = levels[settings.ballMotionLevel].lift * settings.size / 36;
    return settings.position === 'top' && (settings.ballMargin ?? 3) < height ? height : -height;
  }

  // 沿球面经度投影，眼睛到背面时被球体遮住。保留球体厚度，避免对整个 SVG 做平面翻转。
  function turnEyes(eyes, animate, duration, delay) {
    eyes.forEach((eye, index) => {
      const x = index ? 55 : -55;
      const longitude = Math.asin(x / 136);
      // 桌面球的父层还在跟随鼠标。起跳时归中，转完交还当下的视线位置。
      if (eye.closest('.ball')) {
        const center = 'translate(' + (150 + x) + 'px, 150px)';
        const total = delay + duration + 120;
        animate(eye.parentElement, [
          { offset: delay / total, transform: center },
          { offset: (delay + duration) / total, transform: center },
        ], total);
      }
      const frames = [];
      for (let i = 0; i <= 48; i++) {
        const t = i / 48;
        const angle = longitude + Math.PI * 2 * t * t * (3 - 2 * t);
        const depth = Math.cos(angle);
        const dx = 136 * (Math.sin(angle) - Math.sin(longitude));
        const width = Math.max(0, depth / Math.cos(longitude));
        frames.push({
          offset: t,
          opacity: Math.max(0, Math.min(1, depth * 8)),
          transform: 'translateX(' + dx / 44 * 100 + '%) scaleX(' + width + ')',
        });
      }
      animate(eye, frames, duration, delay);
    });
  }

  function svgNode(parent, tag, attrs) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    parent.appendChild(node);
    return node;
  }

  // 一条倾斜的椭圆轨道分成前后两弧，彩带从背面绕出，在球面前掠过后收尾。
  function celebrate(body, settings, animate) {
    const preview = body.ownerSVGElement;
    function layer(front) {
      const svg = svgNode(body, preview ? 'g' : 'svg', { 'aria-hidden': 'true', 'data-motion-fx': '' });
      svg.style.pointerEvents = 'none';
      if (preview) {
        const view = preview.viewBox.baseVal;
        svg.setAttribute('transform', 'translate(' + (view.x + view.width / 2) + ' ' + (view.y + view.height / 2) + ') scale(' + settings.size / 300 + ')');
      } else {
        svg.setAttribute('viewBox', '-150 -150 300 300');
        Object.assign(svg.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', overflow: 'visible', zIndex: front ? '4' : '0' });
      }
      if (!front) body.prepend(svg);
      return svg;
    }

    const back = layer(false);
    const front = layer(true);
    const colors = ['#ff6486', '#41daca', '#ffbe42', '#8272ff', '#50a1ff'];
    const lively = settings.ballMotionLevel === 'lively';
    for (let i = 0; i < (lively ? 3 : 2); i++) {
      const radius = 212 + i * 16;
      const tilt = [-14, 17, -3][i];
      for (const near of [false, true]) {
        const arc = svgNode(near ? front : back, 'path', {
          d: 'M ' + (near ? -radius : radius) + ' 0 a ' + radius + ' 57 0 0 0 ' + (near ? 2 : -2) * radius + ' 0',
          transform: 'rotate(' + tilt + ')',
          fill: 'none', stroke: colors[i], 'stroke-width': i === 0 ? 14 : 10,
          'stroke-linecap': 'round', pathLength: 100, 'stroke-dasharray': '68 220',
        });
        arc.style.strokeDashoffset = '68';
        animate(arc, [
          { strokeDashoffset: '68', opacity: 0 }, { opacity: 1, offset: .07 },
          { opacity: 1, offset: .88 }, { strokeDashoffset: '-100', opacity: 0 },
        ], 430, 130 + i * 64 + (near ? 255 : 0));
      }
    }
    // 纸片按初速度、重力和横向阻力预计算轨迹，结束后释放两层 SVG。
    const count = lively ? 22 : 13;
    for (let i = 0; i < count; i++) {
      const piece = svgNode(front, 'rect', {
        x: -5, y: -10, width: 10, height: 20, rx: i % 3 ? 2 : 5, fill: colors[i % colors.length],
      });
      piece.style.opacity = '0';
      const side = i % 2 ? -1 : 1;
      const vx = side * (140 + Math.random() * 185);
      const vy = 350 + Math.random() * 460;
      const frames = [];
      for (let step = 0; step <= 12; step++) {
        const t = step / 12;
        const x = side * 76 + vx * t * (1.5 - .5 * t);
        const y = -62 - vy * t + 720 * t * t;
        frames.push({
          transform: 'translate(' + x + 'px,' + y + 'px) rotate(' + (i * 47 + side * t * 590) + 'deg) scaleX(' + Math.cos(i + t * 9) + ')',
          opacity: Math.min(1, t * 12, (1 - t) * 4),
        });
      }
      animate(piece, frames, 810, 290 + i * 6);
    }
    const lifetime = animate(front, [{ opacity: 1 }, { opacity: 1 }], 1250);
    const removeLayers = () => {
      back.remove();
      front.remove();
    };
    // 隐藏窗口可能很久才派发 cancel 事件，直接在完成或取消的微任务中清理。
    lifetime.finished.then(removeLayers, removeLayers);
  }

  function play(body, action, settings, direction = 1) {
    if (!body) return;
    stop(body);
    if (!settings.ballExpressionEnabled) return;
    const level = settings.ballMotionLevel;
    const quiet = level === 'quiet';
    const lively = level === 'lively';
    const profile = levels[level];
    const jump = jumpHeight(settings);
    const tilt = profile.tilt * direction;
    const eyes = body.querySelectorAll('.ball-eye');
    function animate(element, frames, duration, delay = 0) {
      return element.animate(frames, { id: 'ball-reaction', duration, delay, easing: 'linear' });
    }

    // 每一段独立缓动，上升减速，落地加速。挤压时近似保持球面面积。
    function pose(offset, height = 0, angle = 0, squash = 1, easing = 'ease-in-out') {
      return {
        offset, easing,
        transform: 'translateY(' + height * jump + 'px) rotate(' + angle + 'deg) scale(' + 1 / squash + ',' + squash + ')',
      };
    }
    function glance(index, height, y, duration, delay = 0) {
      animate(eyes[index], [
        { transform: 'none', easing: 'ease-out' },
        { offset: .28, transform: 'translateY(' + y + '%) scaleY(' + height + ')' },
        { offset: .62, transform: 'translateY(' + y + '%) scaleY(' + height + ')', easing: 'ease-in-out' },
        { transform: 'none' },
      ], duration, delay);
    }
    function hop(height, duration, delay = 0) {
      animate(body, [
        pose(0), pose(.17, -.12, -tilt * .2, .93, 'ease-out'),
        pose(.47, height, tilt * .54, 1.035, 'ease-in'),
        pose(.75, -.08, -tilt * .2, .95), pose(1),
      ], duration, delay);
    }

    switch (action) {
      case 'celebrate':
      case 'proud':
      case 'spin': {
        if (quiet) {
          glance(0, .9, -10, 630);
          glance(1, .9, -10, 630);
          animate(body, [pose(0), pose(.4, 1, tilt), pose(1)], 650);
          break;
        }
        if (action === 'proud') {
          animate(body, [
            pose(0), pose(.12, -.13, -tilt, .89, 'ease-out'),
            pose(.32, 1, tilt, 1.035, 'ease-in'), pose(.54, -.09, tilt * .35, .91, 'ease-out'),
            pose(.69, .49, -tilt * .56, 1.02, 'ease-in'), pose(.83, -.04, tilt * .32, .97), pose(1),
          ], 850);
          glance(0, .76, -6, 560);
          glance(1, .95, -12, 610, 65);
          break;
        }
        animate(body, [
          pose(0), pose(.13, -.1, 0, .9, 'ease-out'), pose(.39, 1, 0, 1.04),
          pose(.55, .95, 0, 1, 'ease-in'), pose(.76, -.05, 0, .92),
          pose(.87, .18), pose(1),
        ], 1060);
        turnEyes(eyes, animate, 615, 175);
        if (action === 'celebrate') celebrate(body, settings, animate);
        break;
      }
      case 'turn':
        turnEyes(eyes, animate, 760, 120);
        break;
      case 'curious':
      case 'puzzle':
        glance(0, .74, 6, 600);
        glance(1, 1.05, -8, 620, 45);
        if (!quiet) animate(body, [
          pose(0), pose(.32, lively ? .38 : .1, tilt),
          pose(.68, 0, action === 'puzzle' ? -tilt : tilt * .68), pose(1),
        ], 720);
        break;
      case 'stomp':
        glance(0, .68, 10, 450);
        glance(1, .68, 10, 450);
        animate(body, [pose(0), pose(.3, .38, 0, 1.04, 'ease-in'), pose(.55, 0, 0, .84), pose(1)], 460);
        break;
      case 'land':
        animate(body, [pose(0), pose(.23, 0, tilt, .96), pose(.56, 0, -tilt * .45), pose(1)], 480);
        break;
      case 'notice':
        glance(0, 1.13, -8, 500);
        glance(1, 1.13, -8, 500);
        // 水滴拉伸阶段只抬眼，脱离后再弹起。
        if (!quiet) hop(lively ? .71 : .32, 450, 530);
        break;
      case 'wake':
        glance(0, .54, 0, 320);
        glance(1, .54, 0, 420);
        if (!quiet) hop(.68, 530, 250);
        break;
      case 'peek':
        glance(0, 2.15, -8, 780);
        glance(1, 1.85, -6, 570, 220);
        break;
      case 'wink':
        glance(0, .2, 0, 175);
        glance(1, .2, 0, 175, 65);
        break;
      case 'tap':
        glance(0, .83, 0, 300);
        glance(1, .83, 0, 300, lively ? 55 : 0);
        if (!quiet) hop(.42, 420);
        break;
      case 'happy':
      case 'stretch':
        hop(.78, 640);
        break;
    }
  }

  window.MiBallMotion = { levels, jumpHeight, play, stop };
})();
