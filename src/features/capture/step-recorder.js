// 每次按下时立即快照，异步编码不会影响点击时序。OCR 只处理点击附近的小块。
(function () {
  function blobOf(canvas) {
    return new Promise((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error('图片编码失败'))))
    );
  }
  async function picture(step, number) {
    const source = await createImageBitmap(step.blob);
    const canvas = document.createElement('canvas');
    canvas.width = source.width;
    canvas.height = source.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(source, 0, 0);
    source.close();
    if (step.point) {
      const { x, y } = step.point;
      const radius = Math.max(10, Math.min(24, canvas.width / 50));
      const centerX = Math.max(radius, Math.min(canvas.width - radius, x + radius * 1.5));
      const centerY = Math.max(radius, Math.min(canvas.height - radius, y - radius * 1.5));
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#ef3737';
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, 2 * Math.PI);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(centerX, centerY, radius, 0, 2 * Math.PI);
      ctx.fillStyle = '#ef3737';
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = 'bold ' + radius + 'px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(number), centerX, centerY);
    }
    return new Uint8Array(await (await blobOf(canvas)).arrayBuffer());
  }
  function recorder(steps, selection, frame, warn) {
    let last;
    let pending = Promise.resolve();
    let recognition = Promise.resolve();
    let active = true;
    function click(point) {
      const x = point.x - (selection?.x || 0);
      const y = point.y - (selection?.y || 0);
      const now = performance.now();
      const canvas = frame();
      if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return;
      if (
        last &&
        last.type === point.type &&
        now - last.time < 460 &&
        Math.hypot(x - last.x, y - last.y) < 6
      ) {
        if (point.type === 'left') {
          last.step.title = '双击';
          last.step.description = last.step.description.replace(/^单击/, '双击');
        }
        last.time = now;
        return;
      }
      if (
        steps.length >= 100 ||
        steps.reduce((sum, s) => sum + (s.blob?.size || 0), 0) >= 96 * 1024 * 1024
      ) {
        warn('已达容量上限，请完成后分段录制');
        return;
      }
      const action = point.type === 'right' ? '右键单击' : '单击';
      steps.push({
        title: action,
        description: action + '标记位置',
        app: point.app,
        windowTitle: point.title,
        point: { x, y },
        url: '',
        blob: null,
      });
      const step = steps[steps.length - 1];
      last = { type: point.type, time: now, x, y, step };
      const image = blobOf(canvas);
      pending = Promise.all([pending, image])
        .then(([, blob]) => {
          step.blob = blob;
          if (active) step.url = URL.createObjectURL(blob);
        })
        .catch(() => {
          const index = steps.indexOf(step);
          if (index >= 0) steps.splice(index, 1);
          warn('未能记录本次操作，请补充步骤');
        });
      const crop = document.createElement('canvas');
      crop.width = Math.min(canvas.width, 320);
      crop.height = Math.min(canvas.height, 96);
      const left = Math.max(0, Math.min(canvas.width - crop.width, x - 160));
      const top = Math.max(0, Math.min(canvas.height - crop.height, y - 48));
      crop.getContext('2d').drawImage(canvas, -left, -top);
      recognition = recognition
        .then(async () => {
          if (!active || !steps.includes(step) || !step.description.endsWith('标记位置')) return;
          const buffer = new Uint8Array(await (await blobOf(crop)).arrayBuffer());
          const result = await window.mimoon.shotOcr({ buffer });
          const hit = result?.lineBoxes?.find(
            (box) =>
              x - left >= box.x - 10 &&
              x - left <= box.x + box.width + 10 &&
              y - top >= box.y - 8 &&
              y - top <= box.y + box.height + 8
          );
          if (active && hit && step.description === step.title + '标记位置') {
            step.description = step.title + '「' + hit.text.slice(0, 60) + '」';
          }
        })
        .catch((error) => console.warn('步骤识别失败', error.message));
    }
    return {
      click,
      flush: () => pending,
      stop() {
        active = false;
        window.mimoon.shotOcrCancel();
      },
    };
  }
  window.MiStepRecorder = { recorder, picture };
})();
