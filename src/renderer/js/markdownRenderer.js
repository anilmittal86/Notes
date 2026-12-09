import { Marked, DOMPurify, hljs, createIcons, icons } from '../vendor/vendor.mjs';

const markedInstance = new Marked({
  gfm: true,
  breaks: false,
});

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function slugifyHeading(text, index) {
  const clean = String(text || '')
    .replace(/<[^>]+>/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');
  return clean || `section-${index}`;
}

export function extractOutline(markdown) {
  const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
  const headings = [];
  let inCode = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^```/.test(trimmed)) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;

    const match = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (match) {
      const text = match[2].replace(/[*_`~[\]]+/g, '').trim();
      headings.push({
        level: match[1].length,
        text,
        id: slugifyHeading(text, headings.length + 1),
      });
    }
  }
  return headings;
}

export function renderMarkdownSafe(markdown) {
  const source = String(markdown || '').trim();
  if (!source) return '';

  let headingIdx = 0;
  const renderer = new markedInstance.Renderer();

  renderer.heading = ({ tokens, depth }) => {
    headingIdx += 1;
    const inner = markedInstance.Parser.parseInline(tokens);
    const id = slugifyHeading(inner, headingIdx);
    return `<h${depth} id="${escapeHtml(id)}">${inner}</h${depth}>`;
  };

  renderer.code = ({ text, lang }) => {
    const language = lang && hljs.getLanguage(lang) ? lang : null;
    const highlighted = language
      ? hljs.highlight(text, { language }).value
      : hljs.highlightAuto(text).value;

    const langBadge = language ? ` data-lang="${escapeHtml(language)}"` : '';
    return `<div class="code-block-wrap"${langBadge}><button class="code-copy-btn" type="button" data-copy-code="true">Copy</button><pre><code class="hljs${language ? ` language-${escapeHtml(language)}` : ''}">${highlighted}</code></pre></div>`;
  };

  renderer.link = ({ href, title, tokens }) => {
    const inner = markedInstance.Parser.parseInline(tokens);
    const url = String(href || '').trim();
    const isSafe =
      url.startsWith('#') ||
      url.startsWith('/') ||
      /^https?:\/\//i.test(url) ||
      /^mailto:/i.test(url);

    if (!isSafe) return inner;
    const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
    return `<a href="${escapeHtml(url)}"${titleAttr} data-external-link="true">${inner}</a>`;
  };

  const rawHtml = markedInstance.parse(source, { renderer });

  return DOMPurify.sanitize(rawHtml, {
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|vault-asset|app):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i,
    ADD_ATTR: ['data-copy-code', 'data-external-link', 'data-lang', 'target'],
  });
}

export function sanitizeSnippetHtml(snippet) {
  if (!snippet) return '';
  return DOMPurify.sanitize(String(snippet), {
    ALLOWED_TAGS: ['mark'],
    ALLOWED_ATTR: [],
  });
}

export function hydrateIcons(root = document) {
  createIcons({
    icons,
    root,
    attrs: {
      'stroke-width': 1.8,
    },
  });
}

export function wordStats(markdown) {
  const plain = String(markdown || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#>*_`~|-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = plain ? plain.split(/\s+/).filter(Boolean).length : 0;
  const chars = String(markdown || '').length;
  const minutes = Math.max(1, Math.ceil(words / 210));
  return { words, chars, minutes };
}

export { escapeHtml };
