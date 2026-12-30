// 录屏、滚动截取和步骤截图复用一条按需开启的媒体流。
window.MiCaptureStream = function (mode, display, selection) {
  const api = window.mimoon;
  const sources = [];
  const video = document.createElement('video');
  const canvas = document.createElement('canvas');
  let audioContext;
  let area;
  let prepared = false;
  let stopped = false;
  let animation = 0;
  let frameTimer = 0;
  const clickMarks = [];
  const keyMarks = [];
  let laserOverlay = null;
  let clickEffect = '';
  let showKeycaps = false;
  // 录屏工具箱的标注：坐标是显示器物理像素，画进录制 canvas 才会进入成片。
  let inkStrokes = [];
  let inkDraft = null;
  let windowSource = false;
  let outputInfo = { width: 0, height: 0, fps: 30, bitrate: 0 };
  function add(stream) {
    if (stopped) {
      stream.getTracks().forEach((track) => track.stop());
      throw Error('采集已取消');
    }
    sources.push(stream);
    return stream;
  }
  function roundRectPath(ctx, x, y, width, height, radius) {
    const r = Math.min(radius, width / 2, height / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + width, y, x + width, y + height, r);
    ctx.arcTo(x + width, y + height, x, y + height, r);
    ctx.arcTo(x, y + height, x, y, r);
    ctx.arcTo(x, y, x + width, y, r);
    ctx.closePath();
  }
  function overlayScale() {
    return Math.max(0.7, Math.min(2.6, Math.min(canvas.width, canvas.height) / 480));
  }
  // 鼠标点击的位置用短促的高亮强调；ripple 是向外扩散的水面涟漪。
  function drawClickMark(ctx, mark, now, scale) {
    const age = now - mark.at;
    const life = mark.kind === 'circle' ? 680 : 900;
    if (age < 0 || age > life) return;
    const progress = Math.min(1, age / life);
    const fade = progress > 0.6 ? Math.max(0, 1 - (progress - 0.6) / 0.4) : 1;
    ctx.save();
    ctx.globalAlpha = fade;
    if (mark.kind === 'circle') {
      const radius = (26 + 6 * Math.min(1, age / 120)) * scale;
      const glow = ctx.createRadialGradient(mark.x, mark.y, 0, mark.x, mark.y, radius);
      glow.addColorStop(0, 'rgba(88, 164, 255, 0.44)');
      glow.addColorStop(0.68, 'rgba(88, 164, 255, 0.22)');
      glow.addColorStop(1, 'rgba(88, 164, 255, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(mark.x, mark.y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(mark.x, mark.y, radius * 0.82, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(54, 137, 244, 0.9)';
      ctx.lineWidth = Math.max(1.5, 3.2 * scale);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
      ctx.lineWidth = Math.max(1, 1.8 * scale);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
      ctx.beginPath();
      ctx.arc(mark.x, mark.y, Math.max(2, 4.5 * scale), 0, Math.PI * 2);
      ctx.fill();
    } else {
      for (let ring = 0; ring < 3; ring += 1) {
        const p = progress - ring * 0.16;
        if (p <= 0) continue;
        const spread = Math.min(1, p / (1 - ring * 0.16));
        const radius = (10 + spread * 58) * scale;
        const alpha = Math.max(0, 1 - spread) * (ring === 0 ? 0.9 : 0.55);
        ctx.strokeStyle = `rgba(83, 164, 255, ${alpha})`;
        ctx.lineWidth = Math.max(1, (4.2 - ring * 0.9) * scale * (1 - spread * 0.4));
        ctx.beginPath();
        ctx.arc(mark.x, mark.y, radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = `rgba(255, 255, 255, ${alpha * 0.85})`;
        ctx.lineWidth = Math.max(0.8, (1.6 - ring * 0.3) * scale);
        ctx.beginPath();
        ctx.arc(mark.x, mark.y, radius + 1.5 * scale, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = `rgba(255, 255, 255, ${Math.max(0, 0.95 - progress * 1.3)})`;
      ctx.beginPath();
      ctx.arc(mark.x, mark.y, Math.max(1.5, 4 * scale * (1 - progress * 0.6)), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  // 键帽仿小球按键提示的 UI：白灰渐变、圆角、深灰字。
  function drawKeycap(ctx, label, x, bottom, scale, alpha, width) {
    ctx.save();
    const height = 36 * scale;
    const y = bottom - height;
    ctx.globalAlpha *= alpha;
    const shell = ctx.createLinearGradient(0, y - 2 * scale, 0, y + height + scale);
    shell.addColorStop(0, 'rgba(214, 211, 209, 0.8)');
    shell.addColorStop(1, 'rgba(214, 211, 209, 0)');
    roundRectPath(ctx, x, y - 2 * scale, width, height + 3 * scale, 8 * scale);
    ctx.fillStyle = shell;
    ctx.fill();
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.3)';
    ctx.shadowBlur = 3 * scale;
    ctx.shadowOffsetY = 1.5 * scale;
    const body = ctx.createLinearGradient(0, y, 0, y + height);
    body.addColorStop(0, '#ffffff');
    body.addColorStop(1, 'rgba(231, 229, 228, 0.45)');
    roundRectPath(ctx, x + scale, y, width - 2 * scale, height - scale, 6 * scale);
    ctx.fillStyle = body;
    ctx.fill();
    ctx.restore();
    const face = ctx.createLinearGradient(0, y + 3 * scale, 0, y + height - 4 * scale);
    face.addColorStop(0, 'rgba(231, 229, 228, 0.45)');
    face.addColorStop(1, 'rgba(255, 255, 255, 0.85)');
    roundRectPath(ctx, x + 3 * scale, y + 3 * scale, width - 6 * scale, height - 7 * scale, 4 * scale);
    ctx.fillStyle = face;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)';
    ctx.lineWidth = Math.max(0.7, scale);
    ctx.stroke();
    ctx.fillStyle = '#57534e';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + width / 2, y + height / 2, width - 12 * scale);
    ctx.restore();
  }
  function drawVideoMarks(ctx, now) {
    const scale = overlayScale();
    while (clickMarks.length && now - clickMarks[0].at > 900) clickMarks.shift();
    while (keyMarks.length && now - keyMarks[0].at > 1400) keyMarks.shift();
    for (const mark of clickMarks) drawClickMark(ctx, mark, now, scale);
    if (!keyMarks.length) return;
    const keyScale = Math.min(scale, canvas.width / 70, canvas.height / 60);
    const margin = 12 * keyScale;
    const gap = 6 * keyScale;
    const available = canvas.width - 2 * margin;
    const bottom = canvas.height - margin;
    const visibleMarks = [];
    let remaining = available;
    ctx.save();
    ctx.font = `600 ${Math.max(1, Math.round(18 * keyScale))}px "Segoe UI", "Microsoft YaHei", sans-serif`;
    // 优先为最新的完整组合键留出位置，旧键帽按剩余宽度显示。
    for (const mark of keyMarks.slice(-3).reverse()) {
      const textWidth = ctx.measureText(mark.label).width;
      const width = Math.min(available, Math.max(34 * keyScale, textWidth + 22 * keyScale));
      if (width > remaining) break;
      visibleMarks.unshift({ mark, width });
      remaining -= width + gap;
    }
    let x = margin;
    for (const { mark, width } of visibleMarks) {
      const age = now - mark.at;
      const alpha = age > 1150 ? Math.max(0, 1 - (age - 1150) / 250) : Math.min(1, age / 90);
      drawKeycap(ctx, mark.label, x, bottom, keyScale, alpha, width);
      x += width + gap;
    }
    ctx.restore();
  }
  // 把屏幕上的激光笔换算到裁剪、缩放后的录制帧中。
  function drawLaser(ctx, now) {
    if (!laserOverlay?.trail.length) return;
    const sx = canvas.width / area.width;
    const sy = canvas.height / area.height;
    const pixelRatio = display.width / (display.bounds?.width || display.width);
    const scale = laserOverlay.size * pixelRatio * sx;
    window.MiCaptureStream.drawLaserTrail(ctx, laserOverlay.trail, now, {
      offsetX: area.x, offsetY: area.y, sx, sy, scale, color: laserOverlay.color,
    });
  }
  function drawInk(ctx) {
    if (!area || (!inkStrokes.length && !inkDraft)) return;
    const sx = canvas.width / area.width;
    const sy = canvas.height / area.height;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const stroke of inkStrokes) drawInkStroke(ctx, stroke, sx, sy);
    if (inkDraft) drawInkStroke(ctx, inkDraft, sx, sy);
    ctx.restore();
  }
  function drawInkStroke(ctx, stroke, sx, sy) {
    if (!stroke || !Array.isArray(stroke.points) || stroke.points.length < 2) return;
    const points = stroke.points;
    ctx.strokeStyle = stroke.color || '#ff4d4f';
    ctx.lineWidth = Math.max(1, (Number(stroke.width) || 4) * sx);
    ctx.beginPath();
    if (stroke.tool === 'rect') {
      const a = points[0];
      const b = points[points.length - 1];
      ctx.rect(
        (Math.min(a.x, b.x) - area.x) * sx,
        (Math.min(a.y, b.y) - area.y) * sy,
        Math.abs(b.x - a.x) * sx,
        Math.abs(b.y - a.y) * sy
      );
    } else if (stroke.tool === 'arrow') {
      const a = points[0];
      const b = points[points.length - 1];
      const ax = (a.x - area.x) * sx;
      const ay = (a.y - area.y) * sy;
      const bx = (b.x - area.x) * sx;
      const by = (b.y - area.y) * sy;
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      const angle = Math.atan2(by - ay, bx - ax);
      const head = Math.max(10, ctx.lineWidth * 4.2);
      ctx.moveTo(bx, by);
      ctx.lineTo(bx - head * Math.cos(angle - 0.46), by - head * Math.sin(angle - 0.46));
      ctx.moveTo(bx, by);
      ctx.lineTo(bx - head * Math.cos(angle + 0.46), by - head * Math.sin(angle + 0.46));
    } else {
      ctx.moveTo((points[0].x - area.x) * sx, (points[0].y - area.y) * sy);
      for (let index = 1; index < points.length; index += 1) {
        ctx.lineTo((points[index].x - area.x) * sx, (points[index].y - area.y) * sy);
      }
    }
    ctx.stroke();
  }
  function frame() {
    if (!area || video.readyState < 2) throw Error('采集源暂时不可用');
    const sx = video.videoWidth / display.width;
    const sy = video.videoHeight / display.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: mode === 'scroll' });
    ctx.drawImage(
      video,
      area.x * sx,
      area.y * sy,
      area.width * sx,
      area.height * sy,
      0,
      0,
      canvas.width,
      canvas.height
    );
    if (mode === 'video') {
      drawInk(ctx);
      const now = performance.now();
      drawVideoMarks(ctx, now);
      drawLaser(ctx, now);
    }
    return canvas;
  }
  async function start({
    windowId,
    audio,
    mic,
    region,
    ended,
    mouseEffect,
    showKeys,
    fps,
    resolution,
    quality,
  }) {
    clickEffect = mode === 'video' && ['circle', 'ripple'].includes(mouseEffect) ? mouseEffect : '';
    showKeycaps = mode === 'video' && showKeys === true;
    clickMarks.length = 0;
    keyMarks.length = 0;
    laserOverlay = null;
    inkStrokes = [];
    inkDraft = null;
    windowSource = false;
    outputInfo = { width: 0, height: 0, fps: 30, bitrate: 0 };
    const targetFps = [30, 60, 120].includes(Number(fps)) ? Number(fps) : 30;
    const resolutionKey = ['source', '4k', '2k', '1080p'].includes(resolution) ? resolution : 'source';
    const qualityKey = ['standard', 'high', 'ultra'].includes(quality) ? quality : 'standard';
    prepared = await api.prepareRecording({
      mode,
      windowId,
      audio,
      mouseEffect: clickEffect,
      showKeys: showKeycaps,
    });
    if (!prepared) throw Error('采集源不可用，请重新选择');
    if (stopped) {
      await dispose();
      throw Error('采集已取消');
    }
    const input = add(
      await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: targetFps },
          width: { ideal: display.width },
          height: { ideal: display.height },
        },
        audio: Boolean(audio),
      })
    );
    input.getVideoTracks()[0].onended = ended;
    if (audio && !input.getAudioTracks().length) throw Error('无法采集系统声音，请检查音频设备');
    if (mic) add(await navigator.mediaDevices.getUserMedia({ audio: true }));
    let output = input;
    if (mode === 'video') {
      area = region ? selection : { x: 0, y: 0, width: display.width, height: display.height };
      windowSource = !region && Boolean(windowId);
      video.muted = true;
      video.srcObject = input;
      await video.play();
      if (windowSource && video.videoWidth && video.videoHeight) {
        area = { x: 0, y: 0, width: video.videoWidth, height: video.videoHeight };
      }
      // 分辨率档位按长边封顶；原始档不降采样，任何档位都不放大。
      const longEdge = { '4k': 3840, '2k': 2560, '1080p': 1920 }[resolutionKey] || 0;
      const fit = longEdge ? Math.min(1, longEdge / Math.max(area.width, area.height)) : 1;
      canvas.width = Math.max(2, Math.round(area.width * fit));
      canvas.height = Math.max(2, Math.round(area.height * fit));
      outputInfo = {
        width: canvas.width,
        height: canvas.height,
        fps: targetFps,
        bitrate: window.MiCaptureStream.bitrateFor(
          canvas.width,
          canvas.height,
          targetFps,
          qualityKey
        ),
      };
      frame();
      let lastDraw = -1000;
      // 60Hz 屏的 rAF 间隔只有 16.6ms，阈值要留 2ms 容差，否则 60/120 帧会被卡成 30 帧。
      const interval = Math.max(1, 1000 / targetFps - 2);
      function draw(now) {
        if (now - lastDraw >= interval) {
          lastDraw = now;
          if (video.readyState >= 2) frame();
        }
        animation = requestAnimationFrame(draw);
      }
      draw(performance.now());
      output = add(canvas.captureStream(targetFps));
    } else {
      area = region ? selection : { x: 0, y: 0, width: display.width, height: display.height };
      canvas.width = area.width;
      canvas.height = area.height;
      video.muted = true;
      video.srcObject = input;
      await video.play();
      frame();
    }
    const tracks = sources.flatMap((source) => source.getAudioTracks());
    if (tracks.length > 1) {
      audioContext = new AudioContext();
      const mix = audioContext.createMediaStreamDestination();
      for (const track of tracks)
        audioContext.createMediaStreamSource(new MediaStream([track])).connect(mix);
      await audioContext.resume();
      return new MediaStream([...output.getVideoTracks(), ...mix.stream.getAudioTracks()]);
    }
    return new MediaStream([...output.getVideoTracks(), ...tracks]);
  }
  // 离屏视频的帧回调可能中断。按解码帧数采样，停止滚动后也能处理最后一帧。
  function watchFrames(onFrame) {
    let last = -1;
    frameTimer = setInterval(() => {
      const count = video.getVideoPlaybackQuality().totalVideoFrames;
      if (count === last) return;
      last = count;
      onFrame();
    }, 90);
  }
  function pauseFrames() {
    if (!frameTimer) return false;
    clearInterval(frameTimer);
    frameTimer = 0;
    return true;
  }
  // 主进程转来的鼠标点击 / 键盘按键；坐标已经换成显示器的物理像素。
  function input(event) {
    if (mode !== 'video' || stopped || !area || !event) return;
    const now = performance.now();
    if (event.kind === 'click' && clickEffect) {
      const x = Number(event.x) - area.x;
      const y = Number(event.y) - area.y;
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      if (x < 0 || y < 0 || x > canvas.width || y > canvas.height) return;
      clickMarks.push({ x, y, at: now, kind: clickEffect });
      if (clickMarks.length > 16) clickMarks.shift();
    } else if (event.kind === 'key' && showKeycaps) {
      const label = String(event.label || '').slice(0, 48);
      if (!label) return;
      keyMarks.push({ label, at: now });
      if (keyMarks.length > 8) keyMarks.shift();
    }
  }
  function stop() {
    stopped = true;
    pauseFrames();
    cancelAnimationFrame(animation);
    for (const source of sources) source.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
    canvas.width = canvas.height = 0;
    clickMarks.length = 0;
    keyMarks.length = 0;
    laserOverlay = null;
    inkDraft = null;
    if (audioContext) {
      audioContext.close();
      audioContext = null;
    }
  }
  async function dispose() {
    stop();
    if (prepared) {
      prepared = false;
      await api.recordingControl('dispose');
    }
  }
  function setInk(strokes) {
    inkStrokes = Array.isArray(strokes) ? strokes : [];
  }
  function setInkDraft(stroke) {
    inkDraft = stroke;
  }
  function setLaserOverlay(overlay) {
    laserOverlay = overlay;
  }
  function info() {
    return outputInfo;
  }
  function snapshot() {
    frame();
    return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  }
  return { start, frame, input, setLaserOverlay, watchFrames, pauseFrames, stop, dispose, setInk, setInkDraft, snapshot, info };
};

