/**
 * J.A.R.V.I.S. 3.0 — Rich, XSS-safe Markdown renderer with GFM tables and
 * lightweight zero-dependency syntax highlighting for fenced code blocks.
 */
import { escapeHtml } from './config.js';

function safeUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (/^(https?:|mailto:|#)/i.test(trimmed)) return trimmed;
  return '#';
}

// ---- Zero-Dependency Tokenizer-Based Syntax Highlighter -----------------
const CODE_KEYWORDS = new Set([
  'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue',
  'def', 'default', 'delete', 'do', 'elif', 'else', 'except', 'export',
  'extends', 'false', 'False', 'finally', 'for', 'from', 'function', 'if',
  'import', 'in', 'is', 'lambda', 'let', 'new', 'None', 'not', 'null', 'or',
  'and', 'pass', 'return', 'static', 'super', 'switch', 'this', 'throw',
  'true', 'True', 'try', 'typeof', 'undefined', 'var', 'void', 'while', 'with',
  'yield', 'print', 'console', 'self', 'fn', 'pub', 'struct', 'impl', 'match',
]);

function highlightCode(rawCode, lang) {
  const l = String(lang || '').toLowerCase();
  const isHashComment = ['py', 'python', 'bash', 'sh', 'shell', 'yaml', 'yml', 'toml', 'ruby'].includes(l);

  let out = '';
  let i = 0;
  const n = rawCode.length;

  while (i < n) {
    const ch = rawCode[i];
    const next = rawCode[i + 1];

    // Single-line comment // or #
    if ((ch === '/' && next === '/') || (isHashComment && ch === '#')) {
      let end = rawCode.indexOf('\n', i);
      if (end === -1) end = n;
      out += `<span class="tok-com">${escapeHtml(rawCode.slice(i, end))}</span>`;
      i = end;
      continue;
    }

    // Multi-line comment /* ... */
    if (ch === '/' && next === '*') {
      let end = rawCode.indexOf('*/', i + 2);
      end = end === -1 ? n : end + 2;
      out += `<span class="tok-com">${escapeHtml(rawCode.slice(i, end))}</span>`;
      i = end;
      continue;
    }

    // Strings: ", ', `
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      let j = i + 1;
      while (j < n) {
        if (rawCode[j] === '\\') {
          j += 2;
          continue;
        }
        if (rawCode[j] === quote) {
          j += 1;
          break;
        }
        j += 1;
      }
      out += `<span class="tok-str">${escapeHtml(rawCode.slice(i, j))}</span>`;
      i = j;
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_]/.test(rawCode[i - 1]))) {
      let j = i + 1;
      while (j < n && /[0-9._xXa-fA-F]/.test(rawCode[j])) j += 1;
      out += `<span class="tok-num">${escapeHtml(rawCode.slice(i, j))}</span>`;
      i = j;
      continue;
    }

    // Identifiers / keywords / function calls
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_]/.test(rawCode[j])) j += 1;
      const word = rawCode.slice(i, j);
      if (CODE_KEYWORDS.has(word)) {
        out += `<span class="tok-kw">${escapeHtml(word)}</span>`;
      } else if (rawCode[j] === '(') {
        out += `<span class="tok-fn">${escapeHtml(word)}</span>`;
      } else {
        out += escapeHtml(word);
      }
      i = j;
      continue;
    }

    out += escapeHtml(ch);
    i += 1;
  }

  return out;
}

function renderInline(escaped) {
  return escaped
    .replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
      const href = safeUrl(url);
      return `<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    })
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')
    .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
}

function splitTableRow(line) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function isTableSeparator(line) {
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

export function renderMarkdown(rawText) {
  const src = String(rawText || '').replace(/\r\n/g, '\n');

  // Extract fenced code blocks first so inner markdown isn't altered
  const codeBlocks = [];
  const placeholderText = src.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    const cleanCode = code.replace(/\n$/, '');
    codeBlocks.push({
      lang: escapeHtml(lang || 'text'),
      highlighted: highlightCode(cleanCode, lang),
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

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];

    const codeMatch = line.match(/^\u0000CODEBLOCK_(\d+)\u0000$/);
    if (codeMatch) {
      closeList();
      closeQuote();
      const blk = codeBlocks[Number(codeMatch[1])];
      html.push(
        `<div class="code-block"><div class="code-block-header"><span>${blk.lang}</span><button type="button" class="copy-code-btn" data-copy-code="${codeMatch[1]}">Copy</button></div><pre><code>${blk.highlighted}</code></pre></div>`
      );
      continue;
    }

    if (!line.trim()) {
      closeList();
      closeQuote();
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      closeList();
      closeQuote();
      html.push('<hr class="md-hr">');
      continue;
    }

    // GFM Table detection
    if (line.includes('|') && idx + 1 < lines.length && isTableSeparator(lines[idx + 1])) {
      closeList();
      closeQuote();
      const headers = splitTableRow(line);
      idx += 2;
      const rows = [];
      while (idx < lines.length && lines[idx].includes('|') && lines[idx].trim()) {
        rows.push(splitTableRow(lines[idx]));
        idx += 1;
      }
      idx -= 1;
      const thead = `<thead><tr>${headers.map((h) => `<th>${renderInline(escapeHtml(h))}</th>`).join('')}</tr></thead>`;
      const tbody = `<tbody>${rows
        .map((r) => `<tr>${headers.map((_, ci) => `<td>${renderInline(escapeHtml(r[ci] ?? ''))}</td>`).join('')}</tr>`)
        .join('')}</tbody>`;
      html.push(`<div class="table-wrap"><table class="md-table">${thead}${tbody}</table></div>`);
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
