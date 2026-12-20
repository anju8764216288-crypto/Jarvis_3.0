/**
 * J.A.R.V.I.S. 3.0 — Independent Offline Intelligence Router (Zero Cloud Keys)
 *
 * Dual independent offline brains:
 *   Mode A: Local Ollama Server (http://localhost:11434 or HTTPS tunnel)
 *   Mode B: In-Browser WebGPU / WASM Model (SmolLM2 via Transformers.js)
 *
 * Plus instant built-in local tools and Offline Knowledge Vault RAG excerpts.
 */
import { knowledgeDB } from './knowledge-db.js';
import { offlineFallbackReply, tryLocalTool } from './offline-engine.js';
import { detectMixedContent, streamOllamaChat } from './ollama.js';
import { WEBGPU_MODELS, webgpuLLM } from './webgpu-llm.js';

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

function buildOfflineRagReply(citations) {
  const header =
    citations.length === 1
      ? 'No AI engine is ready right now, so I searched your **Knowledge Vault** offline and found **1 matching passage**:'
      : `No AI engine is ready right now, so I searched your **Knowledge Vault** offline and found **${citations.length} matching passages**:`;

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

  const failureNotes = [];
  const selectedEngine = params.aiEngine === 'webgpu' ? 'webgpu' : 'ollama';

  // ---- Mode B: In-Browser WebGPU / WASM AI (SmolLM2) -------------------
  if (selectedEngine === 'webgpu') {
    const spec =
      WEBGPU_MODELS.find((m) => m.id === params.webgpuModel) || WEBGPU_MODELS[0];
    if (webgpuLLM.isReady()) {
      try {
        const deviceLabel = (webgpuLLM.device || 'cpu').toUpperCase();
        if (onStreamStart) {
          onStreamStart({
            tier: 'webgpu',
            tierLabel: `Browser AI (${deviceLabel})`,
            model: spec.label,
            citations,
          });
        }
        const result = await webgpuLLM.generate({
          messages: chatHistory.slice(-6), // keep context crisp for small local model
          systemPrompt: fullSystemPrompt,
          temperature: params.temperature,
          maxNewTokens: 320,
          signal,
          onToken,
        });
        if (onMetrics && result.metrics) onMetrics(result.metrics);
        return {
          text: result.text || '*(Empty response from Browser AI)*',
          tier: 'webgpu',
          tierLabel: `Browser AI (${deviceLabel})`,
          model: spec.label,
          citations,
          metrics: result.metrics,
        };
      } catch (err) {
        if (signal?.aborted) {
          return {
            text: '*(Generation stopped)*',
            tier: 'webgpu',
            tierLabel: 'Browser AI (Stopped)',
            model: spec.label,
            citations,
            metrics: null,
          };
        }
        failureNotes.push(`Browser AI error (${err.message})`);
      }
    } else if (webgpuLLM.status === 'loading') {
      failureNotes.push('Browser AI model is still downloading — try again once it reaches Ready.');
    } else {
      failureNotes.push('Browser AI model not downloaded yet — click Download Model in the composer bar or Parameters.');
    }
  }

  // ---- Mode A: Local Ollama Server -------------------------------------
  if (selectedEngine === 'ollama') {
    if (detectMixedContent(params.ollamaUrl)) {
      failureNotes.push(
        'Ollama blocked by HTTPS Mixed-Content rule. Use a secure HTTPS tunnel or switch to Browser AI.'
      );
    } else {
      try {
        if (onStreamStart) {
          onStreamStart({
            tier: 'ollama',
            tierLabel: 'Local Ollama',
            model: params.ollamaModel,
            citations,
          });
        }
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
  }

  // Secondary fallback: if Ollama was unreachable but Browser AI is already loaded, use it!
  if (selectedEngine === 'ollama' && webgpuLLM.isReady()) {
    const spec =
      WEBGPU_MODELS.find((m) => m.id === webgpuLLM.loadedModelId) || WEBGPU_MODELS[0];
    try {
      const deviceLabel = (webgpuLLM.device || 'cpu').toUpperCase();
      if (onStreamStart) {
        onStreamStart({
          tier: 'webgpu',
          tierLabel: `Browser AI (${deviceLabel})`,
          model: spec.label,
          citations,
        });
      }
      const result = await webgpuLLM.generate({
        messages: chatHistory.slice(-6),
        systemPrompt: fullSystemPrompt,
        temperature: params.temperature,
        maxNewTokens: 320,
        signal,
        onToken,
      });
      return {
        text: result.text || '*(Empty response from Browser AI)*',
        tier: 'webgpu',
        tierLabel: `Browser AI (${deviceLabel})`,
        model: spec.label,
        citations,
        metrics: result.metrics,
      };
    } catch {
      // fall through to offline RAG / fallback
    }
  }

  // Tier 3: Offline RAG Excerpt Search (never dead-end when documents match!)
  if (citations.length > 0) {
    return {
      text: buildOfflineRagReply(citations),
      tier: 'offline-rag',
      tierLabel: 'Offline Vault Search',
      model: 'Local Hybrid RAG',
      citations,
      metrics: null,
      notice: failureNotes.join(' · ') || null,
    };
  }

  // Tier 4: Calm independent offline guidance
  return {
    text: offlineFallbackReply(userText, selectedEngine),
    tier: 'offline-tool',
    tierLabel: 'Offline Mode',
    model: 'No Engine Active',
    citations: [],
    metrics: null,
    notice: failureNotes.join(' · ') || null,
  };
}
