// 格式转换任务服务：检查、队列、失败隔离、取消、PDF 合并与输出命名。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createConvertService } = require('../../electron/main/services/convert/service.cjs');

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0,
]);
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(200, 0x20)]);

function withTempDir(callback) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-convert-service-'));
  return Promise.resolve()
    .then(() => callback(dir))
    .finally(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 }));
}

function makeService(overrides = {}) {
  return createConvertService({
    codec: Object.assign(
      {
        convert: async () => ({ ok: true, bytes: PNG, width: 10, height: 10 }),
        probe: async () => ({ ok: true, width: 100, height: 200 }),
      },
      overrides.codec || {}
    ),
    pdf: Object.assign(
      {
        render: async () => PDF,
      },
      overrides.pdf || {}
    ),
    steps: overrides.steps || {},
    wrapHtml: ({ title, bodyHtml }) =>
      `<!doctype html><html><head><title>${title}</title></head><body>${bodyHtml}</body></html>`,
    listSheets: async () => [],
    now: () => 1700000000000,
  });
}

async function runJob(service, payload, onState) {
  let resolveFinal;
  const finalPromise = new Promise((resolve) => {
    resolveFinal = resolve;
  });
  const result = await service.start(payload, (state) => {
    if (typeof onState === 'function') onState(state);
    if (state.phase !== 'running') resolveFinal(state);
  });
  if (!result.ok) return { result, state: null };
  return { result, state: await finalPromise };
}

function imagePayload(dir, items, extra = {}) {
  return Object.assign(
    {
      mode: 'convert',
      items: items.map((item) => ({
        key: item.key,
        path: item.path,
        target: item.target || 'png',
      })),
      outputMode: 'source',
      outputDir: '',
      quality: 90,
      maxEdge: 0,
    },
    extra
  );
}

test('检查文件：可用目标、默认目标与不支持原因', async () => {
  await withTempDir(async (dir) => {
    const photo = path.join(dir, 'photo.jpg');
    fs.writeFileSync(photo, JPG);
    const note = path.join(dir, 'note.md');
    fs.writeFileSync(note, '# hi');
    const folder = path.join(dir, 'sub');
    fs.mkdirSync(folder);
    const unknown = path.join(dir, 'a.bin');
    fs.writeFileSync(unknown, 'x');

    const service = makeService();
    const result = await service.inspect([photo, note, folder, unknown, 'relative.txt']);
    assert.equal(result.ok, true);
    assert.equal(result.items.length, 3);
    assert.equal(result.errors.length, 2);

    const photoItem = result.items.find((item) => item.name === 'photo.jpg');
    assert.ok(photoItem);
    assert.equal(photoItem.error, null);
    assert.equal(photoItem.defaultTarget, 'png');
    assert.deepEqual(
      photoItem.targets.map((target) => target.ext),
      ['png', 'webp', 'pdf']
    );

    const noteItem = result.items.find((item) => item.name === 'note.md');
    assert.ok(noteItem.targets.some((target) => target.ext === 'pdf'));
    assert.equal(noteItem.defaultTarget, 'html');

    const unknownItem = result.items.find((item) => item.name === 'a.bin');
    assert.ok(unknownItem.error);
  });
});

test('图片转换写出新文件，源文件保持不变', async () => {
  await withTempDir(async (dir) => {
    const source = path.join(dir, 'photo.jpg');
    fs.writeFileSync(source, JPG);
    const service = makeService();
    const { result, state } = await runJob(
      service,
      imagePayload(dir, [{ key: 'a', path: source }])
    );
    assert.equal(result.ok, true);
    assert.equal(state.phase, 'done');
    assert.equal(state.items[0].status, 'done');
    assert.equal(state.items[0].width, 10);
    assert.equal(state.items[0].height, 10);

    const output = state.items[0].outputPath;
    assert.equal(path.basename(output), 'photo.png');
    assert.deepEqual(fs.readFileSync(output).subarray(0, 8), PNG.subarray(0, 8));
    assert.deepEqual(fs.readFileSync(source), JPG);
    assert.equal(service.history().length, 1);
    assert.equal(service.isOutputPath(output), true);
    assert.equal(service.isOutputPath(path.join(dir, 'other.png')), false);
  });
});