// 标注层与成片使用同一条连续光带，从尾到头按时间逐渐增亮。
window.MiCaptureStream.drawLaserTrail = function (ctx, trail, now, { offsetX = 0, offsetY = 0, sx, sy, scale, color }) {
  const lifetime = 720;
  const tailStart = now - lifetime;
  const head = trail[trail.length - 1];
  if (!head) return;
  if (head.at <= tailStart) {
    trail.length = 0;
    return;
  }
  // 多保留一个旧采样点，让光带末端从段内退去，而不是逐个跳过采样点。
  while (trail.length > 1 && trail[1].at <= tailStart) trail.shift();
  const levels = 16;
  const paths = [];
  for (let level = 0; level < levels && trail.length > 1; level += 1) {
    const cutoff = tailStart + lifetime * (level + 0.5) / levels;
    if (cutoff >= head.at) break;
    const path = new Path2D();
    let connected = false;
    for (let index = 1; index < trail.length; index += 1) {
      const from = trail[index - 1];
      const to = trail[index];
      if (to.start || to.at - from.at > 250 || to.at <= cutoff) {
        connected = false;
        continue;
      }
      if (!connected) {
        const start = from.at < cutoff ? (cutoff - from.at) / (to.at - from.at) : 0;
        path.moveTo(
          (from.x + (to.x - from.x) * start - offsetX) * sx,
          (from.y + (to.y - from.y) * start - offsetY) * sy
        );
        connected = true;
      }
      path.lineTo((to.x - offsetX) * sx, (to.y - offsetY) * sy);
    }
    paths.push(path);
  }

  const fluorescent = `rgb(${color})`;
  const brightCore = `color-mix(in srgb, ${fluorescent} 30%, white)`;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const baseAlpha = ctx.globalAlpha;
  for (const [width, opacity, paint] of [[16, 0.18, fluorescent], [6, 0.62, fluorescent], [2, 0.9, brightCore]]) {
    ctx.lineWidth = width * scale;
    ctx.strokeStyle = paint;
    const increment = opacity / levels;
    for (const [index, path] of paths.entries()) {
      // 补偿已叠上的透明度，让结果随采样时间线性变化。
      ctx.globalAlpha = baseAlpha * increment / (1 - increment * index);
      ctx.stroke(path);
    }
  }
  const x = (head.x - offsetX) * sx;
  const y = (head.y - offsetY) * sy;
  const halo = ctx.createRadialGradient(x, y, 0, x, y, 18 * scale);
  halo.addColorStop(0, '#fff');
  halo.addColorStop(0.14, brightCore);
  halo.addColorStop(0.29, fluorescent);
  halo.addColorStop(0.53, `rgb(${color} / .42)`);
  halo.addColorStop(1, `rgb(${color} / 0)`);
  ctx.globalAlpha = baseAlpha * Math.min(1, (head.at - tailStart) / lifetime);
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(x, y, 18 * scale, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
};

// 码率按像素数 × 帧率 × 每像素比特估算并封顶，给 4K/120 帧的 MediaRecorder 一个可用档位。
window.MiCaptureStream.bitrateFor = function (width, height, fps, quality) {
  const bpp = quality === 'ultra' ? 0.2 : quality === 'high' ? 0.12 : 0.06;
  const raw = Math.round(Number(width) * Number(height) * Number(fps) * bpp);
  return Math.max(1500000, Math.min(80000000, raw || 4000000));
};

// Windows 覆盖层只保留控制条所在的交互区域，其余桌面直接接收点击和滚动。
window.MiCaptureControls = function (element, placement) {
  const observer = new ResizeObserver(update);
  function update() {
    if (!element.value) return;
    const bounds = element.value.getBoundingClientRect();
    const { x, y, width, height } = placement ? placement(bounds) : bounds;
    return window.mimoon.recordingControl('shape', { x, y, width, height });
  }
  Vue.onBeforeUnmount(() => observer.disconnect());
  return {
    async show() {
      await Vue.nextTick();
      observer.observe(element.value);
      await update();
    },
    async hide() {
      observer.disconnect();
      await window.mimoon.recordingControl('shape', null);
    },
  };
};
