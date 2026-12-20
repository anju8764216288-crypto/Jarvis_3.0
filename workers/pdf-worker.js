/* eslint-disable no-restricted-globals */
/**
 * J.A.R.V.I.S. 3.0 — Background Web Worker for offline semantic chunking,
 * tokenization, and 384-dim Float32Array embedding.
 *
 * Receives either:
 *   - { documentId, fileName, pages: [{ pageNumber, text }] } (from PDF.js native worker)
 *   - { documentId, fileName, buffer } (for .txt / .md / .csv / .json)
 *
 * Avoids nested Workers so it works identically on desktop Chrome/Edge/Firefox and iOS Safari.
 */

const CHUNK_SIZE = 500;
const CHUNK_OVERLAP = 80;
const EMBED_DIM = 384;

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'else', 'when', 'where',
  'what', 'which', 'who', 'whom', 'whose', 'why', 'how', 'is', 'am', 'are',
  'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does',
  'did', 'will', 'would', 'shall', 'should', 'can', 'could', 'may', 'might',
  'must', 'to', 'of', 'in', 'on', 'at', 'by', 'for', 'with', 'about', 'into',
  'from', 'as', 'that', 'this', 'these', 'those', 'it', 'its', 'my', 'your',
  'our', 'their', 'me', 'you', 'we', 'they', 'he', 'she', 'him', 'her', 'us',
  'them', 'so', 'no', 'not', 'very', 'just', 'also', 'than', 'too', 'only',
]);

function simpleStem(word) {
  let w = word;
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 5 && w.endsWith('tion')) w = w.slice(0, -4) + 't';
  else if (w.length > 4 && w.endsWith('ment')) w = w.slice(0, -4);
  else if (w.length > 4 && w.endsWith('ness')) w = w.slice(0, -4);
  else if (w.length > 4 && w.endsWith('ies')) w = w.slice(0, -3) + 'y';
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('es')) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  return w;
}

function tokenize(text) {
  const cleaned = String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s.-]+/gu, ' ');
  const raw = cleaned.split(/\s+/).filter(Boolean);
  const tokens = [];
  for (const word of raw) {
    const t = word.replace(/^[.-]+|[.-]+$/g, '');
    if (t.length < 2 && !/^\d+$/.test(t)) continue;
    if (STOP_WORDS.has(t)) continue;
    tokens.push(simpleStem(t));
  }
  return tokens;
}

function fnv1a(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function computeEmbedding(text) {
  const vec = new Float32Array(EMBED_DIM);
  const tokens = tokenize(text);
  if (tokens.length === 0) return vec;

  const addFeature = (feature, weight) => {
    const h = fnv1a(feature);
    const idx = h % EMBED_DIM;
    const sign = (h & 1) === 0 ? 1 : -1;
    vec[idx] += sign * weight;
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    addFeature(`u:${t}`, 1.0);
    if (i < tokens.length - 1) addFeature(`b:${t}_${tokens[i + 1]}`, 1.15);
    if (t.length >= 4) {
      const padded = `^${t}$`;
      for (let j = 0; j <= padded.length - 3; j += 1) {
        addFeature(`c:${padded.slice(j, j + 3)}`, 0.25);
      }
    }
  }

  let sumSq = 0;
  for (let i = 0; i < EMBED_DIM; i += 1) sumSq += vec[i] * vec[i];
  if (sumSq > 0) {
    const inv = 1 / Math.sqrt(sumSq);
    for (let i = 0; i < EMBED_DIM; i += 1) vec[i] *= inv;
  }
  return vec;
}

function chunkText(text) {
  const normalized = String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!normalized) return [];
  if (normalized.length <= CHUNK_SIZE) return [normalized];

  const chunks = [];
  let start = 0;
  const total = normalized.length;

  while (start < total) {
    let end = Math.min(total, start + CHUNK_SIZE);
    if (end < total) {
      const lookbackStart = start + Math.floor(CHUNK_SIZE * 0.65);
      const slice = normalized.slice(lookbackStart, end);
      const paraIdx = slice.lastIndexOf('\n\n');
      const sentMatch = [...slice.matchAll(/[.!?]\s+/g)].pop();
      const spaceIdx = slice.lastIndexOf(' ');
      if (paraIdx !== -1) end = lookbackStart + paraIdx + 2;
      else if (sentMatch) end = lookbackStart + sentMatch.index + sentMatch[0].length;
      else if (spaceIdx !== -1) end = lookbackStart + spaceIdx + 1;
    }
    const piece = normalized.slice(start, end).trim();
    if (piece.length >= 20) chunks.push(piece);
    if (end >= total) break;
    start = Math.max(start + 1, end - CHUNK_OVERLAP);
  }
  return chunks;
}

self.onmessage = (event) => {
  const { documentId, fileName, sourceType, pageCount, pages, buffer } = event.data || {};
  try {
    let rawPages = pages;
    let resolvedType = sourceType || 'pdf';
    let resolvedPageCount = pageCount || 1;

    if (!Array.isArray(rawPages)) {
      resolvedType = 'text';
      const decoder = new TextDecoder('utf-8', { fatal: false });
      const text = decoder.decode(buffer);
      if (!text.trim()) throw new Error('This document appears to be empty.');
      rawPages = [{ pageNumber: null, text }];
      resolvedPageCount = 1;
    }

    self.postMessage({
      type: 'progress',
      documentId,
      stage: 'chunking',
      percent: 68,
      detail: 'Chunking extracted text…',
      pageCount: resolvedPageCount,
    });

    const rawChunks = [];
    for (const p of rawPages) {
      const pieces = chunkText(p.text);
      for (const text of pieces) {
        rawChunks.push({ pageNumber: p.pageNumber ?? null, text });
      }
    }

    if (rawChunks.length === 0) {
      throw new Error('No readable text could be extracted from this document.');
    }

    const chunks = [];
    for (let i = 0; i < rawChunks.length; i += 1) {
      const item = rawChunks[i];
      chunks.push({
        id: `${documentId}_c${i}`,
        documentId,
        sourceType: resolvedType,
        sourceLabel: fileName,
        pageNumber: item.pageNumber,
        text: item.text,
        tokens: tokenize(item.text),
        embedding: computeEmbedding(item.text),
      });
      if (i % 15 === 0 || i === rawChunks.length - 1) {
        const pct = 70 + Math.round(((i + 1) / rawChunks.length) * 28);
        self.postMessage({
          type: 'progress',
          documentId,
          stage: 'embedding',
          percent: pct,
          detail: `Indexing chunk ${i + 1} of ${rawChunks.length}`,
          pageCount: resolvedPageCount,
        });
      }
    }

    self.postMessage({
      type: 'done',
      documentId,
      pageCount: resolvedPageCount,
      chunks,
    });
  } catch (err) {
    self.postMessage({
      type: 'error',
      documentId,
      message: err?.message || 'Failed to index document.',
    });
  }
};
