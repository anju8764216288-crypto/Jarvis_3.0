/**
 * J.A.R.V.I.S. 3.0 — Safe, lightweight Markdown renderer (zero XSS).
 * Always escapes raw HTML before applying formatting rules.
 */
import { escapeHtml } from './config.js';

function safeUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (/^(https?:|mailto:|#)/i.test(trimmed)) return trimmed;
  return '#';
}

function renderInline(escaped) {
  return escaped
    // Inline code
    .replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>')
    // Links [label](url)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
      const href = safeUrl(url);
      return `<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    })
    // Bold **text**
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    // Italic *text*
    .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
}

export function renderMarkdown(rawText) {
  const src = String(rawText || '').replace(/\r\n/g, '\n');

  // Extract fenced code blocks first so inner markdown isn't altered
  const codeBlocks = [];
  const placeholderText = src.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push({
      lang: escapeHtml(lang || 'text'),
      code: escapeHtml(code.replace(/\n$/, '')),
    });
    return `\u0000CODEBLOCK_${idx}\u0000`;
  });

  const lines = placeholderText.split('\n');
  const html = [];
  let inList = null; // 'ul' | 'ol'
  let inQuote = false;

  const closeList = () => {
    if (inList) {
      html.push(`</${inList}>`);
      inList = null;
    }
  };
  const closeQuote = () => {
    if (inQuote) {
      html.push('</blockquote>');
      inQuote = false;
    }
  };

  for (const line of lines) {
    const codeMatch = line.match(/^\u0000CODEBLOCK_(\d+)\u0000$/);
    if (codeMatch) {
      closeList();
      closeQuote();
      const blk = codeBlocks[Number(codeMatch[1])];
      html.push(
        `<div class="code-block"><div class="code-block-header"><span>${blk.lang}</span><button type="button" class="copy-code-btn" data-copy-code="${codeMatch[1]}">Copy</button></div><pre><code>${blk.code}</code></pre></div>`
      );
      continue;
    }

    if (!line.trim()) {
      closeList();
      closeQuote();
      continue;
    }

    const esc = escapeHtml(line);

    // Headings
    const hMatch = esc.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      closeList();
      closeQuote();
      const level = Math.min(4, Math.max(2, hMatch[1].length));
      html.push(`<h${level}>${renderInline(hMatch[2])}</h${level}>`);
      continue;
    }

    // Blockquotes
    if (esc.startsWith('&gt; ')) {
      closeList();
      if (!inQuote) {
        html.push('<blockquote>');
        inQuote = true;
      }
      html.push(`<p>${renderInline(esc.slice(5))}</p>`);
      continue;
    }
    closeQuote();

    // Unordered list
    const ulMatch = esc.match(/^\s*[-*]\s+(.+)$/);
    if (ulMatch) {
      if (inList !== 'ul') {
        closeList();
        html.push('<ul>');
        inList = 'ul';
      }
      html.push(`<li>${renderInline(ulMatch[1])}</li>`);
      continue;
    }

    // Ordered list
    const olMatch = esc.match(/^\s*\d+\.\s+(.+)$/);
    if (olMatch) {
      if (inList !== 'ol') {
        closeList();
        html.push('<ol>');
        inList = 'ol';
      }
      html.push(`<li>${renderInline(olMatch[1])}</li>`);
      continue;
    }

    closeList();
    html.push(`<p>${renderInline(esc)}</p>`);
  }

  closeList();
  closeQuote();

  return html.join('\n');
}

export function highlightTerms(text, query) {
  let escaped = escapeHtml(text);
  const terms = String(query || '')
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length >= 3)
    .slice(0, 6);
  for (const term of terms) {
    const safe = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    escaped = escaped.replace(new RegExp(`(${safe})`, 'gi'), '<mark>$1</mark>');
  }
  return escaped;
}
