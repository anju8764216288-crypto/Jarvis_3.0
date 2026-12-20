/**
 * J.A.R.V.I.S. 3.0 — Multi-Layer Intelligence Router (Zero Dead-End Guarantee)
 *
 * Tier 1: Local Ollama (streaming, zero quota)
 * Tier 2: Cloud Multi-Provider Failover Proxy (if configured)
 * Tier 3: Local Offline RAG Excerpt Search (cited PDF + Notes + Memory passages)
 * Tier 4: Local Offline Tool Engine (math, units, timers, notes, courses)
 */
import { normalizeUrl } from './config.js';
import { knowledgeDB } from './knowledge-db.js';
import { offlineFallbackReply, tryLocalTool } from './offline-engine.js';
import { detectMixedContent, streamOllamaChat } from './ollama.js';

function formatRagContext(passages) {
  if (!passages || passages.length === 0) return '';
  const blocks = passages.map((p, idx) => {
    const loc = p.pageNumber ? `${p.sourceLabel}, page ${p.pageNumber}` : p.sourceLabel;
    return `[Source ${idx + 1}: ${loc}]\n${p.text}`;
  });
  return (
    'Use the following excerpts from the user\'s local Knowledge Vault when relevant. ' +
    'Cite sources naturally like [Source 1]. If they do not contain the answer, say so clearly.\n\n' +
    blocks.join('\n\n')
  );
}

function toCitations(passages) {
  return (passages || []).map((p, idx) => ({
    index: idx + 1,
    documentId: p.documentId,
    sourceType: p.sourceType,
    sourceLabel: p.sourceLabel,
    pageNumber: p.pageNumber,
    score: Number((p.score || 0).toFixed(3)),
    excerpt: p.text.slice(0, 320),
  }));
}

async function callCloudProxy({ proxyUrl, messages, systemPrompt, model, temperature, signal }) {
  const endpoint = normalizeUrl(proxyUrl);
  if (!endpoint) throw new Error('Cloud proxy not configured.');
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messages,
      systemPrompt,
      model,
      temperature: Number(temperature),
    }),
    signal,
  });
  if (!res.ok) {
    throw new Error(`Cloud proxy returned HTTP ${res.status}`);
  }
  const data = await res.json();
  const reply = data.reply || data.response || data.content || '';
  if (!reply) throw new Error('Cloud proxy returned an empty reply.');
  return {
    text: reply,
    model: data.model || data.provider || 'Cloud Failover',
  };
}

function buildOfflineRagReply(query, citations) {
  const header =
    citations.length === 1
      ? 'No LLM is connected right now, so I searched your **Knowledge Vault** offline and found **1 matching passage**:'
      : `No LLM is connected right now, so I searched your **Knowledge Vault** offline and found **${citations.length} matching passages**:`;

  const items = citations.map((c) => {
    const loc = c.pageNumber ? `${c.sourceLabel} · p. ${c.pageNumber}` : c.sourceLabel;
    const scorePct = Math.min(99, Math.round(c.score * 100));
    return `> ${c.excerpt.replace(/\n+/g, ' ')}\n> — *${loc} · ${scorePct}% match*`;
  });

  return `${header}\n\n${items.join('\n\n')}`;
}

