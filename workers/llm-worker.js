/* eslint-disable no-restricted-globals */
/**
 * J.A.R.V.I.S. 3.0 — In-Browser WebGPU / WASM LLM Worker (SmolLM2).
 *
 * Uses @huggingface/transformers v3 loaded as an ES module inside this dedicated
 * Web Worker so model downloads and token generation never block the UI thread.
 * Downloaded model weights are cached persistently by the browser Cache API,
 * enabling 100% offline inference after the initial one-time download.
 */

const TRANSFORMERS_CDN = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3';

let pipelineFn = null;
let generator = null;
let loadedModelId = null;
let activeDevice = null;
let stopRequested = false;

async function ensureTransformers() {
  if (pipelineFn) return pipelineFn;
  const mod = await import(TRANSFORMERS_CDN);
  // Persist model weights inside the browser Cache API for offline reuse
  if (mod.env) {
    mod.env.allowLocalModels = false;
    mod.env.useBrowserCache = true;
  }
  pipelineFn = mod.pipeline;
  return pipelineFn;
}

async function detectWebGPU() {
  if (typeof navigator === 'undefined' || !navigator.gpu) return false;
  try {
    const adapter = await navigator.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

async function loadModel({ modelId, dtype }) {
  const hasWebGPU = await detectWebGPU();
  const device = hasWebGPU ? 'webgpu' : 'wasm';
  const resolvedDtype = dtype || (hasWebGPU ? 'q4f16' : 'q4');

  self.postMessage({
    type: 'status',
    state: 'loading',
    device,
    modelId,
    detail: `Loading ${modelId} (${device.toUpperCase()})…`,
  });

  const pipeline = await ensureTransformers();

  // Reuse if already loaded
  if (generator && loadedModelId === modelId) {
    self.postMessage({
      type: 'ready',
      modelId,
      device: activeDevice || device,
    });
    return;
  }

  // Dispose previous pipeline to free GPU/RAM
  if (generator && typeof generator.dispose === 'function') {
    try {
      await generator.dispose();
    } catch {
      // ignore dispose errors
    }
  }
  generator = null;

  const progressCallback = (info) => {
    if (!info) return;
    const pct = typeof info.progress === 'number' ? Math.round(info.progress) : null;
    self.postMessage({
      type: 'progress',
      status: info.status || 'downloading',
      file: info.file || '',
      percent: pct,
      loaded: info.loaded || 0,
      total: info.total || 0,
    });
  };

  try {
    generator = await pipeline('text-generation', modelId, {
      device,
      dtype: resolvedDtype,
      progress_callback: progressCallback,
    });
    activeDevice = device;
  } catch (err) {
    // Graceful fallback from WebGPU to WASM if WebGPU shader init fails
    if (device === 'webgpu') {
      self.postMessage({
        type: 'status',
        state: 'loading',
        device: 'wasm',
        modelId,
        detail: 'WebGPU unavailable for this model — switching to CPU/WASM…',
      });
      generator = await pipeline('text-generation', modelId, {
        device: 'wasm',
        dtype: 'q4',
        progress_callback: progressCallback,
      });
      activeDevice = 'wasm';
    } else {
      throw err;
    }
  }

  loadedModelId = modelId;
  self.postMessage({
    type: 'ready',
    modelId,
    device: activeDevice,
  });
}

async function generate({ requestId, messages, temperature = 0.6, maxNewTokens = 320 }) {
  if (!generator) {
    throw new Error('Browser AI model is not loaded yet.');
  }
  stopRequested = false;

  const startedAt = performance.now();
  let fullText = '';
  let tokenCount = 0;

  // Use TextStreamer from transformers if available, otherwise emit final output
  let streamer;
  try {
    const mod = await import(TRANSFORMERS_CDN);
    if (mod.TextStreamer) {
      streamer = new mod.TextStreamer(generator.tokenizer, {
        skip_prompt: true,
        skip_special_tokens: true,
        callback_function: (chunk) => {
          if (stopRequested) return;
          if (!chunk) return;
          tokenCount += 1;
          fullText += chunk;
          self.postMessage({
            type: 'token',
            requestId,
            chunk,
            fullText,
          });
        },
      });
    }
  } catch {
    streamer = undefined;
  }

  const output = await generator(messages, {
    max_new_tokens: Number(maxNewTokens) || 320,
    temperature: Math.max(0.05, Number(temperature) || 0.6),
    do_sample: Number(temperature) > 0.05,
    repetition_penalty: 1.08,
    streamer,
  });

  if (!fullText) {
    const generated = output?.[0]?.generated_text;
    if (Array.isArray(generated)) {
      const last = generated[generated.length - 1];
      fullText = typeof last?.content === 'string' ? last.content : String(last || '');
    } else if (typeof generated === 'string') {
      fullText = generated;
    }
    if (fullText) {
      self.postMessage({ type: 'token', requestId, chunk: fullText, fullText });
    }
  }

  const totalMs = Math.round(performance.now() - startedAt);
  const tokPerSec =
    tokenCount > 0 && totalMs > 0
      ? Number((tokenCount / (totalMs / 1000)).toFixed(1))
      : null;

  self.postMessage({
    type: 'done',
    requestId,
    text: fullText.trim(),
    metrics: {
      totalMs,
      evalCount: tokenCount,
      tokPerSec,
      device: activeDevice,
    },
  });
}

self.onmessage = async (event) => {
  const { type, ...payload } = event.data || {};
  try {
    if (type === 'check') {
      const hasWebGPU = await detectWebGPU();
      self.postMessage({
        type: 'check-result',
        hasWebGPU,
        loaded: Boolean(generator),
        modelId: loadedModelId,
        device: activeDevice,
      });
    } else if (type === 'load') {
      await loadModel(payload);
    } else if (type === 'generate') {
      await generate(payload);
    } else if (type === 'stop') {
      stopRequested = true;
    } else if (type === 'unload') {
      if (generator && typeof generator.dispose === 'function') {
        await generator.dispose();
      }
      generator = null;
      loadedModelId = null;
      activeDevice = null;
      self.postMessage({ type: 'unloaded' });
    }
  } catch (err) {
    self.postMessage({
      type: 'error',
      requestId: payload.requestId || null,
      message: err?.message || 'In-browser AI error.',
    });
  }
};
