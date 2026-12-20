/**
 * J.A.R.V.I.S. 3.0 — Local offline chunking, tokenization, lightweight
 * semantic feature-hashing embeddings (Float32Array), and hybrid scoring.
 *
 * Works 100% offline on desktop and low-RAM mobile browsers with zero model downloads.
 */
import { CHUNK_OVERLAP, CHUNK_SIZE, EMBED_DIM } from './config.js';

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

export function tokenize(text, { keepStopWords = false } = {}) {
  const cleaned = String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s.-]+/gu, ' ');
  const raw = cleaned.split(/\s+/).filter(Boolean);
  const tokens = [];
  for (const word of raw) {
    const t = word.replace(/^[.-]+|[.-]+$/g, '');
    if (t.length < 2 && !/^\d+$/.test(t)) continue;
    if (!keepStopWords && STOP_WORDS.has(t)) continue;
    tokens.push(simpleStem(t));
  }
  return tokens;
}

function fnv1a(str, seed = 2166136261) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

/**
 * Computes a deterministic L2-normalized dense Float32Array vector using signed
 * feature hashing over stemmed unigrams, bigrams, and character 3-grams.
 * Gives fast cosine similarity plus typo/morphology resilience offline.
 */
export function computeEmbedding(text, dim = EMBED_DIM) {
  const vec = new Float32Array(dim);
  const tokens = tokenize(text);
  if (tokens.length === 0) return vec;

  const addFeature = (feature, weight) => {
    const h = fnv1a(feature);
    const idx = h % dim;
    const sign = (h & 1) === 0 ? 1 : -1;
    vec[idx] += sign * weight;
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    addFeature(`u:${t}`, 1.0);
    // Word bigrams for phrase matching
    if (i < tokens.length - 1) {
      addFeature(`b:${t}_${tokens[i + 1]}`, 1.15);
    }
    // Character 3-grams for partial/fuzzy matching
    if (t.length >= 4) {
      const padded = `^${t}$`;
      for (let j = 0; j <= padded.length - 3; j += 1) {
        addFeature(`c:${padded.slice(j, j + 3)}`, 0.25);
      }
    }
  }

  // L2 normalize
  let sumSq = 0;
  for (let i = 0; i < dim; i += 1) sumSq += vec[i] * vec[i];
  if (sumSq > 0) {
    const inv = 1 / Math.sqrt(sumSq);
    for (let i = 0; i < dim; i += 1) vec[i] *= inv;
  }
  return vec;
}

export function cosineSimilarity(a, b) {
  if (!a || !b) return 0;
  const len = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < len; i += 1) dot += a[i] * b[i];
  return dot;
}

/**
 * Splits page text into ~500-char semantic chunks with 80-char overlap,
 * preferring paragraph or sentence boundaries.
 */
export function chunkText(text, chunkSize = CHUNK_SIZE, overlap = CHUNK_OVERLAP) {
  const normalized = String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!normalized) return [];
  if (normalized.length <= chunkSize) return [normalized];

  const chunks = [];
  let start = 0;
  const total = normalized.length;

  while (start < total) {
    let end = Math.min(total, start + chunkSize);

    if (end < total) {
      // Look back within the last 35% of the chunk for a clean boundary
      const lookbackStart = start + Math.floor(chunkSize * 0.65);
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

    const nextStart = Math.max(start + 1, end - overlap);
    start = nextStart;
  }

  return chunks;
}

/**
 * Computes hybrid cosine + BM25 lexical relevance score for a chunk.
 */
export function hybridScore(queryVec, queryTokens, queryRaw, chunk, avgDocLen, idfMap) {
  const vecScore = Math.max(0, cosineSimilarity(queryVec, chunk.embedding));
  const chunkTokens = Array.isArray(chunk.tokens) ? chunk.tokens : tokenize(chunk.text);
  const docLen = chunkTokens.length || 1;

  // Build term frequencies for this chunk
  const tfMap = new Map();
  for (const t of chunkTokens) tfMap.set(t, (tfMap.get(t) || 0) + 1);

  const k1 = 1.4;
  const b = 0.72;
  let bm25 = 0;
  const uniqueQ = [...new Set(queryTokens)];
  let matchedTerms = 0;

  for (const qt of uniqueQ) {
    const tf = tfMap.get(qt) || 0;
    if (tf > 0) matchedTerms += 1;
    const idf = idfMap.get(qt) || 0.5;
    const denom = tf + k1 * (1 - b + (b * docLen) / (avgDocLen || 1));
    bm25 += idf * ((tf * (k1 + 1)) / denom);
  }

  const coverage = uniqueQ.length > 0 ? matchedTerms / uniqueQ.length : 0;
  const normalizedBm25 = bm25 / (bm25 + 2.5);

  // Subtle boost for exact substring phrase match
  const rawLower = String(queryRaw || '').toLowerCase().trim();
  const phraseBoost =
    rawLower.length >= 4 && chunk.text.toLowerCase().includes(rawLower) ? 0.18 : 0;

  return vecScore * 0.42 + normalizedBm25 * 0.36 + coverage * 0.22 + phraseBoost;
}
