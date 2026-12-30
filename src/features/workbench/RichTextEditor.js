// 富文本编辑器组件：格式工具栏、粘贴清洗、图片/SVG/Markdown 导入与选区操作。

(function () {
  const { reactive, ref, watch, nextTick, onMounted, onBeforeUnmount } = Vue;

  const ALLOWED_TAGS = new Set([
    'p', 'div', 'br', 'span', 'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'del',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code',
    'a', 'img', 'hr',
  ]);
  const DROP_TAGS = new Set([
    'script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'textarea',
    'select', 'button', 'svg', 'math', 'link', 'meta', 'base',
  ]);
  const SVG_ALLOWED = new Set([
    'svg', 'g', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse',
    'defs', 'lineargradient', 'radialgradient', 'stop', 'clippath', 'title', 'desc',
    'text', 'tspan',
  ]);
  const SVG_ATTRS = new Set([
    'viewbox', 'width', 'height', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r',
    'rx', 'ry', 'd', 'points', 'fill', 'fill-opacity', 'fill-rule', 'stroke',
    'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-opacity',
    'transform', 'opacity', 'offset', 'stop-color', 'stop-opacity', 'gradientunits',
    'clip-path', 'id', 'font-size', 'font-family', 'text-anchor',
  ]);

  // 转义 HTML 文本，避免生成内容时注入标签。
  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (char) => {
      if (char === '&') return '&amp;';
      if (char === '<') return '&lt;';
      if (char === '>') return '&gt;';
      if (char === '"') return '&quot;';
      return '&#39;';
    });
  }

  // HTML 字符实体（命名实体、十进制、十六进制）。
  const HTML_ENTITY_PATTERN = /&(?:[a-zA-Z][a-zA-Z0-9]{1,31}|#\d{1,7}|#x[0-9a-fA-F]{1,6});/;

  // 判断字符串是否包含受支持的富文本标签或 HTML 字符实体。
  // 编辑器导出的内容是 HTML 序列化结果：纯文本里输入的 > < & 会存成 &gt; / &lt; / &amp;。
  // 只认标签的话，这类内容重开时会被当成纯文本再转义一次，界面就会显示成「&gt;」。
  function looksLikeHtml(value) {
    const source = String(value || '');
    if (HTML_ENTITY_PATTERN.test(source)) return true;
    return /<\/?(p|div|br|span|strong|b|em|i|u|s|strike|del|h[1-6]|ul|ol|li|blockquote|pre|code|a|img|hr)\b/i.test(
      source
    );
  }

  // 规范化并校验链接地址。
  function normalizeLinkUrl(raw) {
    const value = String(raw || '').trim();
    if (!value) return '';
    if (/^(javascript|vbscript|data):/i.test(value)) return '';
    if (/^(https?|mailto|tel):/i.test(value)) {
      try {
        return new URL(value).href;
      } catch (error) {
        return value;
      }
    }
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return `mailto:${value}`;
    if (/^[\w.-]+\.[a-z]{2,}(?:[/?#].*)?$/i.test(value)) {
      try {
        return new URL(`https://${value}`).href;
      } catch (error) {
        return `https://${value}`;
      }
    }
    return '';
  }

  // 规范化并校验图片地址。
  function normalizeImageUrl(raw) {
    const value = String(raw || '').trim();
    if (!value) return '';
    if (/^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,/i.test(value)) return value;
    if (/^https?:\/\//i.test(value)) return value;
    return '';
  }

  // 链接标题：优先用粘贴时自带的标题，其次退回域名（不联网）。
  function linkTitle(url, title) {
    const value = String(title || '').trim();
    if (value && value !== url && !/^https?:\/\//i.test(value)) return value;
    const raw = String(url || '').trim();
    const host = (candidate) => {
      try {
        return new URL(candidate).hostname.replace(/^www\./i, '');
      } catch {
        return '';
      }
    };
    return host(raw) || host(`https://${raw}`);
  }

  // 链接的显示文字：地址 🔗 标题，整块都在同一个链接里（点图标或标题都能跳转）。
  // 标题和地址本身一样时（比如只有域名）就不再重复一遍。
  function linkDisplayText(url, title) {
    const name = linkTitle(url, title);
    const plain = (value) =>
      String(value || '')
        .replace(/^https?:\/\//i, '')
        .replace(/\/+$/, '')
        .toLowerCase();
    if (!name || plain(name) === plain(url)) return url;
    return `${url} 🔗 ${name}`;
  }

  // 生成链接 HTML；地址不合法时返回空串，由调用方退回纯文本。
  function linkHtml(url, title) {
    const href = normalizeLinkUrl(url);
    if (!href) return '';
    const raw = String(url || '').trim();
    // 只写了域名时把规范化的地址显示出来，避免「example.com 🔗 example.com」。
    const shown = /^https?:\/\//i.test(raw) ? raw : href;
    return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(
      linkDisplayText(shown, title)
    )}</a>`;
  }

  // 清洗粘贴或保存的富文本 HTML。
  function sanitizeHtml(html) {
    const source = String(html == null ? '' : html);
    if (!source) return '';
    const doc = new DOMParser().parseFromString(source, 'text/html');
    const output = document.implementation.createHTMLDocument('');
    const body = output.body;

    // 递归清洗 DOM 节点及其属性。
    function walk(node, target) {
      Array.from(node.childNodes).forEach((child) => {
        if (child.nodeType === Node.TEXT_NODE) {
          target.appendChild(output.createTextNode(child.nodeValue));
          return;
        }
        if (child.nodeType !== Node.ELEMENT_NODE) return;

        const tag = child.tagName.toLowerCase();
        // 从图标站复制来的内联 SVG 原本会被整段丢掉；这里转成带尺寸的 data URL 图片。
        if (tag === 'svg') {
          try {
            const image = output.createElement('img');
            image.setAttribute(
              'src',
              svgDataUrl(new XMLSerializer().serializeToString(child))
            );
            image.setAttribute('alt', 'SVG');
            image.classList.add('task-rich-svg');
            target.appendChild(image);
          } catch (error) {
            // SVG 解析失败就当作没有这张图，不阻断其它内容。
          }
          return;
        }
        if (DROP_TAGS.has(tag)) return;
        if (!ALLOWED_TAGS.has(tag)) {
          walk(child, target);
          return;
        }

        if (tag === 'img') {
          const src = normalizeImageUrl(child.getAttribute('src'));
          if (!src) return;
          const el = output.createElement('img');
          el.setAttribute('src', src);
          const alt = child.getAttribute('alt');
          if (alt) el.setAttribute('alt', alt);
          el.classList.add(
            /^data:image\/svg\+xml/i.test(src) ? 'task-rich-svg' : 'task-rich-image'
          );
          target.appendChild(el);
          return;
        }

        if (tag === 'a') {
          const href = normalizeLinkUrl(child.getAttribute('href'));
          if (!href) {
            walk(child, target);
            return;
          }
          const el = output.createElement('a');
          el.setAttribute('href', href);
          el.setAttribute('target', '_blank');
          el.setAttribute('rel', 'noopener noreferrer');
          walk(child, el);
          target.appendChild(el);
          return;
        }

        const el = output.createElement(tag);
        if (tag === 'code') {
          const language = Array.from(child.classList).find((name) =>
            /^language-[a-z0-9-]+$/i.test(name)
          );
          if (language) el.className = language;
        }
        walk(child, el);
        target.appendChild(el);
      });
    }

    walk(doc.body, body);
    return body.innerHTML;
  }

  // 从富文本中提取纯文本。
  function plainText(html) {
    const value = String(html == null ? '' : html);
    if (!value) return '';
    if (!looksLikeHtml(value)) return value.trim();
    const doc = new DOMParser().parseFromString(value, 'text/html');
    doc.querySelectorAll('script, style').forEach((node) => node.remove());
    doc.querySelectorAll('img').forEach((node) => {
      node.replaceWith(doc.createTextNode(node.getAttribute('alt') || ' [图片] '));
    });
    doc.querySelectorAll('br').forEach((node) => {
      node.replaceWith(doc.createTextNode('\n'));
    });
    doc.querySelectorAll(
      'p, div, li, h1, h2, h3, h4, h5, h6, blockquote, pre, hr'
    ).forEach((node) => node.appendChild(doc.createTextNode('\n')));
    return doc.body.textContent
      .replace(/[\u00a0\u200b]/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  // 把旧纯文本或 HTML 转换为编辑器内容。
  function noteToEditorHtml(note) {
    const value = String(note == null ? '' : note);
    if (!value) return '';
    if (looksLikeHtml(value)) return sanitizeHtml(value);
    return escapeHtml(value).replace(/\n/g, '<br>');
  }

  // 把行内 Markdown 转换为 HTML。
  function inlineMarkdown(text) {
    const codeSpans = [];
    let value = escapeHtml(text).replace(/`([^`]+)`/g, (match, code) => {
      codeSpans.push(code);
      return `\u0001${codeSpans.length - 1}\u0001`;
    });

    value = value.replace(
      /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g,
      (match, alt, url) => {
        const src = normalizeImageUrl(url);
        if (!src) return match;
        return `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt || '')}" class="task-rich-image">`;
      }
    );
    value = value.replace(
      // 引号在上面的转义里已经变成 &quot;，两种写法都要兼容。
      /\[([^\]]+)\]\(([^)\s]+)(?:\s+(?:"([^"]*)"|&quot;([^&]*)&quot;))?\)/g,
      (match, label, url, quotedTitle, escapedTitle) => {
        const href = normalizeLinkUrl(url);
        if (!href) return label;
        // 这里的 label/url 已经是转义过的 HTML 片段，不能再转义一次。
        const candidate = quotedTitle || escapedTitle || label;
        const name = candidate && candidate !== url ? candidate : linkTitle(href, '');
        const shown = name ? `${url} 🔗 ${name}` : url;
        return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${shown}</a>`;
      }
    );
    value = value.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    value = value.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
    value = value.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
    value = value.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    value = value.replace(/(^|[^_])_([^_\n]+)_/g, '$1<em>$2</em>');
    value = value.replace(/\u0001(\d+)\u0001/g, (match, index) => {
      const code = codeSpans[Number(index)];
      return code ? `<code>${code}</code>` : '';
    });
    return value;
  }

  // 输入时的行内 Markdown 快捷语法：敲完闭合符号立刻转成富文本。
  // skip 是要跳过的前缀字符数（例如 `*斜体*` 前面那个普通字符不参与替换）。
  const INLINE_MARKDOWN_RULES = [
    {
      pattern: /!\[([^\]\n]*)\]\(([^)\s]+)\)$/,
      build: (match) => {
        const src = normalizeImageUrl(match[2]);
        if (!src) return '';
        return `<img src="${escapeHtml(src)}" alt="${escapeHtml(match[1] || '')}" class="task-rich-image">`;
      },
    },
    {
      pattern: /\[([^\]\n]+)\]\(([^)\s]+)\)$/,
      build: (match) => linkHtml(match[2], match[1]),
    },
    {
      pattern: /\*\*([^*\n]+)\*\*$/,
      build: (match) => `<strong>${inlineMarkdown(match[1])}</strong>`,
    },
    {
      pattern: /__([^_\n]+)__$/,
      build: (match) => `<strong>${inlineMarkdown(match[1])}</strong>`,
    },
    {
      pattern: /~~([^~\n]+)~~$/,
      build: (match) => `<del>${inlineMarkdown(match[1])}</del>`,
    },
    {
      pattern: /`([^`\n]+)`$/,
      build: (match) => `<code>${escapeHtml(match[1])}</code>`,
    },
    {
      pattern: /(^|[^*])\*([^*\n]+)\*$/,
      skip: 1,
      build: (match) => `<em>${inlineMarkdown(match[2])}</em>`,
    },
    {
      pattern: /(^|[^_\w])_([^_\n]+)_$/,
      skip: 1,
      build: (match) => `<em>${inlineMarkdown(match[2])}</em>`,
    },
  ];

  // 输入时的行首块级 Markdown 快捷语法：`# ` 变标题、`- ` 变列表、`> ` 变引用、``` 变代码块。
  const BLOCK_MARKDOWN_RULES = [
    { pattern: /^(#{1,6})[ \u00a0]$/, heading: true },
    { pattern: /^[-*+][ \u00a0]$/, list: 'UL' },
    { pattern: /^\d+\.[ \u00a0]$/, list: 'OL' },
    { pattern: /^>[ \u00a0]$/, quote: true },
    { pattern: /^```([a-z0-9+#-]*)[ \u00a0]$/i, code: true },
  ];

  // 收集 Markdown 列表项及其层级。
  function parseListItems(items) {
    let index = 0;

    // 计算 Markdown 列表项的缩进层级。
    function parseLevel(indent) {
      const first = items[index];
      const ordered = first.ordered;
      let html = ordered ? '<ol>' : '<ul>';
      while (index < items.length && items[index].indent === indent) {
        const item = items[index];
        index += 1;
        let content = inlineMarkdown(item.text);
        if (index < items.length && items[index].indent > indent) {
          content += parseLevel(items[index].indent);
        }
        html += `<li>${content}</li>`;
      }
      html += ordered ? '</ol>' : '</ul>';
      return html;
    }

    if (!items.length) return '';
    return parseLevel(items[0].indent);
  }

  // 把纯文本里的 http(s) 地址转成可点击链接；其余部分照旧转义。
  function linkifyPlainText(text) {
    const source = String(text == null ? '' : text);
    const pattern = /https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]）】]/g;
    let html = '';
    let last = 0;
    for (const match of source.matchAll(pattern)) {
      const url = match[0];
      html += escapeHtml(source.slice(last, match.index)).replace(/\n/g, '<br>');
      html += linkHtml(url) || escapeHtml(url);
      last = match.index + url.length;
    }
    return html + escapeHtml(source.slice(last)).replace(/\n/g, '<br>');
  }

  // 粘贴进来的单个链接（浏览器「复制链接」会带上标题）：统一成「地址 🔗 标题」。
  // 只处理整块粘贴内容就是一个链接的情况，网页片段里的链接保持原样。
  function decoratePastedLinks(html) {
    const source = String(html || '');
    if (!source) return source;
    const doc = new DOMParser().parseFromString(source, 'text/html');
    const links = Array.from(doc.body.querySelectorAll('a[href]'));
    if (links.length !== 1) return source;
    if ((doc.body.textContent || '').trim().length > 200) return source;
    const anchor = links[0];
    // 粘贴时的链接文字就是标题；拿不到标题（文字本身是网址）时退回域名。
    const linkHtmlMarkup = linkHtml(
      anchor.getAttribute('href'),
      (anchor.textContent || '').trim()
    );
    if (!linkHtmlMarkup) return source;
    const wrapper = doc.createElement('div');
    wrapper.innerHTML = linkHtmlMarkup;
    anchor.replaceWith(wrapper.firstChild);
    return doc.body.innerHTML;
  }

  // 判断纯文本是否包含可解析的 Markdown 语法。
  function looksLikeMarkdown(value) {
    const source = String(value || '');
    if (!source.trim()) return false;
    return (
      /(^|\n)\s{0,3}(#{1,6}\s|>\s?|```|([-*_]\s*){3,}|[-*+]\s|\d+\.\s)/.test(source) ||
      /(\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|`[^`\n]+`|!\[[^\]]*\]\([^)]+\)|\[[^\]]+\]\([^)]+\))/.test(
        source
      )
    );
  }

  // 从代码编辑器（VS Code、Typora 源码模式）复制 Markdown 时，剪贴板除了纯文本，
  // 还会给一段只带高亮 span 的 HTML；这种 HTML 不该原样插入，应改按纯文本解析 Markdown。
  function isHighlightedTextHtml(html) {
    const source = String(html || '');
    if (!source) return false;
    const doc = new DOMParser().parseFromString(source, 'text/html');
    if (!doc.body.textContent || !doc.body.textContent.trim()) return false;
    const plainTags = new Set(['pre', 'code', 'span', 'br', 'div', 'font']);
    return Array.from(doc.body.querySelectorAll('*')).every((node) =>
      plainTags.has(node.tagName.toLowerCase())
    );
  }

  // 把 Markdown 文档转换为富文本 HTML。
  function markdownToHtml(markdown) {
    const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
    let index = 0;
    let html = '';

    while (index < lines.length) {
      const line = lines[index];
      if (!line.trim()) {
        index += 1;
        continue;
      }

      const fence = /^\s*```(\w*)/.exec(line);
      if (fence) {
        index += 1;
        const codeLines = [];
        while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) {
          codeLines.push(lines[index]);
          index += 1;
        }
        if (index < lines.length) index += 1;
        const language = fence[1] ? ` class="language-${fence[1].toLowerCase()}"` : '';
        html += `<pre><code${language}>${escapeHtml(codeLines.join('\n'))}</code></pre>`;
        continue;
      }

      const heading = /^(#{1,6})\s+(.+)$/.exec(line);
      if (heading) {
        const level = heading[1].length;
        html += `<h${level}>${inlineMarkdown(heading[2])}</h${level}>`;
        index += 1;
        continue;
      }

      if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
        html += '<hr>';
        index += 1;
        continue;
      }

      if (/^\s*>\s?/.test(line)) {
        const quoteLines = [];
        while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
          quoteLines.push(lines[index].replace(/^\s*>\s?/, ''));
          index += 1;
        }
        html += `<blockquote>${markdownToHtml(quoteLines.join('\n'))}</blockquote>`;
        continue;
      }

      const listPattern = /^(\s*)([-*+]|\d+\.)\s+(.*)$/;
      if (listPattern.test(line)) {
        const items = [];
        while (index < lines.length) {
          const match = listPattern.exec(lines[index]);
          if (!match) break;
          items.push({
            indent: match[1].length,
            ordered: /^\d+\./.test(match[2]),
            text: match[3],
          });
          index += 1;
        }
        html += parseListItems(items);
        continue;
      }

      const paragraph = [];
      while (index < lines.length) {
        const current = lines[index];
        if (!current.trim()) break;
        if (
          /^\s*```/.test(current) ||
          /^(#{1,6})\s+/.test(current) ||
          /^\s*>\s?/.test(current) ||
          listPattern.test(current) ||
          /^\s*([-*_])(?:\s*\1){2,}\s*$/.test(current)
        ) {
          break;
        }
        paragraph.push(current);
        index += 1;
      }
      if (paragraph.length) {
        html += `<p>${inlineMarkdown(paragraph.join('\n')).replace(/\n/g, '<br>')}</p>`;
      }
    }

    return sanitizeHtml(html);
  }

  // SVG 插入后的最大边长：图标一般 24，插画也不该撑满整个编辑器。
  const SVG_MAX_SIDE = 480;

  // 补出 SVG 根节点的像素尺寸。
  // 图标常常只写 viewBox、不写 width/height；这种 SVG 当 <img> 用时会按 300×150 的
  // 默认尺寸渲染，看起来「明明 24×24 却很大」，这里按 viewBox 比例补成实际像素并限边。
  function normalizeSvgSize(root) {
    const parseSize = (value) => {
      const match = /^\s*([0-9]*\.?[0-9]+)\s*(?:px|pt)?\s*$/i.exec(String(value || ''));
      return match ? Number(match[1]) : 0;
    };
    let width = parseSize(root.getAttribute('width'));
    let height = parseSize(root.getAttribute('height'));
    const box = String(root.getAttribute('viewBox') || '')
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    const boxWidth = box.length === 4 && box[2] > 0 ? box[2] : 0;
    const boxHeight = box.length === 4 && box[3] > 0 ? box[3] : 0;

    if (!width && !height) {
      width = boxWidth || 24;
      height = boxHeight || width;
    } else if (!width) {
      width = boxWidth && boxHeight ? (height * boxWidth) / boxHeight : height;
    } else if (!height) {
      height = boxWidth && boxHeight ? (width * boxHeight) / boxWidth : width;
    }

    const scale = Math.min(1, SVG_MAX_SIDE / Math.max(width, height));
    root.setAttribute('width', String(Math.max(1, Math.round(width * scale))));
    root.setAttribute('height', String(Math.max(1, Math.round(height * scale))));
  }

  // 清洗插入的 SVG 标记和属性。
  function sanitizeSvgMarkup(source) {
    const raw = String(source || '').trim();
    if (!raw) throw new Error('请粘贴 SVG 代码');
    if (raw.length > 400000) throw new Error('SVG 代码过长');
    const doc = new DOMParser().parseFromString(raw, 'image/svg+xml');
    if (doc.querySelector('parsererror')) throw new Error('SVG 解析失败');
    const root = doc.documentElement;
    if (!root || root.tagName.toLowerCase() !== 'svg') throw new Error('需要 svg 根元素');

    // 清理插入 HTML 中的空白节点。
    function clean(node) {
      Array.from(node.attributes).forEach((attr) => {
        const name = attr.name.toLowerCase();
        if (name.startsWith('on') || !SVG_ATTRS.has(name)) {
          node.removeAttribute(attr.name);
        }
      });
      Array.from(node.children).forEach((child) => {
        const tag = child.tagName.toLowerCase();
        if (!SVG_ALLOWED.has(tag)) {
          child.remove();
          return;
        }
        clean(child);
      });
    }

    clean(root);
    normalizeSvgSize(root);
    return new XMLSerializer().serializeToString(root);
  }

  // 把 SVG 字符串转换为 data URL。
  function svgDataUrl(source) {
    const svg = sanitizeSvgMarkup(source);
    const bytes = new TextEncoder().encode(svg);
    let binary = '';
    bytes.forEach((byte) => {
      binary += String.fromCharCode(byte);
    });
    return `data:image/svg+xml;base64,${btoa(binary)}`;
  }

  window.MiRichText = {
    sanitizeHtml,
    plainText,
    noteToEditorHtml,
    markdownToHtml,
    normalizeLinkUrl,
    normalizeImageUrl,
    svgDataUrl,
  };

  window.MiRichTextEditor = {
    props: {
      modelValue: { type: String, default: '' },
      placeholder: {
        type: String,
        default: '写清需求背景、实现方案、验收标准或下一步…',
      },
      compact: { type: Boolean, default: false },
      focusToolbar: { type: Boolean, default: false },
    },
    emits: ['update:modelValue'],
    template: `
      <div
        class="rte"
        :class="{ 'rte--compact': compact, 'rte--focus-toolbar': focusToolbar }"
        @keydown.esc="onRootEsc"
      >
        <div class="rte-toolbar" role="toolbar" aria-label="任务内容格式">
          <div class="rte-group" role="group" aria-label="文字样式">
            <button class="rte-btn" type="button" title="加粗" aria-label="加粗" :class="{ active: richState.bold }" @mousedown.prevent="format('bold')"><b>B</b></button>
            <button class="rte-btn" type="button" title="斜体" aria-label="斜体" :class="{ active: richState.italic }" @mousedown.prevent="format('italic')"><i>I</i></button>
            <button class="rte-btn" type="button" title="下划线" aria-label="下划线" :class="{ active: richState.underline }" @mousedown.prevent="format('underline')"><u>U</u></button>
            <button class="rte-btn" type="button" title="删除线" aria-label="删除线" :class="{ active: richState.strike }" @mousedown.prevent="format('strikeThrough')"><s>S</s></button>
            <button class="rte-btn" type="button" title="清除格式" aria-label="清除格式" @mousedown.prevent="format('removeFormat')">Tx</button>
          </div>

          <div class="rte-group" role="group" aria-label="段落">
            <button class="rte-btn" type="button" title="正文" aria-label="正文" @mousedown.prevent="block('p')">P</button>
            <button class="rte-btn" type="button" title="二级标题" aria-label="二级标题" @mousedown.prevent="block('h2')">H2</button>
            <button class="rte-btn" type="button" title="三级标题" aria-label="三级标题" @mousedown.prevent="block('h3')">H3</button>
            <button class="rte-btn" type="button" title="引用" aria-label="引用" :class="{ active: richState.blockquote }" @mousedown.prevent="block('blockquote')">❝</button>
            <button class="rte-btn" type="button" title="代码块" aria-label="代码块" :class="{ active: richState.pre }" @mousedown.prevent="block('pre')">&lt;/&gt;</button>
          </div>

          <div class="rte-group" role="group" aria-label="列表">
            <button class="rte-btn" type="button" title="无序列表" aria-label="无序列表" :class="{ active: richState.unordered }" @mousedown.prevent="format('insertUnorderedList')">• ≡</button>
            <button class="rte-btn" type="button" title="有序列表" aria-label="有序列表" :class="{ active: richState.ordered }" @mousedown.prevent="format('insertOrderedList')">1. ≡</button>
            <button class="rte-btn" type="button" title="增加缩进" aria-label="增加缩进" @mousedown.prevent="indentSelection">→</button>
            <button class="rte-btn" type="button" title="创建子列表" aria-label="创建子列表" @mousedown.prevent="createSubList">↳</button>
            <button class="rte-btn" type="button" title="减少缩进" aria-label="减少缩进" @mousedown.prevent="outdentSelection">←</button>
          </div>

          <div class="rte-group" role="group" aria-label="插入">
            <button class="rte-btn" type="button" title="插入链接" aria-label="插入链接" @mousedown.prevent="openPanel('link')">链</button>
            <button class="rte-btn" type="button" title="插入图片" aria-label="插入图片" @mousedown.prevent="openPanel('image')">图</button>
            <button class="rte-btn" type="button" title="插入 SVG" aria-label="插入 SVG" @mousedown.prevent="openPanel('svg')">SVG</button>
            <button class="rte-btn" type="button" title="导入 Markdown 文件；也可以直接输入 # 标题、**粗体**、- 列表、&gt; 引用" aria-label="导入 Markdown" @mousedown.prevent="pickMarkdown">MD</button>
          </div>

          <div class="rte-group rte-group--last" role="group" aria-label="历史">
            <button class="rte-btn" type="button" title="撤销" aria-label="撤销" @mousedown.prevent="format('undo')">↶</button>
            <button class="rte-btn" type="button" title="重做" aria-label="重做" @mousedown.prevent="format('redo')">↷</button>
          </div>
        </div>

        <div v-if="panel === 'link'" class="rte-panel">
          <div class="rte-panel-head"><b>插入链接</b><span>选中的文字会作为默认显示文字</span></div>
          <label class="rte-field"><span>链接地址</span><input ref="linkUrlInput" v-model="linkUrl" placeholder="https://example.com" @keydown.enter.prevent="applyLink" /></label>
          <label class="rte-field"><span>显示文字</span><input ref="linkTextInput" v-model="linkText" placeholder="可选" @keydown.enter.prevent="applyLink" /></label>
          <p v-if="panelError" class="rte-error">{{ panelError }}</p>
          <div class="rte-panel-actions">
            <button class="rte-btn" type="button" @click="closePanel">取消</button>
            <button class="rte-btn primary" type="button" @click="applyLink">插入链接</button>
          </div>
        </div>

        <div v-if="panel === 'image'" class="rte-panel">
          <div class="rte-panel-head"><b>插入图片</b><span>支持图片地址或本地图片</span></div>
          <label class="rte-field"><span>图片地址</span><input ref="imageUrlInput" v-model="imageUrl" placeholder="https://..." @keydown.enter.prevent="applyImage" /></label>
          <p v-if="panelError" class="rte-error">{{ panelError }}</p>
          <div class="rte-panel-actions">
            <button class="rte-btn" type="button" @click="closePanel">取消</button>
            <button class="rte-btn" type="button" @click="pickImageFile">选择本地图片</button>
            <button class="rte-btn primary" type="button" @click="applyImage">插入图片</button>
          </div>
        </div>

        <div v-if="panel === 'svg'" class="rte-panel rte-panel--svg">
          <div class="rte-panel-head"><b>插入 SVG</b><span>粘贴 SVG 代码；会作为矢量图片嵌入</span></div>
          <label class="rte-field"><span>SVG 代码</span><textarea ref="svgCodeInput" v-model="svgCode" rows="5" placeholder="&lt;svg viewBox=&quot;0 0 24 24&quot;&gt;...&lt;/svg&gt;"></textarea></label>
          <p v-if="panelError" class="rte-error">{{ panelError }}</p>
          <div class="rte-panel-actions">
            <button class="rte-btn" type="button" @click="closePanel">取消</button>
            <button class="rte-btn" type="button" @click="pickSvgFile">选择 .svg 文件</button>
            <button class="rte-btn primary" type="button" @click="applySvg()">插入 SVG</button>
          </div>
        </div>

        <p v-if="notice" class="rte-status">{{ notice }}</p>

        <div
          ref="editor"
          class="rte-editor"
          :class="{ 'is-empty': editorEmpty }"
          contenteditable="true"
          role="textbox"
          aria-multiline="true"
          spellcheck="true"
          :data-placeholder="placeholder"
          @input="onInput"
          @paste="onPaste"
          @keydown="onEditorKeydown"
          @mousedown="onEditorMouseDown"
          @click="onEditorClick"
          @keyup="refreshState"
          @mouseup="refreshState"
          @focus="refreshState"
        ></div>

        <input ref="imageFileInput" class="rte-file-input" type="file" accept="image/*" @change="onImageFileChange" />
        <input ref="svgFileInput" class="rte-file-input" type="file" accept=".svg,image/svg+xml" @change="onSvgFileChange" />
        <input ref="mdFileInput" class="rte-file-input" type="file" accept=".md,.markdown,text/markdown,text/plain" @change="onMarkdownFileChange" />
      </div>
    `,
    // 初始化编辑器状态、工具栏和文件导入能力。
    setup(props, { emit }) {
      const editor = ref(null);
      const imageFileInput = ref(null);
      const svgFileInput = ref(null);
      const mdFileInput = ref(null);
      const linkUrlInput = ref(null);
      const linkTextInput = ref(null);
      const imageUrlInput = ref(null);
      const svgCodeInput = ref(null);

      const panel = ref('');
      const panelError = ref('');
      const notice = ref('');
      const linkUrl = ref('');
      const linkText = ref('');
      const imageUrl = ref('');
      const svgCode = ref('');
      const editorEmpty = ref(true);
      const richState = reactive({
        bold: false,
        italic: false,
        underline: false,
        strike: false,
        ordered: false,
        unordered: false,
        blockquote: false,
        pre: false,
      });

      let savedRange = null;
      let lastEmitted = null;

      // 同步编辑器空状态提示。
      function syncEmptyState() {
        if (!editor.value) return;
        const text = editor.value.textContent.replace(/[\u00a0\u200b]/g, ' ').trim();
        editorEmpty.value = !text && !editor.value.querySelector('img, hr');
      }

      // 修正块级元素之间的非法嵌套。
      function normalizeBlocks() {
        if (!editor.value) return;
        Array.from(editor.value.querySelectorAll('p')).forEach((paragraph) => {
          if (
            paragraph.querySelector(
              ':scope > ul, :scope > ol, :scope > blockquote, :scope > pre, :scope > div'
            )
          ) {
            const parent = paragraph.parentNode;
            if (!parent) return;
            while (paragraph.firstChild) parent.insertBefore(paragraph.firstChild, paragraph);
            paragraph.remove();
          }
        });
      }

      // 向父组件发出最新富文本值。
      function emitValue() {
        if (!editor.value) return;
        syncEmptyState();
        // 去掉 Markdown 快捷键插入的零宽空格，避免存进任务内容里。
        const html = editor.value.innerHTML.replace(/\u200b/g, '');
        lastEmitted = html;
        emit('update:modelValue', html);
      }

      // 处理编辑器输入：Markdown 快捷语法即时转换、补齐代码块后的正文、同步内容。
      function onInput(event) {
        notice.value = '';
        // 输入法组合中不做替换，避免打断中文输入。
        if (!event || !event.isComposing) {
          convertBlockMarkdown();
          linkifyUrlBeforeCaret();
          convertInlineMarkdown();
        }
        ensureTrailingExitParagraph();
        emitValue();
        refreshState();
      }

      // 保存当前编辑选区。
      function saveRange() {
        if (!editor.value) return;
        const selection = window.getSelection();
        if (
          selection &&
          selection.rangeCount &&
          editor.value.contains(selection.anchorNode)
        ) {
          savedRange = selection.getRangeAt(0).cloneRange();
        }
      }

      // 恢复之前保存的编辑选区。
      function restoreRange() {
        if (!editor.value) return null;
        const selection = window.getSelection();
        if (!selection) return null;

        let range = null;
        if (
          selection.rangeCount &&
          selection.anchorNode &&
          editor.value.contains(selection.anchorNode)
        ) {
          range = selection.getRangeAt(0).cloneRange();
        } else if (savedRange && editor.value.contains(savedRange.startContainer)) {
          range = savedRange.cloneRange();
        }

        editor.value.focus();
        if (range) {
          try {
            selection.removeAllRanges();
            selection.addRange(range);
            return selection;
          } catch (error) {
            range = null;
          }
        }

        const fallback = document.createRange();
        fallback.selectNodeContents(editor.value);
        fallback.collapse(false);
        selection.removeAllRanges();
        selection.addRange(fallback);
        savedRange = fallback.cloneRange();
        return selection;
      }

      // 在光标处插入清洗后的 HTML。
      function insertHtml(html) {
        if (!editor.value) return;
        const clean = sanitizeHtml(html);
        if (!clean) return;
        restoreRange();
        let inserted = false;
        try {
          inserted = document.execCommand('insertHTML', false, clean);
        } catch (error) {
          inserted = false;
        }
        if (!inserted) {
          const selection = window.getSelection();
          if (selection && selection.rangeCount) {
            const range = selection.getRangeAt(0);
            range.deleteContents();
            const wrapper = document.createElement('div');
            wrapper.innerHTML = clean;
            const fragment = document.createDocumentFragment();
            while (wrapper.firstChild) fragment.appendChild(wrapper.firstChild);
            range.insertNode(fragment);
            range.collapse(false);
            selection.removeAllRanges();
            selection.addRange(range);
          }
        }
        savedRange = null;
        emitValue();
      }

      // 在编辑器末尾追加 HTML。
      function appendHtml(html) {
        if (!editor.value) return;
        const clean = sanitizeHtml(html);
        if (!clean) return;
        const wrapper = document.createElement('div');
        wrapper.innerHTML = clean;
        while (wrapper.firstChild) editor.value.appendChild(wrapper.firstChild);

        const trailing = document.createElement('p');
        trailing.appendChild(document.createElement('br'));
        editor.value.appendChild(trailing);

        editor.value.focus();
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(trailing);
        range.collapse(true);
        if (selection) {
          selection.removeAllRanges();
          selection.addRange(range);
        }
        savedRange = null;
        emitValue();
      }

      // 执行加粗、斜体等行内格式命令。
      function format(command) {
        if (!editor.value) return;
        restoreRange();
        document.execCommand(command, false, null);
        normalizeBlocks();
        savedRange = null;
        emitValue();
        refreshState();
      }

      // 找到选区所在的块级元素（用大写 nodeName 比较）。
      function closestBlock(tagName) {
        const selection = window.getSelection();
        if (!selection || !selection.rangeCount) return null;
        let node = selection.anchorNode;
        while (node && node !== editor.value) {
          if (node.nodeType === 1 && node.nodeName === tagName) return node;
          node = node.parentNode;
        }
        return null;
      }

      // 在 pre 后直接插入一个可点击的正文段落。
      function createParagraphAfter(pre) {
        if (!pre || !pre.parentNode) return null;
        const paragraph = document.createElement('p');
        paragraph.appendChild(document.createElement('br'));
        pre.parentNode.insertBefore(paragraph, pre.nextSibling);
        return paragraph;
      }

      // 代码块放在文档末尾时补一个正文段落；否则点击下方空白只能把光标放回 pre。
      function ensureParagraphAfter(pre) {
        if (!pre || !pre.parentNode) return null;
        const next = pre.nextElementSibling;
        if (next && next.nodeName === 'P') return next;
        if (next) return null;
        return createParagraphAfter(pre);
      }

      // 打开已有任务时，如果保存内容以代码块结尾，也补一个可点击的正文段落。
      function ensureTrailingExitParagraph() {
        if (!editor.value) return;
        const last = editor.value.lastElementChild;
        if (!last || last.nodeName !== 'PRE') return;
        ensureParagraphAfter(last);
      }

      // 把光标放到某个块的正文开头（进入段落、跳出代码块都用它）。
      function focusParagraphStart(node) {
        if (!editor.value || !node) return null;
        editor.value.focus();
        const selection = window.getSelection();
        if (!selection) return null;
        const range = document.createRange();
        range.selectNodeContents(node);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
        savedRange = range.cloneRange();
        return range;
      }

      // 把光标放到某个块的末尾（删掉代码块后接管前一行的光标用）。
      function focusBlockEnd(node) {
        if (!editor.value || !node) return false;
        editor.value.focus();
        const selection = window.getSelection();
        if (!selection) return false;
        const range = document.createRange();
        range.selectNodeContents(node);
        range.collapse(false);
        selection.removeAllRanges();
        selection.addRange(range);
        savedRange = range.cloneRange();
        return true;
      }

      // 光标所在的块级元素（段落、标题、列表项、引用、代码块）。
      function currentBlock() {
        const selection = window.getSelection();
        if (!selection || !selection.rangeCount) return null;
        const blocks = new Set([
          'P',
          'DIV',
          'H1',
          'H2',
          'H3',
          'H4',
          'H5',
          'H6',
          'LI',
          'BLOCKQUOTE',
          'PRE',
        ]);
        let node = selection.anchorNode;
        while (node && node !== editor.value) {
          if (node.nodeType === 1 && blocks.has(node.nodeName)) return node;
          node = node.parentNode;
        }
        return null;
      }

      // 光标是否正好在块的开头 / 末尾（只看文字，图片算内容）。
      function caretAtBlockEdge(block, edge) {
        const selection = window.getSelection();
        if (!selection || !selection.rangeCount || !selection.isCollapsed) return false;
        const range = selection.getRangeAt(0);
        if (!block.contains(range.startContainer)) return false;
        const probe = document.createRange();
        probe.selectNodeContents(block);
        if (edge === 'end') probe.setStart(range.startContainer, range.startOffset);
        else probe.setEnd(range.startContainer, range.startOffset);
        if (probe.toString().trim()) return false;
        return !probe.cloneContents().querySelector('img');
      }

      // 删掉一个空代码块，并把光标交给相邻的正文块。
      function removeCodeBlock(pre) {
        if (!pre || !pre.parentNode || !editor.value) return false;
        const previous = pre.previousElementSibling;
        const next = pre.nextElementSibling;
        pre.remove();
        if (previous) {
          focusBlockEnd(previous);
        } else if (next) {
          focusParagraphStart(next);
        } else {
          const paragraph = document.createElement('p');
          paragraph.appendChild(document.createElement('br'));
          editor.value.appendChild(paragraph);
          focusParagraphStart(paragraph);
        }
        emitValue();
        refreshState();
        return true;
      }

      // 空代码块用退格/删除键直接删掉：浏览器在空 pre 里按删除是没有任何反应的。
      function handleEmptyCodeBlockKey(event) {
        if (event.key !== 'Backspace' && event.key !== 'Delete') return false;
        if (event.altKey || event.ctrlKey || event.metaKey) return false;
        const block = currentBlock();
        if (!block) return false;

        if (block.nodeName === 'PRE') {
          // 只有文字算内容；带图片的代码块不当作空块。
          if ((block.textContent || '').trim() || block.querySelector('img')) return false;
          return removeCodeBlock(block);
        }

        // 光标贴着相邻的空代码块按删除键，也把代码块删掉，而不是把正文并进代码块。
        const neighbour =
          event.key === 'Backspace' ? block.previousElementSibling : block.nextElementSibling;
        if (!neighbour || neighbour.nodeName !== 'PRE') return false;
        if ((neighbour.textContent || '').trim() || neighbour.querySelector('img')) return false;
        const edge = event.key === 'Backspace' ? 'start' : 'end';
        if (!caretAtBlockEdge(block, edge)) return false;
        neighbour.remove();
        emitValue();
        refreshState();
        return true;
      }

      // 从代码块退出到下方正文；保留 pre，不再用 formatBlock 把代码转成普通段落。
      function exitCodeBlock() {
        const pre = closestBlock('PRE');
        if (!pre) return false;
        const next = pre.nextElementSibling;
        // 后面已经有正文就用它；否则在代码块后插一段，后面是标题/列表也不影响。
        const paragraph =
          next && next.nodeName === 'P' ? next : createParagraphAfter(pre);
        if (!paragraph) return false;
        focusParagraphStart(paragraph);
        emitValue();
        refreshState();
        return true;
      }

      // 点击编辑器空白处时，光标默认落到最后一个块里；末尾是代码块就会一直卡在 pre 里。
      // 这里把光标放进代码块后面的正文段落（没有就补一段），保证点一下就能出来写正文。
      function onEditorMouseDown(event) {
        const editorEl = editor.value;
        if (!editorEl || event.target !== editorEl) return;
        const last = editorEl.lastElementChild;
        if (!last || last.nodeName !== 'PRE') return;
        const paragraph = ensureParagraphAfter(last);
        if (!paragraph) return;
        event.preventDefault();
        focusParagraphStart(paragraph);
        emitValue();
      }

      // 任务内容里的链接：直接点击用系统浏览器打开（contenteditable 里默认不会跳转）。
      function onEditorClick(event) {
        const target = event.target;
        const anchor = target && target.closest ? target.closest('a[href]') : null;
        if (!anchor || !editor.value || !editor.value.contains(anchor)) return;
        event.preventDefault();
        event.stopPropagation();
        const href = normalizeLinkUrl(anchor.getAttribute('href'));
        if (!href) return;
        const api = window.mimoon;
        if (api && typeof api.openExternal === 'function') {
          api.openExternal(href).catch(() => {});
          return;
        }
        window.open(href, '_blank', 'noopener');
      }

      // 当前光标是否落在编辑器里的纯文本节点上。
      function caretTextNode() {
        const selection = window.getSelection();
        if (!selection || !selection.rangeCount || !selection.isCollapsed) return null;
        const range = selection.getRangeAt(0);
        const node = range.startContainer;
        if (!node || node.nodeType !== Node.TEXT_NODE) return null;
        if (!editor.value || !editor.value.contains(node)) return null;
        return { node, offset: range.startOffset };
      }

      // 用富文本替换文本节点里的一段内容，并把光标放到替换结果之后。
      function replaceRangeText(node, start, end, html) {
        const range = document.createRange();
        range.setStart(node, Math.max(0, start));
        range.setEnd(node, end);
        range.deleteContents();
        const fragment = range.createContextualFragment(html);
        const nodes = Array.from(fragment.childNodes);
        range.insertNode(fragment);
        const selection = window.getSelection();
        if (!selection || !nodes.length) return;
        // 光标紧跟在行内元素后面时，Chrome 会把后续输入继续塞进这个元素（整句都变斜体）。
        // 垫一个零宽空格把光标移出来；保存时会在 emitValue 里统一去掉。
        const spacer = document.createTextNode('\u200b');
        nodes[nodes.length - 1].after(spacer);
        const caret = document.createRange();
        caret.setStart(spacer, 1);
        caret.collapse(true);
        selection.removeAllRanges();
        selection.addRange(caret);
      }

      // 输入行内 Markdown（**粗体**、*斜体*、`代码`、[文字](链接)）时立即转成富文本。
      function convertInlineMarkdown() {
        if (!editor.value) return false;
        const caret = caretTextNode();
        if (!caret) return false;
        // 代码块与行内代码里保持 Markdown 原文，不做转换。
        if (closestBlock('PRE') || closestBlock('CODE')) return false;
        const before = caret.node.nodeValue.slice(0, caret.offset);
        for (const rule of INLINE_MARKDOWN_RULES) {
          const match = rule.pattern.exec(before);
          if (!match) continue;
          const html = rule.build(match);
          if (!html) continue;
          // skip 规则里 match[1] 是紧挨着的前缀字符：有前缀才需要跳过它。
          const skip = rule.skip && match[1] ? rule.skip : 0;
          const start = caret.offset - match[0].length + skip;
          replaceRangeText(caret.node, start, caret.offset, html);
          return true;
        }
        return false;
      }

      // 在网址后面敲空格时，把这段地址变成可点击链接（光标停在空格之后）。
      function linkifyUrlBeforeCaret() {
        const caret = caretTextNode();
        if (!caret) return false;
        if (closestBlock('PRE') || closestBlock('CODE')) return false;
        const text = caret.node.nodeValue;
        if (caret.offset < 2 || !/[ \u00a0]/.test(text[caret.offset - 1])) return false;
        const before = text.slice(0, caret.offset - 1);
        const match = /(^|[\s(（])(https?:\/\/[^\s<>"'()（）]+)$/.exec(before);
        if (!match) return false;
        const html = linkHtml(match[2]);
        if (!html) return false;
        const start = caret.offset - 1 - match[2].length;
        replaceRangeText(caret.node, start, caret.offset - 1, html);
        // 光标回到空格之后，继续输入不会被吞进链接里。
        const selection = window.getSelection();
        const spacer = selection && selection.anchorNode;
        const after = spacer && spacer.nextSibling;
        if (after && after.nodeType === Node.TEXT_NODE) {
          const range = document.createRange();
          range.setStart(after, 1);
          range.collapse(true);
          selection.removeAllRanges();
          selection.addRange(range);
        }
        return true;
      }

      // 拿到光标所在的段落；编辑器根节点下的裸文本先包成 <p>，块级 Markdown 才有可换的块。
      function paragraphForCaret(node) {
        const block = closestBlock('P') || closestBlock('DIV');
        if (block && block.nodeName !== 'PRE' && node.parentNode === block) return block;
        if (!editor.value || node.parentNode !== editor.value) return null;
        const paragraph = document.createElement('p');
        editor.value.insertBefore(paragraph, node);
        paragraph.appendChild(node);
        return paragraph;
      }

      // 输入行首 Markdown（# 标题、- 列表、1. 有序列表、> 引用、``` 代码块）时立即转换。
      function convertBlockMarkdown() {
        const caret = caretTextNode();
        if (!caret) return false;
        if (closestBlock('PRE') || closestBlock('CODE')) return false;
        // 只处理「整段就是一个 Markdown 标记」的情况，避免改写正在写的正文。
        const text = caret.node.nodeValue || '';
        if (caret.offset !== text.length) return false;
        for (const rule of BLOCK_MARKDOWN_RULES) {
          const match = rule.pattern.exec(text);
          if (!match) continue;
          const paragraph = paragraphForCaret(caret.node);
          if (!paragraph) return false;
          return applyBlockMarkdownRule(paragraph, rule, match);
        }
        return false;
      }

      // 应用行首 Markdown 规则：把这段标记直接换成对应的块（execCommand 对空段落不生效）。
      function applyBlockMarkdownRule(paragraph, rule, match) {
        let node = null;
        let caret = null;
        if (rule.code) {
          node = document.createElement('pre');
          const code = document.createElement('code');
          if (match[1]) code.className = `language-${match[1].toLowerCase()}`;
          code.appendChild(document.createElement('br'));
          node.appendChild(code);
          caret = code;
        } else if (rule.list) {
          const list = document.createElement(rule.list === 'OL' ? 'ol' : 'ul');
          const item = document.createElement('li');
          item.appendChild(document.createElement('br'));
          list.appendChild(item);
          node = list;
          caret = item;
        } else {
          node = document.createElement(rule.quote ? 'blockquote' : `h${match[1].length}`);
          node.appendChild(document.createElement('br'));
          caret = node;
        }
        paragraph.replaceWith(node);
        focusParagraphStart(caret);
        // 代码块/列表结尾要能点到下方正文继续写。
        if (rule.code) ensureParagraphAfter(node);
        normalizeBlocks();
        emitValue();
        refreshState();
        return true;
      }

      // 切换段落、标题、引用或代码块格式。
      function block(tag) {
        if (!editor.value) return;
        restoreRange();
        // 光标在代码块里时点「正文」= 在代码块下方新建正文，不破坏代码块。
        if (tag === 'p' && closestBlock('PRE')) {
          exitCodeBlock();
          return;
        }
        document.execCommand('formatBlock', false, tag);
        normalizeBlocks();
        // 代码块放在文档末尾时，补一个正文段落，让鼠标能点到下面继续写。
        if (tag === 'pre') {
          ensureParagraphAfter(closestBlock('PRE'));
        }
        savedRange = null;
        emitValue();
        refreshState();
      }

      // 在当前列表项下创建子列表。
      function createSubList() {
        if (!editor.value) return;
        restoreRange();
        const selection = window.getSelection();
        if (!selection || !selection.rangeCount) return;
        let node = selection.anchorNode;
        while (node && node !== editor.value && node.nodeName !== 'LI') {
          node = node.parentNode;
        }
        if (!node || node === editor.value) {
          insertHtml('<ul><li>子项目</li></ul>');
          return;
        }
        const item = node;
        let nested = Array.from(item.children).find(
          (child) => child.tagName === 'UL' || child.tagName === 'OL'
        );
        if (!nested) {
          nested = document.createElement('ul');
          item.appendChild(nested);
        }
        const newItem = document.createElement('li');
        newItem.textContent = '子项目';
        nested.appendChild(newItem);

        const range = document.createRange();
        range.selectNodeContents(newItem);
        selection.removeAllRanges();
        selection.addRange(range);
        savedRange = range.cloneRange();
        emitValue();
      }

      // 获取当前选区所在的列表项。
      function currentListItem() {
        const selection = window.getSelection();
        if (!selection || !selection.rangeCount || !editor.value) return null;
        let node = selection.anchorNode;
        while (node && node !== editor.value && node.nodeName !== 'LI') {
          node = node.parentNode;
        }
        return node && node !== editor.value ? node : null;
      }

      // 把光标移动到指定节点末尾。
      function placeCaretAtEnd(node) {
        const selection = window.getSelection();
        if (!selection) return;
        const range = document.createRange();
        range.selectNodeContents(node);
        range.collapse(false);
        selection.removeAllRanges();
        selection.addRange(range);
        savedRange = range.cloneRange();
      }

      // 增加列表或段落的缩进。
      function indentSelection() {
        if (!editor.value) return;
        restoreRange();
        const item = currentListItem();
        if (!item) {
          document.execCommand('indent', false, null);
          savedRange = null;
          emitValue();
          refreshState();
          return;
        }

        const previous = item.previousElementSibling;
        if (previous && previous.nodeName === 'LI') {
          let nested = Array.from(previous.children).find(
            (child) => child.tagName === 'UL' || child.tagName === 'OL'
          );
          if (!nested) {
            nested = document.createElement(item.parentElement.tagName.toLowerCase());
            previous.appendChild(nested);
          }
          nested.appendChild(item);
          placeCaretAtEnd(item);
          normalizeBlocks();
          emitValue();
          refreshState();
          return;
        }

        document.execCommand('indent', false, null);
        savedRange = null;
        emitValue();
        refreshState();
      }

      // 减少列表或段落的缩进。
      function outdentSelection() {
        if (!editor.value) return;
        restoreRange();
        const item = currentListItem();
        if (item) {
          const list = item.parentElement;
          const parentItem = list ? list.parentElement : null;
          if (parentItem && parentItem.nodeName === 'LI' && parentItem.parentElement) {
            const outerList = parentItem.parentElement;
            outerList.insertBefore(item, parentItem.nextSibling);
            if (!list.querySelector('li')) list.remove();
            placeCaretAtEnd(item);
            normalizeBlocks();
            emitValue();
            refreshState();
            return;
          }
        }

        document.execCommand('outdent', false, null);
        savedRange = null;
        emitValue();
        refreshState();
      }

      // 打开链接、图片或 SVG 编辑面板。
      function openPanel(name) {
        if (!editor.value) return;
        saveRange();
        if (panel.value === name) {
          closePanel();
          return;
        }
        panel.value = name;
        panelError.value = '';
        notice.value = '';
        if (name === 'link') {
          linkUrl.value = '';
          const selection = window.getSelection();
          linkText.value =
            selection && editor.value.contains(selection.anchorNode)
              ? selection.toString()
              : '';
          nextTick(() => {
            if (linkUrlInput.value) linkUrlInput.value.focus();
          });
        } else if (name === 'image') {
          imageUrl.value = '';
          nextTick(() => {
            if (imageUrlInput.value) imageUrlInput.value.focus();
          });
        } else if (name === 'svg') {
          svgCode.value = '';
          nextTick(() => {
            if (svgCodeInput.value) svgCodeInput.value.focus();
          });
        }
      }

      // 关闭当前编辑面板。
      function closePanel() {
        panel.value = '';
        panelError.value = '';
        savedRange = null;
      }

      // 插入一个链接：显示成「地址 🔗 显示文字」，没填显示文字时用域名。
      function applyLink() {
        const url = normalizeLinkUrl(linkUrl.value);
        if (!url) {
          panelError.value = '请输入有效的 http/https 链接';
          return;
        }
        insertHtml(linkHtml(url, linkText.value));
        closePanel();
      }

      // 在光标处插入图片。
      function applyImage() {
        const url = normalizeImageUrl(imageUrl.value);
        if (!url) {
          panelError.value = '请输入有效的图片地址';
          return;
        }
        insertHtml(`<img class="task-rich-image" src="${escapeHtml(url)}" alt="">`);
        closePanel();
      }

      // 清洗并插入 SVG 图片。
      function applySvg(source) {
        const code = typeof source === 'string' ? source : svgCode.value;
        try {
          const url = svgDataUrl(code);
          insertHtml(`<img class="task-rich-svg" src="${escapeHtml(url)}" alt="SVG">`);
          closePanel();
        } catch (error) {
          panelError.value = error.message || 'SVG 插入失败';
        }
      }

      // 读取本地文件并返回文本内容。
      function readFile(file, as) {
        return new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(new Error('读取文件失败'));
          if (as === 'dataUrl') reader.readAsDataURL(file);
          else reader.readAsText(file, 'utf-8');
        });
      }

      // 读取并插入从剪贴板粘贴的图片。
      async function pasteImageFile(file) {
        if (!file || !file.type.startsWith('image/')) return;
        if (file.size > 4 * 1024 * 1024) {
          notice.value = '粘贴图片不能超过 4MB';
          return;
        }
        try {
          const dataUrl = await readFile(file, 'dataUrl');
          insertHtml(
            `<img class="task-rich-image" src="${escapeHtml(dataUrl)}" alt="${escapeHtml(
              file.name || '粘贴图片'
            )}">`
          );
          notice.value = '已粘贴图片';
        } catch (error) {
          notice.value = error.message || '图片粘贴失败';
        }
      }

      // 打开本地图片选择器。
      function pickImageFile() {
        if (imageFileInput.value) {
          imageFileInput.value.value = '';
          imageFileInput.value.click();
        }
      }

      // 处理图片文件选择并插入图片。
      async function onImageFileChange(event) {
        const file = event.target.files && event.target.files[0];
        event.target.value = '';
        if (!file) return;
        if (!file.type.startsWith('image/')) {
          panelError.value = '请选择图片文件';
          return;
        }
        if (file.size > 1500000) {
          panelError.value = '图片不能超过 1.5MB';
          return;
        }
        try {
          const dataUrl = await readFile(file, 'dataUrl');
          insertHtml(
            `<img class="task-rich-image" src="${escapeHtml(dataUrl)}" alt="${escapeHtml(
              file.name || ''
            )}">`
          );
          closePanel();
        } catch (error) {
          panelError.value = error.message || '图片读取失败';
        }
      }

      // 打开本地 SVG 文件选择器。
      function pickSvgFile() {
        if (svgFileInput.value) {
          svgFileInput.value.value = '';
          svgFileInput.value.click();
        }
      }

      // 处理 SVG 文件选择并插入。
      async function onSvgFileChange(event) {
        const file = event.target.files && event.target.files[0];
        event.target.value = '';
        if (!file) return;
        if (file.size > 400000) {
          panelError.value = 'SVG 文件过大';
          return;
        }
        try {
          const text = await readFile(file, 'text');
          applySvg(text);
        } catch (error) {
          panelError.value = error.message || 'SVG 读取失败';
        }
      }

      // 打开本地 Markdown 文件选择器。
      function pickMarkdown() {
        saveRange();
        if (mdFileInput.value) {
          mdFileInput.value.value = '';
          mdFileInput.value.click();
        }
      }

      // 读取并导入 Markdown 文件。
      async function onMarkdownFileChange(event) {
        const file = event.target.files && event.target.files[0];
        event.target.value = '';
        if (!file) return;
        if (file.size > 2000000) {
          notice.value = 'Markdown 文件不能超过 2MB';
          return;
        }
        try {
          const text = await readFile(file, 'text');
          const html = markdownToHtml(text);
          if (!html) {
            notice.value = 'Markdown 文件没有可插入的内容';
            return;
          }
          appendHtml(html);
          notice.value = `已插入 ${file.name}`;
        } catch (error) {
          notice.value = error.message || 'Markdown 解析失败';
        }
      }

      // 处理富文本、纯文本或剪贴板图片粘贴。
      function onPaste(event) {
        event.preventDefault();
        if (!editor.value) return;
        const data = event.clipboardData;
        if (!data) return;

        let imageFile = null;
        for (const item of Array.from(data.items || [])) {
          if (item.kind === 'file' && item.type.startsWith('image/')) {
            imageFile = item.getAsFile ? item.getAsFile() : null;
            if (imageFile) break;
          }
        }
        if (!imageFile) {
          imageFile = Array.from(data.files || []).find((file) =>
            file.type.startsWith('image/')
          );
        }
        if (imageFile) {
          saveRange();
          pasteImageFile(imageFile);
          return;
        }

        const html = data.getData('text/html');
        const text = data.getData('text/plain');
        if (html) {
          // 从代码编辑器复制 Markdown 时 HTML 只是带高亮的纯文本，改按纯文本解析 Markdown。
          if (text && looksLikeMarkdown(text) && isHighlightedTextHtml(html)) {
            insertHtml(markdownToHtml(text));
            notice.value = '已解析 Markdown';
            return;
          }
          insertHtml(sanitizeHtml(decoratePastedLinks(html)));
        } else if (text) {
          if (looksLikeMarkdown(text)) {
            insertHtml(markdownToHtml(text));
            notice.value = '已解析 Markdown';
          } else {
            // 纯文本里粘贴进来的网址直接变成可点击链接。
            insertHtml(linkifyPlainText(text));
          }
        }
      }

      // 处理编辑器内的 Tab 等快捷键。
      function onEditorKeydown(event) {
        if (event.key === 'Escape' && panel.value) {
          event.preventDefault();
          event.stopPropagation();
          closePanel();
          return;
        }
        // 代码块里 Ctrl/Cmd+Enter 直接跳到下方正文，避免光标困在 pre 里出不来。
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && closestBlock('PRE')) {
          event.preventDefault();
          exitCodeBlock();
          return;
        }
        // 空代码块用退格/删除键直接删掉整块（浏览器默认在空 pre 里删不动）。
        if (handleEmptyCodeBlockKey(event)) {
          event.preventDefault();
          return;
        }
        if (event.key === 'Tab') {
          let node = window.getSelection()?.anchorNode;
          while (node && node !== editor.value && node.nodeName !== 'LI') {
            node = node.parentNode;
          }
          if (node && node !== editor.value) {
            event.preventDefault();
            if (event.shiftKey) outdentSelection();
            else indentSelection();
          }
        }
      }

      // 处理编辑器根节点的 Escape。
      function onRootEsc(event) {
        if (panel.value) {
          event.preventDefault();
          event.stopPropagation();
          closePanel();
        }
      }

      // 刷新当前选区的格式状态。
      function refreshState() {
        if (!editor.value) return;
        const selection = window.getSelection();
        const inEditor =
          selection &&
          selection.rangeCount &&
          editor.value.contains(selection.anchorNode);
        if (!inEditor) return;
        try {
          richState.bold = document.queryCommandState('bold');
          richState.italic = document.queryCommandState('italic');
          richState.underline = document.queryCommandState('underline');
          richState.strike = document.queryCommandState('strikeThrough');
          richState.ordered = document.queryCommandState('insertOrderedList');
          richState.unordered = document.queryCommandState('insertUnorderedList');
          const blockName = String(document.queryCommandValue('formatBlock') || '').toLowerCase();
          richState.blockquote = blockName === 'blockquote';
          richState.pre = blockName === 'pre';
        } catch (error) {
          // Selection APIs can be transient during composition; keep last state.
        }
      }

      // 监听选区变化并更新工具栏状态。
      function onSelectionChange() {
        refreshState();
      }

      // 挂载时恢复内容并监听选区变化。
      onMounted(() => {
        if (editor.value) {
          editor.value.innerHTML = noteToEditorHtml(props.modelValue || '');
          ensureTrailingExitParagraph();
          lastEmitted = props.modelValue || '';
          syncEmptyState();
        }
        document.addEventListener('selectionchange', onSelectionChange);
      });

      // 卸载时移除全局选区监听。
      onBeforeUnmount(() => {
        document.removeEventListener('selectionchange', onSelectionChange);
      });

      // 监听外部内容变化并同步到编辑器。
      watch(
        () => props.modelValue,
        (value) => {
          if (!editor.value) return;
          if (value === lastEmitted) return;
          const next = noteToEditorHtml(value || '');
          if (editor.value.innerHTML !== next) {
            editor.value.innerHTML = next;
            ensureTrailingExitParagraph();
            syncEmptyState();
          }
          lastEmitted = value || '';
        }
      );

      return {
        editor,
        imageFileInput,
        svgFileInput,
        mdFileInput,
        linkUrlInput,
        linkTextInput,
        imageUrlInput,
        svgCodeInput,
        panel,
        panelError,
        notice,
        linkUrl,
        linkText,
        imageUrl,
        svgCode,
        editorEmpty,
        richState,
        format,
        block,
        createSubList,
        indentSelection,
        outdentSelection,
        openPanel,
        closePanel,
        applyLink,
        applyImage,
        applySvg,
        pickImageFile,
        onImageFileChange,
        pickSvgFile,
        onSvgFileChange,
        pickMarkdown,
        onMarkdownFileChange,
        onInput,
        onPaste,
        onEditorKeydown,
        onEditorMouseDown,
        onEditorClick,
        onRootEsc,
        refreshState,
        compact: props.compact,
        focusToolbar: props.focusToolbar,
      };
    },
  };
})();
