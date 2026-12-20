/**
 * J.A.R.V.I.S. 3.0 — Direct browser-to-Ollama engine with live streaming,
 * model discovery, Mixed-Content diagnostics, and CORS remediation guidance.
 */
import { normalizeUrl } from './config.js';

export function isLocalHostname(hostname) {
  const h = String(hostname || '').toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1';
}

export function detectMixedContent(targetUrl) {
  if (typeof window === 'undefined') return false;
  const pageProto = window.location.protocol;
  if (pageProto !== 'https:') return false;
  try {
    const parsed = new URL(normalizeUrl(targetUrl));
    if (parsed.protocol === 'http:' && !isLocalHostname(parsed.hostname)) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function buildRemediation({ kind, url }) {
  if (kind === 'mixed-content') {
    return {
      title: 'Blocked by Browser Mixed-Content Rule',
      summary:
        'This page is served over HTTPS, so mobile browsers block direct HTTP calls to a home LAN IP (e.g. http://192.168.x.x:11434).',
      steps: [
        'Recommended for phone: run `tailscale serve 11434` (Tailscale HTTPS) or `cloudflared tunnel --url http://localhost:11434` on your PC, then paste the `https://` URL here.',
        'On the same PC as Ollama: use `http://localhost:11434` directly.',
        'Away from PC: switch to Offline-Only mode — PDF search, notes, math, and courses keep working with zero errors.',
      ],
    };
  }
  if (kind === 'cors-or-unreachable') {
    const origin =
      typeof window !== 'undefined' && window.location.origin
        ? window.location.origin
        : '*';
    return {
      title: 'Cannot Reach Ollama Endpoint',
      summary: `No valid response from ${url}. Ollama may be stopped or blocking cross-origin requests from ${origin}.`,
      steps: [
        `Start Ollama with CORS enabled — Windows PowerShell: \`$env:OLLAMA_ORIGINS="${origin},*"; ollama serve\``,
        `macOS / Linux: \`OLLAMA_ORIGINS="${origin},*" ollama serve\``,
        'Verify at least one model is pulled: `ollama pull llama3.2:3b`',
      ],
    };
  }
  return {
    title: 'Ollama Request Timed Out',
    summary: `Timed out waiting for ${url}. The model may still be loading into RAM/VRAM.`,
    steps: [
      'Try a smaller model like `llama3.2:3b` or increase Request Timeout in Parameters.',
      'Confirm Ollama responds locally at `http://localhost:11434/api/tags`.',
    ],
  };
}

export async function testOllamaConnection(rawUrl, timeoutMs = 8000) {
  const url = normalizeUrl(rawUrl);
  if (!url) {
    return {
      ok: false,
      kind: 'invalid-url',
      error: 'Enter an Ollama URL (for example http://localhost:11434).',
      models: [],
    };
  }

  if (detectMixedContent(url)) {
    return {
      ok: false,
      kind: 'mixed-content',
      error: 'HTTPS page cannot call an insecure http:// LAN address.',
      remediation: buildRemediation({ kind: 'mixed-content', url }),
      models: [],
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(timeoutMs, 15000));
  const started = performance.now();

  try {
    const res = await fetch(`${url}/api/tags`, {
      method: 'GET',
      signal: controller.signal,
    });
    const latencyMs = Math.round(performance.now() - started);

    if (!res.ok) {
      return {
        ok: false,
        kind: 'http-error',
        error: `Ollama returned HTTP ${res.status}.`,
        remediation: buildRemediation({ kind: 'cors-or-unreachable', url }),
        models: [],
        latencyMs,
      };
    }

    const data = await res.json();
    const models = Array.isArray(data?.models)
      ? data.models.map((m) => ({
          name: m.name || m.model,
          size: m.size || 0,
          parameterSize: m.details?.parameter_size || '',
          quantization: m.details?.quantization_level || '',
          family: m.details?.family || '',
        }))
      : [];

    return {
      ok: true,
      url,
      latencyMs,
      models,
    };
  } catch (err) {
    const isAbort = err?.name === 'AbortError';
    const kind = isAbort ? 'timeout' : 'cors-or-unreachable';
    return {
      ok: false,
      kind,
      error: isAbort
        ? 'Connection timed out.'
        : 'Connection failed (Ollama stopped, unreachable, or CORS blocked).',
      remediation: buildRemediation({ kind, url }),
      models: [],
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function streamOllamaChat({
  url: rawUrl,
  model,
  messages,
  systemPrompt,
  temperature = 0.7,
  numCtx = 4096,
  timeoutMs = 45000,
  signal,
  onToken,
  onMetrics,
}) {
  const url = normalizeUrl(rawUrl);
  if (!url) throw new Error('Ollama URL is not configured.');
  if (!model) throw new Error('No Ollama model selected.');
  if (detectMixedContent(url)) {
    throw new Error('Blocked by Mixed-Content rule: HTTPS page cannot reach http:// LAN IP.');
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', () => controller.abort(), { once: true });
  }

  const payloadMessages = [];
  if (systemPrompt) payloadMessages.push({ role: 'system', content: systemPrompt });
  for (const m of messages) {
    payloadMessages.push({ role: m.role, content: m.content });
  }

  const startedAt = performance.now();
  let firstTokenAt = null;
  let fullText = '';
  let evalCount = 0;
  let evalDurationNs = 0;

  try {
    const res = await fetch(`${url}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: payloadMessages,
        stream: true,
        options: {
          temperature: Number(temperature),
          num_ctx: Number(numCtx),
        },
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      let detail = '';
      try {
        const errJson = await res.json();
        detail = errJson?.error || '';
      } catch {
        // ignore parse failure
      }
      throw new Error(detail || `Ollama returned HTTP ${res.status}`);
    }

    if (!res.body) {
      const data = await res.json();
      fullText = data?.message?.content || '';
      if (onToken && fullText) onToken(fullText, fullText);
      return { text: fullText, metrics: { latencyMs: Math.round(performance.now() - startedAt) } };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let newlineIdx;
      while ((newlineIdx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newlineIdx).trim();
        buffer = buffer.slice(newlineIdx + 1);
        if (!line) continue;
        try {
          const parsed = JSON.parse(line);
          if (parsed.error) throw new Error(parsed.error);
          const chunk = parsed?.message?.content || '';
          if (chunk) {
            if (firstTokenAt === null) firstTokenAt = performance.now();
            fullText += chunk;
            if (onToken) onToken(chunk, fullText);
          }
          if (parsed.done) {
            evalCount = parsed.eval_count || 0;
            evalDurationNs = parsed.eval_duration || 0;
          }
        } catch (err) {
          if (err?.message && !err.message.includes('JSON')) throw err;
        }
      }
    }

    const totalMs = Math.round(performance.now() - startedAt);
    const ttftMs = firstTokenAt ? Math.round(firstTokenAt - startedAt) : totalMs;
    const tokPerSec =
      evalCount > 0 && evalDurationNs > 0
        ? Number((evalCount / (evalDurationNs / 1e9)).toFixed(1))
        : null;

    const metrics = { totalMs, ttftMs, evalCount, tokPerSec };
    if (onMetrics) onMetrics(metrics);
    return { text: fullText, metrics };
  } finally {
    clearTimeout(timeoutId);
  }
}
