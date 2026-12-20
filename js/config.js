/**
 * J.A.R.V.I.S. 3.0 — Configuration defaults and shared utilities.
 */

export const STORAGE_KEYS = {
  parameters: 'jarvis3_parameters',
  sessions: 'jarvis3_sessions',
  activeSessionId: 'jarvis3_active_session',
  notes: 'jarvis3_notes',
  tasks: 'jarvis3_tasks',
  memories: 'jarvis3_memories',
  courses: 'jarvis3_courses',
  legacyMessages: 'jarvis3_messages',
};

export const KNOWLEDGE_DB_NAME = 'jarvis_knowledge_v1';
export const KNOWLEDGE_DB_VERSION = 1;

export const DEFAULT_PARAMETERS = {
  ollamaUrl: 'http://localhost:11434',
  ollamaModel: 'llama3.2:3b',
  ollamaTimeoutMs: 45000,
  temperature: 0.7,
  numCtx: 4096,
  topK: 4,
  useKnowledgeVaultByDefault: true,
  routingPriority: 'ollama-first', // 'ollama-first' | 'cloud-first' | 'offline-only'
  cloudProxyUrl: '',               // Optional '/api/chat' or full HTTPS endpoint
  systemPrompt:
    'You are J.A.R.V.I.S. 3.0, a calm, precise, helpful personal AI assistant. Give clear, concise, well-structured answers. When reference excerpts from the user\'s Knowledge Vault are provided, ground your answer strictly in them and cite the source label and page number inline.',
  voiceLang: 'en-IN',
  autoSpeak: false,
  assistantName: 'J.A.R.V.I.S.',
  userName: 'Boss',
};

export const SUGGESTED_MODELS = [
  { id: 'llama3.2:3b', label: 'Llama 3.2 (3B)', note: 'Fast everyday chat' },
  { id: 'qwen2.5:7b', label: 'Qwen 2.5 (7B)', note: 'Strong reasoning & coding' },
  { id: 'deepseek-r1:7b', label: 'DeepSeek-R1 (7B)', note: 'Step-by-step reasoning' },
  { id: 'gemma3:4b', label: 'Gemma 3 (4B)', note: 'Balanced speed & quality' },
];

export const MAX_UPLOAD_BYTES = 35 * 1024 * 1024; // 35 MB safety limit for browser RAM
export const CHUNK_SIZE = 500;
export const CHUNK_OVERLAP = 80;
export const EMBED_DIM = 384;

export function createId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val < 10 && idx > 0 ? val.toFixed(1) : Math.round(val)} ${units[idx]}`;
}

export function formatTime(isoOrMs) {
  const date = isoOrMs ? new Date(isoOrMs) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatDateTime(isoOrMs) {
  const date = isoOrMs ? new Date(isoOrMs) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function normalizeUrl(url) {
  const trimmed = String(url || '').trim();
  if (!trimmed) return '';
  return trimmed.replace(/\/+$/, '');
}