test('同名输出自动加序号且不覆盖已有文件', async () => {
  await withTempDir(async (dir) => {
    const source = path.join(dir, 'photo.jpg');
    fs.writeFileSync(source, JPG);
    const existing = path.join(dir, 'photo.png');
    fs.writeFileSync(existing, 'old');

    const service = makeService();
    const { state } = await runJob(service, imagePayload(dir, [{ key: 'a', path: source }]));
    assert.equal(state.phase, 'done');
    assert.equal(path.basename(state.items[0].outputPath), 'photo (1).png');
    assert.equal(fs.readFileSync(existing, 'utf8'), 'old');
  });
});

test('指定输出文件夹时写到目标目录', async () => {
  await withTempDir(async (dir) => {
    const sourceDir = path.join(dir, 'in');
    const outputDir = path.join(dir, 'out');
    fs.mkdirSync(sourceDir);
    fs.mkdirSync(outputDir);
    const source = path.join(sourceDir, 'a.jpg');
    fs.writeFileSync(source, JPG);

    const service = makeService();
    const { state } = await runJob(
      service,
      imagePayload({}, [{ key: 'a', path: source }], {
        outputMode: 'folder',
        outputDir,
      })
    );
    assert.equal(state.phase, 'done');
    assert.equal(path.dirname(state.items[0].outputPath), outputDir);
  });
});

test('单个文件失败不中断整批', async () => {
  await withTempDir(async (dir) => {
    const bad = path.join(dir, 'bad.jpg');
    const good = path.join(dir, 'good.jpg');
    fs.writeFileSync(bad, JPG);
    fs.writeFileSync(good, JPG);

    const service = makeService({
      codec: {
        convert: async (task) =>
          String(task.name).includes('bad')
            ? { ok: false, error: '模拟编码失败' }
            : { ok: true, bytes: PNG, width: 4, height: 4 },
      },
    });
    const { state } = await runJob(
      service,
      imagePayload(dir, [
        { key: 'a', path: bad },
        { key: 'b', path: good },
      ])
    );
    assert.equal(state.phase, 'done');
    assert.equal(state.failed, 1);
    assert.equal(state.items[0].status, 'error');
    assert.equal(state.items[0].error.message, '模拟编码失败');
    assert.equal(state.items[1].status, 'done');
    assert.equal(fs.existsSync(path.join(dir, 'good.png')), true);
    assert.equal(fs.existsSync(path.join(dir, 'bad.png')), false);
  });
});

test('取消后停止后续文件并标记为已取消', async () => {
  await withTempDir(async (dir) => {
    const first = path.join(dir, 'one.jpg');
    const second = path.join(dir, 'two.jpg');
    fs.writeFileSync(first, JPG);
    fs.writeFileSync(second, JPG);

    const service = makeService();
    const { state } = await runJob(
      service,
      imagePayload(dir, [
        { key: 'a', path: first },
        { key: 'b', path: second },
      ]),
      (current) => {
        if (current.completed === 1) service.cancel();
      }
    );
    assert.equal(state.phase, 'cancelled');
    assert.equal(state.items[0].status, 'done');
    assert.equal(state.items[1].status, 'cancelled');
  });
});

test('文本步骤与 HTML 输出', async () => {
  await withTempDir(async (dir) => {
    const source = path.join(dir, 'note.md');
    fs.writeFileSync(source, '# hi');
    const service = makeService({
      steps: {
        'md>html': ({ input }) => `<h1>${input.toString('utf8').replace('# ', '')}</h1>`,
      },
    });
    const { state } = await runJob(
      service,
      imagePayload(dir, [{ key: 'a', path: source, target: 'html' }])
    );
    assert.equal(state.phase, 'done');
    assert.equal(
      fs.readFileSync(state.items[0].outputPath, 'utf8'),
      '<h1>hi</h1>'
    );
  });
});

