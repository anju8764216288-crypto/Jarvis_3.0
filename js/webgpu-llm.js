/**
 * J.A.R.V.I.S. 3.0 — Client-side controller for the In-Browser WebGPU AI Worker.
 * Provides zero-server offline LLM inference with SmolLM2-135M / SmolLM2-360M.
 */

export const WEBGPU_MODELS = [
  {
    id: 'onnx-community/SmolLM2-135M-Instruct-ONNX',
    label: 'SmolLM2 135M (Fastest)',
    sizeLabel: '~90 MB',
    dtype: 'q4',
    note: 'Best for phones & instant offline chat',
  },
  {
    id: 'onnx-community/SmolLM2-360M-Instruct-ONNX',
    label: 'SmolLM2 360M (Smarter)',
    sizeLabel: '~220 MB',
    dtype: 'q4',
    note: 'Better reasoning & explanations',
  },
];

class WebGPULLMClient {
  constructor() {
    this.worker = null;
    this.status = 'idle'; // 'idle' | 'loading' | 'ready' | 'error'
    this.device = null;   // 'webgpu' | 'wasm'
    this.hasWebGPU = false;
    this.loadedModelId = null;
    this.lastError = null;
    this.listeners = new Set();
    this.pendingGen = null;
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _emit(detail = {}) {
    const state = {
      status: this.status,
      device: this.device,
      hasWebGPU: this.hasWebGPU,
      loadedModelId: this.loadedModelId,
      lastError: this.lastError,
      ...detail,
    };
    this.listeners.forEach((fn) => {
      try {
        fn(state);
      } catch (err) {
        console.error('[WebGPULLM] listener error:', err);
      }
    });
  }

  ensureWorker() {
    if (this.worker) return this.worker;
    this.worker = new Worker('./workers/llm-worker.js', { type: 'module' });
    this.worker.onmessage = (event) => this._handleMessage(event.data);
    this.worker.onerror = (err) => {
      this.status = 'error';
      this.lastError = err?.message || 'Browser AI worker crashed.';
      this._emit({ detail: this.lastError });
      if (this.pendingGen) {
        this.pendingGen.reject(new Error(this.lastError));
        this.pendingGen = null;
      }
    };
    return this.worker;
  }

  _handleMessage(msg) {
    if (!msg) return;
    if (msg.type === 'check-result') {
      this.hasWebGPU = Boolean(msg.hasWebGPU);
      if (msg.loaded) {
        this.status = 'ready';
        this.loadedModelId = msg.modelId;
        this.device = msg.device;
      }
      this._emit();
    } else if (msg.type === 'status') {
      this.status = msg.state || 'loading';
      this.device = msg.device || this.device;
      this._emit({ detail: msg.detail });
    } else if (msg.type === 'progress') {
      this._emit({
        progress: {
          status: msg.status,
          file: msg.file,
          percent: msg.percent,
          loaded: msg.loaded,
          total: msg.total,
        },
      });
    } else if (msg.type === 'ready') {
      this.status = 'ready';
      this.loadedModelId = msg.modelId;
      this.device = msg.device;
      this.lastError = null;
      this._emit({ detail: `${msg.modelId} ready (${(msg.device || 'cpu').toUpperCase()})` });
    } else if (msg.type === 'unloaded') {
      this.status = 'idle';
      this.loadedModelId = null;
      this.device = null;
      this._emit({ detail: 'Model unloaded from memory' });
    } else if (msg.type === 'token') {
      if (this.pendingGen && msg.requestId === this.pendingGen.requestId) {
        this.pendingGen.onToken?.(msg.chunk, msg.fullText);
      }
    } else if (msg.type === 'done') {
      if (this.pendingGen && msg.requestId === this.pendingGen.requestId) {
        const done = this.pendingGen;
        this.pendingGen = null;
        done.resolve({ text: msg.text, metrics: msg.metrics });
      }
    } else if (msg.type === 'error') {
      this.lastError = msg.message;
      if (this.pendingGen && (!msg.requestId || msg.requestId === this.pendingGen.requestId)) {
        const failed = this.pendingGen;
        this.pendingGen = null;
        failed.reject(new Error(msg.message));
      } else {
        this.status = 'error';
      }
      this._emit({ detail: msg.message });
    }
  }

  async detectHardware() {
    if (typeof navigator !== 'undefined' && navigator.gpu) {
      try {
        const adapter = await navigator.gpu.requestAdapter();
        this.hasWebGPU = Boolean(adapter);
      } catch {
        this.hasWebGPU = false;
      }
    } else {
      this.hasWebGPU = false;
    }
    this._emit();
    return this.hasWebGPU;
  }

  loadModel(modelId) {
    const spec = WEBGPU_MODELS.find((m) => m.id === modelId) || WEBGPU_MODELS[0];
    this.status = 'loading';
    this.lastError = null;
    this._emit({ detail: `Initializing ${spec.label}…` });
    this.ensureWorker().postMessage({
      type: 'load',
      modelId: spec.id,
      dtype: spec.dtype,
    });
  }

  unloadModel() {
    if (!this.worker) return;
    this.worker.postMessage({ type: 'unload' });
  }

  stop() {
    if (!this.worker) return;
    this.worker.postMessage({ type: 'stop' });
  }

  isReady() {
    return this.status === 'ready' && Boolean(this.loadedModelId);
  }

  generate({ messages, systemPrompt, temperature = 0.6, maxNewTokens = 320, signal, onToken }) {
    if (!this.isReady()) {
      return Promise.reject(new Error('In-browser AI model is not loaded yet.'));
    }
    if (this.pendingGen) {
      return Promise.reject(new Error('In-browser AI is already generating a reply.'));
    }

    const requestId = `wg_${Date.now().toString(36)}`;
    const payloadMessages = [];
    if (systemPrompt) payloadMessages.push({ role: 'system', content: systemPrompt });
    for (const m of messages) {
      payloadMessages.push({ role: m.role, content: m.content });
    }

    return new Promise((resolve, reject) => {
      this.pendingGen = { requestId, onToken, resolve, reject };
      if (signal) {
        if (signal.aborted) {
          this.stop();
          this.pendingGen = null;
          reject(new DOMException('Aborted', 'AbortError'));
          return;
        }
        signal.addEventListener(
          'abort',
          () => {
            this.stop();
            if (this.pendingGen?.requestId === requestId) {
              this.pendingGen = null;
              reject(new DOMException('Aborted', 'AbortError'));
            }
          },
          { once: true }
        );
      }
      this.ensureWorker().postMessage({
        type: 'generate',
        requestId,
        messages: payloadMessages,
        temperature,
        maxNewTokens,
      });
    });
  }
}

export const webgpuLLM = new WebGPULLMClient();
