const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function escapeHtml(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
function htmlGuide(title, steps) {
  const heading = escapeHtml(title);
  const body = steps
    .map((step, index) => {
      const picture = step.image.toString('base64');
      return `<section><h2>${index + 1}. ${escapeHtml(step.title)}</h2><p>${escapeHtml(step.description)}</p>
      <img alt="步骤 ${index + 1}" src="data:image/png;base64,${picture}"></section>`;
    })
    .join('\n');
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${heading}</title><style>
    body{max-width:900px;margin:auto;padding:24px;color:#222633;font:16px/1.6 system-ui;overflow-wrap:anywhere}
    section{break-inside:avoid;margin:32px 0}h2{font-size:20px}p{white-space:pre-wrap}
    img{display:block;max-width:100%;max-height:72vh;border:1px solid #dae0eb;border-radius:8px}
    </style><h1>${heading}</h1>${body}</html>`;
}

function markdownText(text) {
  return escapeHtml(text).replace(/([\\`*_{}[\]()#+.!|~-])/g, '\\$1');
}

async function exportGuide(file, format, title, steps, renderPdf) {
  if (format === 'md') {
    const name = 'images-' + randomUUID();
    const dir = path.join(path.dirname(file), name);
    await fs.mkdir(dir);
    const lines = ['# ' + markdownText(title)];
    for (const [index, step] of steps.entries()) {
      const filename = index + 1 + '.png';
      await fs.writeFile(path.join(dir, filename), step.image);
      lines.push(
        '## ' + (index + 1) + '. ' + markdownText(step.title),
        markdownText(step.description),
        '![步骤 ' + (index + 1) + '](' + name + '/' + filename + ')'
      );
    }
    await fs.writeFile(file, lines.join('\n\n') + '\n');
    return;
  }
  const html = htmlGuide(title, steps);
  await fs.writeFile(file, format === 'pdf' ? await renderPdf({ html }) : html);
}
module.exports = { exportGuide };