test('Markdown 转 PDF 走 HTML 包装与打印器', async () => {
  await withTempDir(async (dir) => {
    const source = path.join(dir, 'note.md');
    fs.writeFileSync(source, '# hi');
    let captured = null;
    const service = makeService({
      steps: { 'md>html': () => '<h1>hi</h1>' },
      pdf: {
        render: async (spec) => {
          captured = spec;
          return PDF;
        },
      },
    });
    const { state } = await runJob(
      service,
      imagePayload(dir, [{ key: 'a', path: source, target: 'pdf' }])
    );
    assert.equal(state.phase, 'done');
    assert.match(captured.html, /<h1>hi<\/h1>/);
    assert.equal(captured.footer, true);
    assert.equal(path.extname(state.items[0].outputPath), '.pdf');
    assert.deepEqual(fs.readFileSync(state.items[0].outputPath).subarray(0, 5).toString(), '%PDF-');
  });
});

test('单图 PDF 使用图片比例页并关闭页脚', async () => {
  await withTempDir(async (dir) => {
    const source = path.join(dir, 'photo.jpg');
    fs.writeFileSync(source, JPG);
    let captured = null;
    const service = makeService({
      pdf: {
        render: async (spec) => {
          captured = spec;
          return PDF;
        },
      },
    });
    const { state } = await runJob(
      service,
      imagePayload(dir, [{ key: 'a', path: source, target: 'pdf' }])
    );
    assert.equal(state.phase, 'done');
    assert.equal(captured.footer, false);
    assert.ok(captured.pageSize.width > 0);
    assert.ok(captured.pageSize.height > 0);
    // 原图直接以 file:// 引用，不再转 base64 data URL。
    assert.match(captured.html, /<img src="file:\/\/\//);
    assert.ok(captured.html.includes('photo.jpg'));
  });
});

test('多图合并 PDF 输出一个文件并记录历史', async () => {
  await withTempDir(async (dir) => {
    const first = path.join(dir, 'one.jpg');
    const second = path.join(dir, 'two.jpg');
    fs.writeFileSync(first, JPG);
    fs.writeFileSync(second, JPG);
    let captured = null;
    const service = makeService({
      pdf: {
        render: async (spec) => {
          captured = spec;
          return PDF;
        },
      },
    });
    const { result, state } = await runJob(service, {
      mode: 'merge-pdf',
      items: [
        { key: 'a', path: first },
        { key: 'b', path: second },
      ],
      outputMode: 'source',
      outputDir: '',
    });
    assert.equal(result.ok, true);
    assert.equal(state.phase, 'done');
    assert.equal(state.mergeOutput.count, 2);
    assert.equal(fs.existsSync(state.mergeOutput.path), true);
    const html = captured.html;
    assert.equal((html.match(/class="pdf-page"/g) || []).length, 2);
    assert.equal(service.history().length, 1);
  });
});

test('合并 PDF 拒绝非图片与少于两张', async () => {
  await withTempDir(async (dir) => {
    const image = path.join(dir, 'a.jpg');
    const text = path.join(dir, 'b.md');
    fs.writeFileSync(image, JPG);
    fs.writeFileSync(text, '# hi');
    const service = makeService();

    const mixed = await service.start({
      mode: 'merge-pdf',
      items: [
        { key: 'a', path: image },
        { key: 'b', path: text },
      ],
    });
    assert.equal(mixed.ok, false);
    assert.match(mixed.error, /只支持图片/);

    const single = await service.start({
      mode: 'merge-pdf',
      items: [{ key: 'a', path: image }],
    });
    assert.equal(single.ok, false);
    assert.match(single.error, /至少需要两张/);
  });
});

test('开始前拒绝不可达目标、不存在目录与未知文件', async () => {
  await withTempDir(async (dir) => {
    const image = path.join(dir, 'a.jpg');
    fs.writeFileSync(image, JPG);
    const service = makeService();

    const badTarget = await service.start(
      imagePayload(dir, [{ key: 'a', path: image, target: 'docx' }])
    );
    assert.equal(badTarget.ok, false);

    const badDir = await service.start(
      imagePayload(dir, [{ key: 'a', path: image }], {
        outputMode: 'folder',
        outputDir: path.join(dir, 'missing'),
      })
    );
    assert.equal(badDir.ok, false);
    assert.match(badDir.error, /输出文件夹/);

    const missing = await service.start(
      imagePayload(dir, [{ key: 'a', path: path.join(dir, 'missing.jpg') }])
    );
    assert.equal(missing.ok, false);
  });
});