export async function routePrompt({
  userText,
  history,
  useVault,
  store,
  signal,
  onStreamStart,
  onToken,
  onMetrics,
}) {
  const params = store.parameters;

  // Instant deterministic local tools (math, units, timers, notes, courses, clock)
  const toolHit = tryLocalTool(userText, store);
  if (toolHit) {
    return {
      text: toolHit.reply,
      tier: 'offline-tool',
      tierLabel: toolHit.tierLabel,
      model: 'Built-in Local Engine',
      citations: [],
      metrics: null,
    };
  }

  // Retrieve Knowledge Vault excerpts if toggled on
  let retrieved = [];
  let citations = [];
  if (useVault) {
    try {
      retrieved = await knowledgeDB.search(userText, {
        topK: Number(params.topK) || 4,
        minScore: 0.09,
      });
      citations = toCitations(retrieved);
    } catch (err) {
      console.warn('[Router] Knowledge Vault search failed:', err);
    }
  }

  const ragContext = formatRagContext(retrieved);
  const fullSystemPrompt = [params.systemPrompt, ragContext].filter(Boolean).join('\n\n');

  // Keep last 12 turns for context efficiency
  const chatHistory = history
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .slice(-12)
    .map((m) => ({ role: m.role, content: m.content }));

  // Build ordered inference attempts according to routingPriority
  const attempts = [];
  if (params.routingPriority === 'ollama-first') {
    attempts.push('ollama');
    if (params.cloudProxyUrl) attempts.push('cloud');
  } else if (params.routingPriority === 'cloud-first') {
    if (params.cloudProxyUrl) attempts.push('cloud');
    attempts.push('ollama');
  }
  // 'offline-only' intentionally skips remote LLM calls

  const failureNotes = [];

  for (const target of attempts) {
    if (signal?.aborted) {
      return {
        text: 'Generation cancelled.',
        tier: 'cancelled',
        tierLabel: 'Cancelled',
        model: null,
        citations,
        metrics: null,
      };
    }

    if (target === 'ollama') {
      if (detectMixedContent(params.ollamaUrl)) {
        failureNotes.push('Ollama blocked by browser Mixed-Content rule (use HTTPS tunnel on phone).');
        continue;
      }
      try {
        if (onStreamStart) onStreamStart({ tier: 'ollama', tierLabel: 'Local Ollama', model: params.ollamaModel, citations });
        const result = await streamOllamaChat({
          url: params.ollamaUrl,
          model: params.ollamaModel,
          messages: chatHistory,
          systemPrompt: fullSystemPrompt,
          temperature: params.temperature,
          numCtx: params.numCtx,
          timeoutMs: params.ollamaTimeoutMs,
          signal,
          onToken,
          onMetrics,
        });
        return {
          text: result.text || '*(Empty response from Ollama)*',
          tier: 'ollama',
          tierLabel: 'Local Ollama',
          model: params.ollamaModel,
          citations,
          metrics: result.metrics,
        };
      } catch (err) {
        if (signal?.aborted) {
          return {
            text: '*(Generation stopped)*',
            tier: 'ollama',
            tierLabel: 'Local Ollama (Stopped)',
            model: params.ollamaModel,
            citations,
            metrics: null,
          };
        }
        failureNotes.push(`Ollama unreachable (${err.message})`);
      }
    }

    if (target === 'cloud' && params.cloudProxyUrl) {
      try {
        const result = await callCloudProxy({
          proxyUrl: params.cloudProxyUrl,
          messages: chatHistory,
          systemPrompt: fullSystemPrompt,
          model: params.ollamaModel,
          temperature: params.temperature,
          signal,
        });
        return {
          text: result.text,
          tier: 'cloud',
          tierLabel: 'Cloud Failover',
          model: result.model,
          citations,
          metrics: null,
        };
      } catch (err) {
        failureNotes.push(`Cloud proxy unavailable (${err.message})`);
      }
    }
  }

  // Tier 3: Offline RAG Excerpt Search (never dead-end when documents match!)
  if (citations.length > 0) {
    return {
      text: buildOfflineRagReply(userText, citations),
      tier: 'offline-rag',
      tierLabel: 'Offline Vault Search',
      model: 'Local Hybrid RAG',
      citations,
      metrics: null,
      notice: failureNotes.join(' · ') || null,
    };
  }

  // Tier 4: Calm Offline Guidance
  return {
    text: offlineFallbackReply(userText),
    tier: 'offline-tool',
    tierLabel: 'Local Offline Mode',
    model: 'No LLM Connected',
    citations: [],
    metrics: null,
    notice: failureNotes.join(' · ') || null,
  };
}
