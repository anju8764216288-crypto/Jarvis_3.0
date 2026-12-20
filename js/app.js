/**
 * J.A.R.V.I.S. 3.0 — Main Application Controller (Zero-build ES Module PWA).
 */
import {
  MAX_UPLOAD_BYTES,
  SUGGESTED_MODELS,
  escapeHtml,
  formatBytes,
  formatDateTime,
  formatTime,
} from './config.js';
import {
  exportCourseMarkdown,
  exportSessionMarkdown,
  exportVaultMarkdown,
} from './export.js';
import { knowledgeDB } from './knowledge-db.js';
import { highlightTerms, renderMarkdown } from './markdown.js';
import { generateOfflineCourse } from './offline-engine.js';
import { detectMixedContent, testOllamaConnection } from './ollama.js';
import { routePrompt } from './router.js';
import { store } from './store.js';
import { WEBGPU_MODELS, webgpuLLM } from './webgpu-llm.js';
import {
  createVoiceRecognizer,
  isVoiceInputSupported,
  setSpeakingCallbacks,
  speakText,
  stopSpeaking,
} from './voice.js';

const VIEW_META = {
  command: { title: 'Command', meta: 'Independent Offline AI · Ollama or Browser WebGPU' },
  vault: { title: 'Knowledge Vault', meta: 'IndexedDB offline PDF & notes vector store' },
  notes: { title: 'Notes & Tasks', meta: 'Auto-synced with Knowledge Vault' },
  courses: { title: 'Course Studio', meta: 'Offline 6-module roadmap generator' },
  memory: { title: 'Memory Bank', meta: 'Local-only persistent preferences & facts' },
  parameters: { title: 'AI Engines & Settings', meta: 'Zero API keys · Ollama + Browser WebGPU' },
};

const SUGGESTION_CARDS = [
  {
    title: 'Explain quantum computing',
    sub: 'Clear analogies & key principles',
    prompt: 'Explain quantum computing in simple terms with a comparison table vs classical computers.',
  },
  {
    title: 'Write a Python script',
    sub: 'Clean, commented code you can copy',
    prompt: 'Write a clean Python script that organizes files in a folder by extension.',
  },
  {
    title: 'Summarize my notes',
    sub: 'Pull key takeaways offline',
    prompt: 'read my notes',
  },
  {
    title: 'Create a Robotics course',
    sub: '6-module offline study roadmap',
    prompt: 'create a course on Robotics Engineering',
  },
];

let historySearchQuery = '';

let currentView = 'command';
let isGenerating = false;
let activeAbortController = null;
let deferredInstallPrompt = null;
let activeRecognizer = null;
let pdfWorker = null;
let cachedDocs = [];
let availableModels = [];

// ---- Helpers -----------------------------------------------------------
const $ = (id) => document.getElementById(id);

function showToast(message, type = 'info') {
  const container = $('toastContainer');
  if (!container) return;
  while (container.children.length >= 2) {
    container.firstElementChild?.remove();
  }
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 220);
  }, 3000);
}

function openModal(title, bodyHtml, { sheet = false } = {}) {
  const backdrop = $('modalBackdrop');
  $('modalTitle').textContent = title;
  $('modalBody').innerHTML = bodyHtml;
  backdrop.classList.toggle('sheet-mode', sheet);
  backdrop.classList.add('open');
}

function closeModal() {
  $('modalBackdrop').classList.remove('open', 'sheet-mode');
}

function isIosSafari() {
  const ua = window.navigator.userAgent;
  const ios = /iPad|iPhone|iPod/.test(ua);
  const webkit = /WebKit/.test(ua) && !/CriOS|FxiOS/.test(ua);
  return ios && webkit && !window.matchMedia('(display-mode: standalone)').matches;
}

function copyToClipboard(text, msg = 'Copied to clipboard') {
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(
      () => showToast(msg, 'success'),
      () => showToast('Copy unavailable in this context', 'error')
    );
  }
}

// ---- Navigation --------------------------------------------------------
function switchView(viewName) {
  if (!VIEW_META[viewName]) return;
  currentView = viewName;
  document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
  $(`view-${viewName}`)?.classList.add('active');

  document.querySelectorAll('.nav-item, .mobile-nav-item[data-view]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });

  $('topbarTitle').textContent = VIEW_META[viewName].title;
  $('topbarMeta').textContent = VIEW_META[viewName].meta;

  if (history.replaceState) {
    history.replaceState(null, '', `#${viewName}`);
  }
  if (viewName === 'vault') refreshVaultView();
  if (viewName === 'notes') renderNotesAndTasks();
  if (viewName === 'courses') renderCourses();
  if (viewName === 'memory') renderMemories();
  if (viewName === 'parameters') renderParametersForm();
}

// ---- Status Indicators & Engine Switcher -------------------------------
function setActiveEngine(engine) {
  const next = engine === 'webgpu' ? 'webgpu' : 'ollama';
  store.updateParameters({ aiEngine: next });
  document.querySelectorAll('[data-engine]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.engine === next);
  });
  document.querySelectorAll('[data-select-engine]').forEach((card) => {
    card.classList.toggle('active', card.dataset.selectEngine === next);
  });
  updateWebGPUBanner();
  updateStatusIndicators();
}

function updateWebGPUBanner(state = null) {
  const banner = $('webgpuBanner');
  if (!banner) return;
  const isWebGPUSelected = store.parameters.aiEngine === 'webgpu';
  const status = state?.status || webgpuLLM.status;
  const detail = state?.detail;
  const progress = state?.progress;

  // Sync top/composer switcher buttons
  document.querySelectorAll('[data-engine]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.engine === store.parameters.aiEngine);
  });
  document.querySelectorAll('[data-select-engine]').forEach((card) => {
    card.classList.toggle('active', card.dataset.selectEngine === store.parameters.aiEngine);
  });

  // Update Parameters view hardware badge & buttons
  const hwBadge = $('webgpuHwBadge');
  if (hwBadge) {
    hwBadge.textContent = webgpuLLM.hasWebGPU
      ? 'WebGPU supported (GPU accelerated)'
      : 'WebGPU unavailable · WASM CPU fallback';
  }
  const btnLoad = $('btnLoadWebGPU');
  const btnUnload = $('btnUnloadWebGPU');
  if (btnLoad) {
    btnLoad.disabled = status === 'loading';
    btnLoad.textContent = status === 'ready' ? 'Reload Model' : status === 'loading' ? 'Loading…' : 'Download & Load';
  }
  if (btnUnload) {
    btnUnload.disabled = status !== 'ready';
  }

  // Parameters progress bar
  const paramProg = $('webgpuParamProgress');
  if (paramProg) {
    if (status === 'loading') {
      paramProg.hidden = false;
      if (progress?.percent !== null && progress?.percent !== undefined) {
        $('webgpuParamFill').style.width = `${progress.percent}%`;
        $('webgpuParamPercent').textContent = `${progress.percent}%`;
      }
      $('webgpuParamDetail').textContent =
        detail || (progress?.file ? `Downloading ${progress.file}` : 'Loading model weights…');
    } else {
      paramProg.hidden = true;
    }
  }

  // Command composer banner: show only when Browser AI is selected and not ready yet
  if (!isWebGPUSelected || status === 'ready') {
    banner.hidden = true;
    return;
  }
  banner.hidden = false;
  const quickBtn = $('btnQuickLoadWebGPU');
  const barWrap = $('webgpuBannerProgressWrap');
  const barFill = $('webgpuBannerProgress');
  const barText = $('webgpuBannerText');

  if (status === 'loading') {
    quickBtn.disabled = true;
    quickBtn.textContent = 'Loading…';
    barWrap.hidden = false;
    if (progress?.percent !== null && progress?.percent !== undefined) {
      barFill.style.width = `${progress.percent}%`;
      barText.textContent = detail || `Downloading Browser AI… ${progress.percent}%`;
    } else {
      barText.textContent = detail || 'Downloading Browser AI model weights…';
    }
  } else if (status === 'error') {
    quickBtn.disabled = false;
    quickBtn.textContent = 'Retry';
    barWrap.hidden = true;
    barText.textContent = `Browser AI error: ${webgpuLLM.lastError || 'failed to load model'}`;
  } else {
    const spec =
      WEBGPU_MODELS.find((m) => m.id === store.parameters.webgpuModel) || WEBGPU_MODELS[0];
    quickBtn.disabled = false;
    quickBtn.textContent = `Load (${spec.sizeLabel})`;
    barWrap.hidden = true;
    barText.textContent = `${spec.label} — runs 100% offline inside this tab after one-time download.`;
  }
}

function updateStatusIndicators() {
  const params = store.parameters;
  const online = navigator.onLine;
  const dot = $('railStatusDot');
  const text = $('railStatusText');
  const cDot = $('composerDot');
  const cText = $('composerStatusText');
  const railModel = $('railModelText');

  let stateClass = '';
  let label = 'Local Offline Engine';

  if (params.aiEngine === 'webgpu') {
    const spec =
      WEBGPU_MODELS.find((m) => m.id === params.webgpuModel) || WEBGPU_MODELS[0];
    railModel.textContent = `browser-ai · ${spec.label}`;
    if (webgpuLLM.isReady()) {
      stateClass = 'ready';
      label = `Browser AI Ready · ${(webgpuLLM.device || 'cpu').toUpperCase()}`;
    } else if (webgpuLLM.status === 'loading') {
      stateClass = 'cyan';
      label = 'Downloading Browser AI…';
    } else if (webgpuLLM.status === 'error') {
      stateClass = 'error';
      label = 'Browser AI Error · Check Settings';
    } else {
      stateClass = '';
      label = 'Browser AI · Not Loaded Yet';
    }
  } else {
    railModel.textContent = `ollama · ${params.ollamaModel || 'no model'}`;
    if (store.lastOllamaStatus?.ok) {
      stateClass = 'ready';
      label = `Ollama Connected · ${params.ollamaModel}`;
    } else if (!online) {
      stateClass = '';
      label = 'Offline · Vault & Tools Active';
    } else if (detectMixedContent(params.ollamaUrl)) {
      stateClass = '';
      label = 'HTTPS Tunnel Needed · Try Browser AI';
    } else if (store.lastOllamaStatus && !store.lastOllamaStatus.ok) {
      stateClass = '';
      label = 'Ollama Offline · Try Browser AI';
    } else {
      stateClass = 'cyan';
      label = 'Ollama Mode · Local Fallback';
    }
  }

  dot.className = `status-dot ${stateClass}`;
  text.textContent = label;
  cDot.className = `status-dot ${stateClass}`;
  cText.textContent = label;
  const isWarn =
    (params.aiEngine === 'ollama' && !store.lastOllamaStatus?.ok) ||
    (params.aiEngine === 'webgpu' && !webgpuLLM.isReady() && webgpuLLM.status !== 'loading');
  $('composerStatus').classList.toggle('warning', isWarn);
}

function updateNavCounts() {
  const pdfCount = cachedDocs.filter((d) => d.sourceType === 'pdf' || d.sourceType === 'text').length;
  $('navCountVault').textContent = String(pdfCount);
  $('navCountNotes').textContent = String(store.notes.length + store.tasks.filter((t) => !t.done).length);
  $('navCountCourses').textContent = String(store.courses.length);
  $('navCountMemory').textContent = String(store.memories.length);
}

// ---- Command (Chat) Workspace ------------------------------------------
function getGreeting() {
  const hr = new Date().getHours();
  if (hr < 12) return 'Good morning';
  if (hr < 17) return 'Good afternoon';
  return 'Good evening';
}

function getDateGroup(iso) {
  const d = new Date(iso || Date.now());
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startThat = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startToday - startThat) / 86400000);
  if (diffDays <= 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays <= 7) return 'Previous 7 Days';
  return 'Older';
}

function closeMobileSidebar() {
  document.querySelector('.app-shell')?.classList.remove('mobile-sidebar-open');
  const bd = $('sidebarBackdrop');
  if (bd) bd.hidden = true;
}

function toggleSidebar() {
  const shell = document.querySelector('.app-shell');
  if (!shell) return;
  if (window.innerWidth <= 767) {
    const willOpen = !shell.classList.contains('mobile-sidebar-open');
    shell.classList.toggle('mobile-sidebar-open', willOpen);
    const bd = $('sidebarBackdrop');
    if (bd) bd.hidden = !willOpen;
  } else {
    shell.classList.toggle('sidebar-collapsed');
  }
}

function renderSessions() {
  const container = $('chatHistoryList');
  if (!container) return;
  const activeId = store.activeSessionId;
  const q = historySearchQuery.trim().toLowerCase();

  const filtered = store.sessions.filter((s) => {
    if (!q) return true;
    if ((s.title || '').toLowerCase().includes(q)) return true;
    return (s.messages || []).some((m) => (m.content || '').toLowerCase().includes(q));
  });

  if (filtered.length === 0) {
    container.innerHTML = `<div class="meta-line" style="padding:14px 8px;text-align:center;">No matching chats</div>`;
    return;
  }

  const groupOrder = ['Today', 'Yesterday', 'Previous 7 Days', 'Older'];
  const groups = new Map(groupOrder.map((g) => [g, []]));
  for (const s of filtered) {
    const g = getDateGroup(s.updatedAt || s.createdAt);
    groups.get(g).push(s);
  }

  let html = '';
  for (const label of groupOrder) {
    const items = groups.get(label);
    if (!items || items.length === 0) continue;
    html += `<div class="history-group-label">${label}</div>`;
    for (const s of items) {
      const isActive = s.id === activeId && currentView === 'command';
      html += `
        <div class="history-item ${isActive ? 'active' : ''}" data-session-id="${escapeHtml(s.id)}" role="button" tabindex="0">
          <span class="history-item-title">${escapeHtml(s.title)}</span>
          <span class="history-actions">
            <button type="button" class="history-act-btn" data-rename-session="${escapeHtml(s.id)}" title="Rename chat" aria-label="Rename chat">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
            </button>
            <button type="button" class="history-act-btn danger" data-delete-session="${escapeHtml(s.id)}" title="Delete chat" aria-label="Delete chat">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>
            </button>
          </span>
        </div>`;
    }
  }

  container.innerHTML = html;

  container.querySelectorAll('[data-session-id]').forEach((row) => {
    row.addEventListener('click', (e) => {
      if (e.target.closest('.history-act-btn')) return;
      store.selectSession(row.dataset.sessionId);
      switchView('command');
      closeMobileSidebar();
      renderSessions();
      renderMessages();
    });
  });

  container.querySelectorAll('[data-rename-session]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.dataset.renameSession;
      const session = store.sessions.find((s) => s.id === id);
      if (!session) return;
      openModal(
        'Rename Chat',
        `<div style="display:flex;flex-direction:column;gap:12px;">
          <input type="text" id="renameSessionInput" class="input" value="${escapeHtml(session.title)}" maxlength="80">
          <div style="display:flex;justify-content:flex-end;gap:8px;">
            <button type="button" class="btn" id="btnCancelRename">Cancel</button>
            <button type="button" class="btn btn-primary" id="btnConfirmRename">Save</button>
          </div>
        </div>`
      );
      const inp = $('renameSessionInput');
      inp.focus();
      inp.select();
      const doSave = () => {
        const val = inp.value.trim();
        if (val) {
          store.renameSession(id, val);
          renderSessions();
          showToast('Chat renamed', 'success');
        }
        closeModal();
      };
      $('btnCancelRename').addEventListener('click', closeModal);
      $('btnConfirmRename').addEventListener('click', doSave);
      inp.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') doSave();
      });
    });
  });

  container.querySelectorAll('[data-delete-session]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      store.deleteSession(btn.dataset.deleteSession);
      renderSessions();
      renderMessages();
      showToast('Chat deleted');
    });
  });
}

function buildMessageElement(msg, streaming = false) {
  const wrapper = document.createElement('div');
  const tierClass = msg.tier ? `tier-${msg.tier}` : '';
  wrapper.className = `msg msg-${msg.role} ${tierClass}`;
  wrapper.dataset.msgId = msg.id;

  const metaParts = [];
  if (msg.role === 'user') {
    metaParts.push('You', formatTime(msg.createdAt));
  } else {
    metaParts.push('J.A.R.V.I.S.');
    if (msg.tierLabel) metaParts.push(msg.tierLabel);
    if (msg.model && msg.model !== msg.tierLabel) metaParts.push(msg.model);
    if (msg.metrics?.tokPerSec) metaParts.push(`${msg.metrics.tokPerSec} tok/s`);
    metaParts.push(formatTime(msg.createdAt));
  }

  const contentHtml =
    msg.role === 'user'
      ? `<p>${escapeHtml(msg.content).replace(/\n/g, '<br>')}</p>`
      : renderMarkdown(msg.content);

  let citationsHtml = '';
  if (msg.role === 'assistant' && Array.isArray(msg.citations) && msg.citations.length > 0) {
    citationsHtml = `<div class="citations-row">${msg.citations
      .map((c, idx) => {
        const loc = c.pageNumber ? `${c.sourceLabel} · p. ${c.pageNumber}` : c.sourceLabel;
        return `<button type="button" class="citation-link" data-cite-msg="${escapeHtml(msg.id)}" data-cite-idx="${idx}">[${c.index}] ${escapeHtml(loc)}</button>`;
      })
      .join('')}</div>`;
  }

  const actionsHtml =
    msg.role === 'assistant' && !streaming
      ? `<div class="msg-actions">
          <button type="button" class="msg-action-btn" data-copy-msg="${escapeHtml(msg.id)}">Copy</button>
          <button type="button" class="msg-action-btn" data-speak-msg="${escapeHtml(msg.id)}">Speak</button>
        </div>`
      : '';

  wrapper.innerHTML = `
    <div class="msg-meta">${escapeHtml(metaParts.join(' · '))}</div>
    <div class="msg-bubble ${streaming ? 'streaming-cursor' : ''}">${contentHtml}</div>
    ${citationsHtml}
    ${actionsHtml}
  `;

  return wrapper;
}

function renderMessages() {
  const list = $('messagesList');
  const session = store.getActiveSession();
  list.innerHTML = '';

  const hasUserMsg = session.messages.some((m) => m.role === 'user');
  if (!hasUserMsg) {
    const hero = document.createElement('div');
    hero.className = 'welcome-hero';
    hero.innerHTML = `
      <div class="welcome-badge" aria-hidden="true">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9">
          <circle cx="12" cy="12" r="8"/>
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>
          <path d="M12 8l4 4-4 4-4-4z" fill="currentColor" stroke="none"/>
        </svg>
      </div>
      <h2>${getGreeting()}, ${escapeHtml(store.parameters.userName || 'Boss')}</h2>
      <p>Your independent offline AI studio — zero API keys. Pick a prompt below or start typing.</p>
      <div class="suggestion-grid">
        ${SUGGESTION_CARDS.map(
          (c) => `<button type="button" class="suggestion-card" data-quick="${escapeHtml(c.prompt)}">
            <strong>${escapeHtml(c.title)}</strong>
            <span>${escapeHtml(c.sub)}</span>
          </button>`
        ).join('')}
      </div>
    `;
    hero.querySelectorAll('[data-quick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        $('composerInput').value = btn.dataset.quick;
        handleSendMessage();
      });
    });
    list.appendChild(hero);
    return;
  }

  for (const m of session.messages) {
    list.appendChild(buildMessageElement(m));
  }

  scrollMessagesToBottom();
}

function scrollMessagesToBottom() {
  const scroller = $('messagesScroll');
  scroller.scrollTop = scroller.scrollHeight;
}

function updateSendButtonState() {
  const btn = $('btnSend');
  if (isGenerating) {
    btn.className = 'composer-btn stop';
    btn.title = 'Stop generating';
    btn.setAttribute('aria-label', 'Stop generating');
    btn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>`;
  } else {
    btn.className = 'composer-btn send';
    btn.title = 'Send message';
    btn.setAttribute('aria-label', 'Send message');
    btn.innerHTML = `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>`;
  }
}

async function handleSendMessage() {
  if (isGenerating) {
    activeAbortController?.abort();
    return;
  }

  const input = $('composerInput');
  const text = input.value.trim();
  if (!text) return;

  input.value = '';
  input.style.height = 'auto';
  stopSpeaking();

  store.addMessage({ role: 'user', content: text });
  renderSessions();
  renderMessages();

  const useVault = $('toggleVaultRag').checked;
  const session = store.getActiveSession();

  // Create placeholder assistant message for streaming
  const pendingMsg = store.addMessage({
    role: 'assistant',
    content: 'Thinking…',
    tier: 'offline-tool',
    tierLabel: 'Routing',
  });
  const pendingEl = buildMessageElement(pendingMsg, true);
  $('messagesList').appendChild(pendingEl);
  scrollMessagesToBottom();

  isGenerating = true;
  activeAbortController = new AbortController();
  updateSendButtonState();

  try {
    let streamedStarted = false;
    const result = await routePrompt({
      userText: text,
      history: session.messages.slice(0, -1),
      useVault,
      store,
      signal: activeAbortController.signal,
      onStreamStart: ({ tier, tierLabel, model, citations }) => {
        store.updateMessage(pendingMsg.id, { tier, tierLabel, model, citations, content: '' }, false);
        pendingEl.className = `msg msg-assistant tier-${tier}`;
        pendingEl.querySelector('.msg-meta').textContent = `J.A.R.V.I.S. · ${tierLabel} · ${model}`;
      },
      onToken: (_, fullText) => {
        streamedStarted = true;
        store.updateMessage(pendingMsg.id, { content: fullText }, false);
        const bubble = pendingEl.querySelector('.msg-bubble');
        bubble.innerHTML = renderMarkdown(fullText);
        bubble.classList.add('streaming-cursor');
        scrollMessagesToBottom();
      },
    });

    store.updateMessage(
      pendingMsg.id,
      {
        content: result.text,
        tier: result.tier,
        tierLabel: result.tierLabel,
        model: result.model,
        citations: result.citations || [],
        metrics: result.metrics || null,
      },
      true
    );

    if (result.tier === 'ollama' && !activeAbortController.signal.aborted) {
      store.lastOllamaStatus = { ok: true };
      updateStatusIndicators();
    } else if (result.notice && streamedStarted === false) {
      showToast(result.notice.split(' · ')[0], 'info');
    }

    renderMessages();
    updateNavCounts();

    if (store.parameters.autoSpeak && result.text) {
      speakText(result.text, store.parameters.voiceLang, {
        rate: store.parameters.voiceRate,
        pitch: store.parameters.voicePitch,
      });
    }
  } catch (err) {
    store.updateMessage(
      pendingMsg.id,
      {
        content: `Something went wrong while processing that request: ${err.message}`,
        tier: 'offline-tool',
        tierLabel: 'Error',
      },
      true
    );
    renderMessages();
  } finally {
    isGenerating = false;
    activeAbortController = null;
    updateSendButtonState();
    input.focus();
  }
}

function handleMessageListClick(e) {
  const citeBtn = e.target.closest('[data-cite-msg]');
  if (citeBtn) {
    const session = store.getActiveSession();
    const msg = session.messages.find((m) => m.id === citeBtn.dataset.citeMsg);
    const citation = msg?.citations?.[Number(citeBtn.dataset.citeIdx)];
    if (citation) {
      const loc = citation.pageNumber
        ? `${citation.sourceLabel} · Page ${citation.pageNumber}`
        : citation.sourceLabel;
      const pct = Math.min(99, Math.round((citation.score || 0) * 100));
      openModal(
        `Source [${citation.index}] · ${loc}`,
        `<p class="meta-line" style="margin-bottom:10px;">Type: ${escapeHtml(citation.sourceType)} · Match relevance: ${pct}%</p>
         <div class="panel" style="background:var(--surface-deep);white-space:pre-wrap;line-height:1.6;">${escapeHtml(citation.excerpt)}</div>`
      );
    }
    return;
  }

  const copyMsgBtn = e.target.closest('[data-copy-msg]');
  if (copyMsgBtn) {
    const msg = store.getActiveSession().messages.find((m) => m.id === copyMsgBtn.dataset.copyMsg);
    if (msg) copyToClipboard(msg.content, 'Reply copied');
    return;
  }

  const speakMsgBtn = e.target.closest('[data-speak-msg]');
  if (speakMsgBtn) {
    const msg = store.getActiveSession().messages.find((m) => m.id === speakMsgBtn.dataset.speakMsg);
    if (msg) {
      speakText(msg.content, store.parameters.voiceLang, {
        rate: store.parameters.voiceRate,
        pitch: store.parameters.voicePitch,
      });
    }
    return;
  }

  const copyCodeBtn = e.target.closest('.copy-code-btn');
  if (copyCodeBtn) {
    const codeText = copyCodeBtn.closest('.code-block')?.querySelector('pre code')?.textContent || '';
    copyToClipboard(codeText, 'Code copied');
    const orig = copyCodeBtn.textContent;
    copyCodeBtn.textContent = 'Copied!';
    setTimeout(() => {
      copyCodeBtn.textContent = orig;
    }, 1500);
  }
}

// ---- Live Timers -------------------------------------------------------
function renderTimers() {
  const strip = $('timerStrip');
  const now = Date.now();
  const remainingTimers = [];

  for (const t of store.timers) {
    const leftSec = Math.ceil((t.endsAt - now) / 1000);
    if (leftSec <= 0) {
      showToast(`Timer finished: ${t.label}`, 'success');
      if (store.parameters.autoSpeak) speakText(`Timer finished: ${t.label}`, store.parameters.voiceLang);
      continue;
    }
    remainingTimers.push({ ...t, leftSec });
  }

  if (remainingTimers.length !== store.timers.length) {
    store.timers = remainingTimers.map(({ leftSec, ...rest }) => rest);
  }

  strip.innerHTML = remainingTimers
    .map((t) => {
      const h = Math.floor(t.leftSec / 3600);
      const m = Math.floor((t.leftSec % 3600) / 60);
      const s = t.leftSec % 60;
      const clock =
        h > 0
          ? `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
          : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
      return `<div class="timer-chip"><span>${escapeHtml(t.label)}</span><span class="mono">${clock}</span><button type="button" data-cancel-timer="${escapeHtml(t.id)}" aria-label="Cancel timer">×</button></div>`;
    })
    .join('');

  strip.querySelectorAll('[data-cancel-timer]').forEach((btn) => {
    btn.addEventListener('click', () => {
      store.removeTimer(btn.dataset.cancelTimer);
      renderTimers();
    });
  });
}

// ---- Knowledge Vault (PDF Worker + IndexedDB) --------------------------
function ensurePdfWorker() {
  if (!pdfWorker) {
    pdfWorker = new Worker('./workers/pdf-worker.js');
  }
  return pdfWorker;
}

async function refreshVaultView() {
  try {
    cachedDocs = await knowledgeDB.listDocuments();
    const stats = await knowledgeDB.getStats();
    $('statPdfs').textContent = String(stats.pdfCount);
    $('statChunks').textContent = String(stats.totalChunks);
    $('statNotesSynced').textContent = String(stats.noteCount + stats.memoryCount);
    $('statVaultSize').textContent = formatBytes(stats.totalBytes);
    renderVaultDocs();
    updateNavCounts();
  } catch (err) {
    console.error('[Vault] Failed to refresh:', err);
  }
}

function renderVaultDocs() {
  const list = $('vaultDocsList');
  const fileDocs = cachedDocs.filter((d) => d.sourceType === 'pdf' || d.sourceType === 'text');
  if (fileDocs.length === 0) {
    list.innerHTML = `<div class="empty-state"><strong>No documents indexed yet</strong>Upload a PDF, TXT, or Markdown file above to search and cite it offline.</div>`;
    return;
  }

  list.innerHTML = fileDocs
    .map((doc) => {
      const statusText =
        doc.status === 'ready'
          ? 'ready'
          : doc.status === 'error'
          ? 'error'
          : 'indexing…';
      return `
        <div class="item-row">
          <div class="item-main">
            <div class="item-title">${escapeHtml(doc.name)}</div>
            <div class="meta-line">${doc.pageCount || 1} page(s) · ${doc.chunkCount || 0} chunks · ${formatBytes(doc.fileSizeBytes)} · ${statusText} · ${formatDateTime(doc.createdAt)}</div>
            ${doc.error ? `<div style="color:#FCA5A5;font-size:12px;margin-top:4px;">${escapeHtml(doc.error)}</div>` : ''}
          </div>
          <div class="item-actions">
            <button type="button" class="btn btn-sm" data-inspect-doc="${escapeHtml(doc.id)}">Chunks</button>
            <button type="button" class="btn btn-danger btn-sm" data-delete-doc="${escapeHtml(doc.id)}">Delete</button>
          </div>
        </div>`;
    })
    .join('');

  list.querySelectorAll('[data-inspect-doc]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const doc = cachedDocs.find((d) => d.id === btn.dataset.inspectDoc);
      const chunks = await knowledgeDB.getChunksByDocument(btn.dataset.inspectDoc);
      const previewHtml = chunks
        .slice(0, 20)
        .map(
          (c, i) => `
          <div class="search-result-card">
            <div class="meta-line">Chunk #${i + 1}${c.pageNumber ? ` · Page ${c.pageNumber}` : ''}</div>
            <div style="font-size:13px;margin-top:4px;white-space:pre-wrap;">${escapeHtml(c.text)}</div>
          </div>`
        )
        .join('');
      openModal(
        `Chunk Inspector · ${doc?.name || 'Document'}`,
        `<p class="meta-line">Showing ${Math.min(20, chunks.length)} of ${chunks.length} indexed chunks stored locally in IndexedDB.</p>${previewHtml || '<p style="margin-top:10px;color:var(--muted);">No chunks found.</p>'}`
      );
    });
  });

  list.querySelectorAll('[data-delete-doc]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await knowledgeDB.deleteDocument(btn.dataset.deleteDoc);
      showToast('Document removed from Vault');
      await refreshVaultView();
    });
  });
}

function indexFile(file) {
  return new Promise(async (resolve) => {
    if (!file) return resolve();
    if (file.size > MAX_UPLOAD_BYTES) {
      showToast(`${file.name} exceeds the 35 MB browser limit`, 'error');
      return resolve();
    }
    const lower = file.name.toLowerCase();
    const supported =
      file.type === 'application/pdf' ||
      lower.endsWith('.pdf') ||
      lower.endsWith('.txt') ||
      lower.endsWith('.md') ||
      lower.endsWith('.csv') ||
      lower.endsWith('.json');
    if (!supported) {
      showToast(`Unsupported file type: ${file.name}`, 'error');
      return resolve();
    }

    const doc = await knowledgeDB.createEmptyPdfRecord(file);
    await knowledgeDB.saveDocumentWithChunks(doc, []);
    await refreshVaultView();

    const progressArea = $('vaultProgressArea');
    const progId = `prog_${doc.id}`;
    const card = document.createElement('div');
    card.id = progId;
    card.style.marginTop = '12px';
    card.innerHTML = `
      <div class="meta-line" style="display:flex;justify-content:space-between;">
        <span>${escapeHtml(file.name)}</span>
        <span data-stage>Reading file… 0%</span>
      </div>
      <div class="progress-track"><div class="progress-fill" style="width:4%"></div></div>
    `;
    progressArea.appendChild(card);

    let buffer;
    try {
      buffer = await file.arrayBuffer();
    } catch (err) {
      showToast(`Could not read ${file.name}`, 'error');
      card.remove();
      return resolve();
    }

    const isPdf = file.type === 'application/pdf' || lower.endsWith('.pdf');
    let payload;
    let transfer = [];

    if (isPdf) {
      try {
        const stageEl = card.querySelector('[data-stage]');
        const fillEl = card.querySelector('.progress-fill');
        if (stageEl) stageEl.textContent = 'Extracting PDF pages… 5%';
        if (fillEl) fillEl.style.width = '5%';

        const pdfjsLib = window.pdfjsLib;
        if (!pdfjsLib) {
          throw new Error('Offline PDF parser (PDF.js) is still loading. Please try again.');
        }
        pdfjsLib.GlobalWorkerOptions.workerSrc = './vendor/pdfjs/pdf.worker.min.js';

        const loadingTask = pdfjsLib.getDocument({
          data: new Uint8Array(buffer),
          disableAutoFetch: true,
          disableStream: true,
          isEvalSupported: false,
        });
        const pdf = await loadingTask.promise;
        const totalPages = pdf.numPages;
        const pages = [];

        for (let pageNum = 1; pageNum <= totalPages; pageNum += 1) {
          const page = await pdf.getPage(pageNum);
          const content = await page.getTextContent();
          const text = content.items
            .map((item) => (item.str || '') + (item.hasEOL ? '\n' : ' '))
            .join('')
            .replace(/[ \t]+/g, ' ')
            .replace(/\n{3,}/g, '\n\n')
            .trim();
          if (text.length > 0) pages.push({ pageNumber: pageNum, text });
          const pct = 8 + Math.round((pageNum / totalPages) * 56);
          if (stageEl) stageEl.textContent = `Extracting page ${pageNum} of ${totalPages} · ${pct}%`;
          if (fillEl) fillEl.style.width = `${pct}%`;
        }

        if (pages.length === 0) {
          throw new Error(
            'No selectable text found in this PDF. Scanned image PDFs require OCR.'
          );
        }

        payload = {
          documentId: doc.id,
          fileName: file.name,
          sourceType: 'pdf',
          pageCount: totalPages,
          pages,
        };
      } catch (err) {
        const errDoc = { ...doc, status: 'error', error: err?.message || 'PDF extraction failed.' };
        await knowledgeDB.saveDocumentWithChunks(errDoc, []);
        card.remove();
        showToast(errDoc.error, 'error');
        await refreshVaultView();
        return resolve();
      }
    } else {
      payload = {
        documentId: doc.id,
        fileName: file.name,
        sourceType: 'text',
        buffer,
      };
      transfer = [buffer];
    }

    const worker = ensurePdfWorker();
    const onMessage = async (event) => {
      const msg = event.data;
      if (!msg || msg.documentId !== doc.id) return;

      if (msg.type === 'progress') {
        const stageEl = card.querySelector('[data-stage]');
        const fillEl = card.querySelector('.progress-fill');
        if (stageEl) stageEl.textContent = `${msg.detail} · ${msg.percent}%`;
        if (fillEl) fillEl.style.width = `${msg.percent}%`;
      } else if (msg.type === 'done') {
        worker.removeEventListener('message', onMessage);
        const readyDoc = {
          ...doc,
          pageCount: msg.pageCount,
          chunkCount: msg.chunks.length,
          status: 'ready',
        };
        await knowledgeDB.saveDocumentWithChunks(readyDoc, msg.chunks);
        card.remove();
        showToast(`Indexed ${file.name} (${msg.pageCount}p · ${msg.chunks.length} chunks)`, 'success');
        await refreshVaultView();
        resolve();
      } else if (msg.type === 'error') {
        worker.removeEventListener('message', onMessage);
        const errDoc = { ...doc, status: 'error', error: msg.message };
        await knowledgeDB.saveDocumentWithChunks(errDoc, []);
        card.remove();
        showToast(msg.message, 'error');
        await refreshVaultView();
        resolve();
      }
    };

    worker.addEventListener('message', onMessage);
    worker.postMessage(payload, transfer);
  });
}

async function handleVaultSearch() {
  const query = $('vaultSearchInput').value.trim();
  const out = $('vaultSearchResults');
  if (!query) {
    out.innerHTML = '';
    return;
  }
  const results = await knowledgeDB.search(query, { topK: 6, minScore: 0.06 });
  if (results.length === 0) {
    out.innerHTML = `<p class="meta-line" style="margin-top:12px;">No matching passages found for "${escapeHtml(query)}".</p>`;
    return;
  }
  out.innerHTML = results
    .map((r) => {
      const loc = r.pageNumber ? `${r.sourceLabel} · p. ${r.pageNumber}` : r.sourceLabel;
      const pct = Math.min(99, Math.round(r.score * 100));
      return `
        <div class="search-result-card">
          <div class="meta-line">${escapeHtml(loc)} · ${r.sourceType} · ${pct}% match</div>
          <div style="font-size:13.5px;margin-top:6px;line-height:1.55;">${highlightTerms(r.text, query)}</div>
        </div>`;
    })
    .join('');
}

// ---- Notes & Tasks -----------------------------------------------------
function renderNotesAndTasks() {
  const notesEl = $('notesList');
  if (store.notes.length === 0) {
    notesEl.innerHTML = `<div class="empty-state"><strong>No notes saved yet</strong>Notes you save here are indexed automatically into Knowledge Vault.</div>`;
  } else {
    notesEl.innerHTML = store.notes
      .map(
        (n) => `
        <div class="item-row" style="align-items:flex-start;">
          <div class="item-main">
            <div class="item-title">${escapeHtml(n.title)}</div>
            <div class="meta-line">${escapeHtml(n.tag || 'General')} · ${formatDateTime(n.updatedAt || n.createdAt)}</div>
            <div class="item-body">${escapeHtml(n.content)}</div>
          </div>
          <div class="item-actions">
            <button type="button" class="btn btn-danger btn-sm" data-delete-note="${escapeHtml(n.id)}">Delete</button>
          </div>
        </div>`
      )
      .join('');
    notesEl.querySelectorAll('[data-delete-note]').forEach((btn) => {
      btn.addEventListener('click', () => {
        store.deleteNote(btn.dataset.deleteNote);
        showToast('Note deleted');
      });
    });
  }

  const tasksEl = $('tasksList');
  if (store.tasks.length === 0) {
    tasksEl.innerHTML = `<div class="empty-state"><strong>No tasks queued</strong>Add a quick reminder above or say "remind me to…".</div>`;
  } else {
    tasksEl.innerHTML = store.tasks
      .map(
        (t) => `
        <div class="task-row ${t.done ? 'done' : ''}">
          <input type="checkbox" ${t.done ? 'checked' : ''} data-toggle-task="${escapeHtml(t.id)}" aria-label="Toggle task">
          <span class="task-text">${escapeHtml(t.text)}${t.due ? ` <span class="meta-line">· due ${escapeHtml(t.due)}</span>` : ''}</span>
          <button type="button" class="icon-btn" data-delete-task="${escapeHtml(t.id)}" aria-label="Delete task" style="width:30px;height:30px;">×</button>
        </div>`
      )
      .join('');
    tasksEl.querySelectorAll('[data-toggle-task]').forEach((cb) => {
      cb.addEventListener('change', () => store.toggleTask(cb.dataset.toggleTask));
    });
    tasksEl.querySelectorAll('[data-delete-task]').forEach((btn) => {
      btn.addEventListener('click', () => store.deleteTask(btn.dataset.deleteTask));
    });
  }
  updateNavCounts();
}

// ---- Course Studio -----------------------------------------------------
function renderCourses() {
  const container = $('coursesList');
  if (store.courses.length === 0) {
    container.innerHTML = `<div class="empty-state"><strong>No courses generated yet</strong>Enter any topic above to build a structured 6-module offline roadmap.</div>`;
    return;
  }

  container.innerHTML = store.courses
    .map((c) => {
      const doneSet = new Set(c.completedModules || []);
      const pct = Math.round((doneSet.size / Math.max(1, c.modules.length)) * 100);
      return `
        <div class="course-card">
          <div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start;flex-wrap:wrap;">
            <div>
              <h3 style="font-size:17px;">${escapeHtml(c.title)}</h3>
              <div class="meta-line">${escapeHtml(c.level)} · ~${c.estimatedHours} hrs · ${doneSet.size}/${c.modules.length} done (${pct}%)</div>
            </div>
            <div class="item-actions">
              <button type="button" class="btn btn-sm" data-export-course="${escapeHtml(c.id)}">Export .md</button>
              <button type="button" class="btn btn-danger btn-sm" data-delete-course="${escapeHtml(c.id)}">Delete</button>
            </div>
          </div>
          <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
          <div class="module-list">
            ${c.modules
              .map(
                (m, idx) => `
              <label class="module-item ${doneSet.has(idx) ? 'done' : ''}">
                <input type="checkbox" ${doneSet.has(idx) ? 'checked' : ''} data-course-id="${escapeHtml(c.id)}" data-module-idx="${idx}">
                <div>
                  <div class="module-title">${escapeHtml(m.title)} <span class="meta-line">· ${m.hours}h</span></div>
                  <div class="module-desc">${escapeHtml(m.summary)}</div>
                  <div class="module-desc" style="color:var(--muted-dim);"><em>Practice:</em> ${escapeHtml(m.exercise)}</div>
                </div>
              </label>`
              )
              .join('')}
          </div>
        </div>`;
    })
    .join('');

  container.querySelectorAll('[data-course-id]').forEach((cb) => {
    cb.addEventListener('change', () => {
      store.toggleCourseModule(cb.dataset.courseId, Number(cb.dataset.moduleIdx));
    });
  });
  container.querySelectorAll('[data-export-course]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const course = store.courses.find((c) => c.id === btn.dataset.exportCourse);
      if (course) {
        exportCourseMarkdown(course);
        showToast('Course exported as Markdown', 'success');
      }
    });
  });
  container.querySelectorAll('[data-delete-course]').forEach((btn) => {
    btn.addEventListener('click', () => {
      store.deleteCourse(btn.dataset.deleteCourse);
      showToast('Course deleted');
    });
  });
  updateNavCounts();
}

// ---- Memory Bank -------------------------------------------------------
function renderMemories() {
  const list = $('memoriesList');
  if (store.memories.length === 0) {
    list.innerHTML = `<div class="empty-state"><strong>Memory Bank is empty</strong>Save facts or preferences here, or tell Command "remember that my timezone is IST".</div>`;
    return;
  }

  list.innerHTML = store.memories
    .map(
      (m) => `
      <div class="item-row">
        <div class="item-main">
          <div class="item-title">${escapeHtml(m.key)}</div>
          <div class="meta-line">${escapeHtml(m.category || 'Preference')} · ${formatDateTime(m.updatedAt || m.createdAt)}</div>
          <div class="item-body">${escapeHtml(m.value)}</div>
        </div>
        <div class="item-actions">
          <button type="button" class="btn btn-danger btn-sm" data-delete-mem="${escapeHtml(m.id)}">Delete</button>
        </div>
      </div>`
    )
    .join('');

  list.querySelectorAll('[data-delete-mem]').forEach((btn) => {
    btn.addEventListener('click', () => {
      store.deleteMemory(btn.dataset.deleteMem);
      showToast('Memory removed');
    });
  });
  updateNavCounts();
}

// ---- Parameters & Ollama Connection Wizard -----------------------------
function populateModelSelect(selectedModel) {
  const select = $('paramOllamaModelSelect');
  const names = new Set();
  const options = [];

  for (const m of availableModels) {
    names.add(m.name);
    const meta = [m.parameterSize, m.quantization].filter(Boolean).join(' · ');
    options.push(
      `<option value="${escapeHtml(m.name)}">${escapeHtml(m.name)}${meta ? ` (${meta})` : ''}</option>`
    );
  }
  for (const s of SUGGESTED_MODELS) {
    if (!names.has(s.id)) {
      names.add(s.id);
      options.push(
        `<option value="${escapeHtml(s.id)}">${escapeHtml(s.id)} — ${escapeHtml(s.note)}</option>`
      );
    }
  }
  if (selectedModel && !names.has(selectedModel)) {
    options.unshift(`<option value="${escapeHtml(selectedModel)}">${escapeHtml(selectedModel)}</option>`);
  }
  select.innerHTML = options.join('');
  if (selectedModel) select.value = selectedModel;
}

function populateWebGPUModels(selectedId) {
  const select = $('paramWebgpuModel');
  if (!select) return;
  select.innerHTML = WEBGPU_MODELS.map(
    (m) =>
      `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)} · ${escapeHtml(m.sizeLabel)} — ${escapeHtml(m.note)}</option>`
  ).join('');
  if (selectedId) select.value = selectedId;
}

function renderParametersForm() {
  const p = store.parameters;
  $('paramOllamaUrl').value = p.ollamaUrl || '';
  populateModelSelect(p.ollamaModel);
  populateWebGPUModels(p.webgpuModel);
  $('paramOllamaModelCustom').value = '';
  $('paramTemp').value = p.temperature;
  $('tempVal').textContent = String(p.temperature);
  $('paramCtx').value = String(p.numCtx);
  $('paramTimeout').value = String(p.ollamaTimeoutMs);
  $('paramTopK').value = String(p.topK);
  $('paramVoiceLang').value = p.voiceLang;
  if ($('paramVoiceRate')) {
    $('paramVoiceRate').value = p.voiceRate ?? 1.0;
    $('voiceRateVal').textContent = Number(p.voiceRate ?? 1.0).toFixed(2).replace(/0$/, '');
  }
  if ($('paramVoicePitch')) {
    $('paramVoicePitch').value = p.voicePitch ?? 1.0;
    $('voicePitchVal').textContent = Number(p.voicePitch ?? 1.0).toFixed(2).replace(/0$/, '');
  }
  $('paramVaultDefault').checked = Boolean(p.useKnowledgeVaultByDefault);
  $('paramAutoSpeak').checked = Boolean(p.autoSpeak);
  $('btnToggleAutoSpeak')?.classList.toggle('active', Boolean(p.autoSpeak));
  $('paramSystemPrompt').value = p.systemPrompt || '';
  updateWebGPUBanner();
}

function saveParametersFromForm() {
  const customModel = $('paramOllamaModelCustom').value.trim();
  const model = customModel || $('paramOllamaModelSelect').value || 'llama3.2:3b';
  store.updateParameters({
    ollamaUrl: $('paramOllamaUrl').value.trim(),
    ollamaModel: model,
    webgpuModel: $('paramWebgpuModel').value || WEBGPU_MODELS[0].id,
    temperature: Number($('paramTemp').value),
    numCtx: Number($('paramCtx').value),
    ollamaTimeoutMs: Math.max(5000, Number($('paramTimeout').value) || 45000),
    topK: Math.min(10, Math.max(1, Number($('paramTopK').value) || 4)),
    voiceLang: $('paramVoiceLang').value,
    voiceRate: Number($('paramVoiceRate')?.value ?? 1.0),
    voicePitch: Number($('paramVoicePitch')?.value ?? 1.0),
    useKnowledgeVaultByDefault: $('paramVaultDefault').checked,
    autoSpeak: $('paramAutoSpeak').checked,
    systemPrompt: $('paramSystemPrompt').value.trim(),
  });
  $('toggleVaultRag').checked = store.parameters.useKnowledgeVaultByDefault;
  $('btnToggleAutoSpeak')?.classList.toggle('active', store.parameters.autoSpeak);
  populateModelSelect(model);
  $('paramOllamaModelCustom').value = '';
  updateWebGPUBanner();
  updateStatusIndicators();
  showToast('Settings saved', 'success');
}

async function handleTestOllama() {
  const url = $('paramOllamaUrl').value.trim();
  const out = $('ollamaTestResult');
  const meta = $('ollamaTestMeta');
  const btn = $('btnTestOllama');

  btn.disabled = true;
  meta.textContent = 'Probing /api/tags…';
  out.innerHTML = '';

  const res = await testOllamaConnection(url, 8000);
  btn.disabled = false;
  store.lastOllamaStatus = res;

  if (res.ok) {
    availableModels = res.models;
    const chosen =
      res.models.find((m) => m.name === store.parameters.ollamaModel)?.name ||
      res.models[0]?.name ||
      store.parameters.ollamaModel;
    populateModelSelect(chosen);
    store.updateParameters({ ollamaUrl: res.url, ollamaModel: chosen });
    meta.textContent = `${res.latencyMs} ms · ${res.models.length} model(s)`;
    out.innerHTML = `<div class="notice success"><div><strong>Connected to Ollama!</strong> Found ${res.models.length} local model(s). Ready for unlimited streaming inference.</div></div>`;
    showToast('Ollama connected', 'success');
  } else {
    meta.textContent = res.kind;
    const stepsHtml = res.remediation?.steps
      ? `<ul class="remediation-list">${res.remediation.steps.map((s) => `<li>${renderMarkdown(s)}</li>`).join('')}</ul>`
      : '';
    out.innerHTML = `<div class="notice ${res.kind === 'mixed-content' ? 'warning' : 'danger'}"><div><strong>${escapeHtml(res.remediation?.title || 'Connection Failed')}</strong><div>${escapeHtml(res.remediation?.summary || res.error)}</div>${stepsHtml}</div></div>`;
  }
  updateStatusIndicators();
}

// ---- Mobile More Sheet -------------------------------------------------
function openMobileMoreSheet() {
  openModal(
    'More Workspaces',
    `<div class="sheet-actions">
      <button type="button" class="sheet-btn" data-sheet-view="memory">Memory Bank</button>
      <button type="button" class="sheet-btn" data-sheet-view="parameters">Parameters &amp; Ollama Wizard</button>
      <button type="button" class="sheet-btn" id="sheetExport">Export Current View (.md)</button>
      <button type="button" class="sheet-btn" id="sheetInstall">Install App on Device</button>
    </div>`,
    { sheet: true }
  );

  $('modalBody').querySelectorAll('[data-sheet-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeModal();
      switchView(btn.dataset.sheetView);
    });
  });
  $('sheetExport')?.addEventListener('click', () => {
    closeModal();
    handleGlobalExport();
  });
  $('sheetInstall')?.addEventListener('click', () => {
    closeModal();
    triggerInstallFlow();
  });
}

function handleGlobalExport() {
  if (currentView === 'vault') {
    exportVaultMarkdown(cachedDocs, store.notes, store.memories);
    showToast('Knowledge Vault exported as Markdown', 'success');
  } else {
    exportSessionMarkdown(store.getActiveSession());
    showToast('Session exported as Markdown', 'success');
  }
}

function triggerInstallFlow() {
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt();
    deferredInstallPrompt.userChoice.then(() => {
      deferredInstallPrompt = null;
      $('btnInstallApp').hidden = true;
    });
  } else if (isIosSafari()) {
    openModal(
      'Install J.A.R.V.I.S. 3.0 on iPhone / iPad',
      `<div class="wizard-steps">
        <div class="wizard-step"><strong>1. Tap the Share button</strong>Look for the square icon with an upward arrow in Safari's toolbar.</div>
        <div class="wizard-step"><strong>2. Choose "Add to Home Screen"</strong>Scroll down the share sheet and tap Add to Home Screen, then confirm.</div>
        <div class="wizard-step"><strong>3. Launch offline anytime</strong>J.A.R.V.I.S. opens full-screen and works even in Airplane Mode.</div>
      </div>`
    );
  } else {
    showToast('Already installed or use your browser menu → Install App');
  }
}

// ---- Wire Events & Boot ------------------------------------------------
function wireEvents() {
  // Sidebar toggle, New Chat, History Search
  $('btnToggleSidebar')?.addEventListener('click', toggleSidebar);
  $('sidebarBackdrop')?.addEventListener('click', closeMobileSidebar);
  $('btnSidebarNewChat')?.addEventListener('click', () => {
    store.createSession('New Chat');
    switchView('command');
    closeMobileSidebar();
    renderSessions();
    renderMessages();
    $('composerInput').focus();
  });
  $('historySearchInput')?.addEventListener('input', (e) => {
    historySearchQuery = e.target.value;
    renderSessions();
  });

  // Voice conversation mode toggle & speaking indicator
  setSpeakingCallbacks({
    onStart: () => {
      const bar = $('speakingBar');
      if (bar) bar.hidden = false;
    },
    onEnd: () => {
      const bar = $('speakingBar');
      if (bar) bar.hidden = true;
    },
  });
  $('btnStopSpeaking')?.addEventListener('click', stopSpeaking);
  $('btnToggleAutoSpeak')?.addEventListener('click', () => {
    const next = !store.parameters.autoSpeak;
    store.updateParameters({ autoSpeak: next });
    $('btnToggleAutoSpeak').classList.toggle('active', next);
    if ($('paramAutoSpeak')) $('paramAutoSpeak').checked = next;
    if (!next) stopSpeaking();
    showToast(next ? 'Voice replies enabled' : 'Voice replies muted');
  });
  $('paramVoiceRate')?.addEventListener('input', (e) => {
    $('voiceRateVal').textContent = Number(e.target.value).toFixed(2).replace(/0$/, '');
  });
  $('paramVoicePitch')?.addEventListener('input', (e) => {
    $('voicePitchVal').textContent = Number(e.target.value).toFixed(2).replace(/0$/, '');
  });

  // Desktop & mobile nav
  document.querySelectorAll('.nav-item, .mobile-nav-item[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchView(btn.dataset.view);
      closeMobileSidebar();
      renderSessions();
    });
  });
  $('btnMobileMore').addEventListener('click', openMobileMoreSheet);

  // Modal close
  $('btnCloseModal').addEventListener('click', closeModal);
  $('modalBackdrop').addEventListener('click', (e) => {
    if (e.target === $('modalBackdrop')) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
  });

  // Topbar actions
  $('btnExportCurrent').addEventListener('click', handleGlobalExport);
  $('btnInstallApp').addEventListener('click', triggerInstallFlow);

  // Composer
  const input = $('composerInput');
  input.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = `${Math.min(150, input.scrollHeight)}px`;
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  });
  $('btnSend').addEventListener('click', handleSendMessage);
  $('messagesList').addEventListener('click', handleMessageListClick);

  // Voice button
  $('btnVoice').addEventListener('click', () => {
    if (!isVoiceInputSupported()) {
      showToast('Voice recognition is not supported in this browser', 'error');
      return;
    }
    if (activeRecognizer) {
      activeRecognizer.stop();
      return;
    }
    activeRecognizer = createVoiceRecognizer({
      lang: store.parameters.voiceLang,
      onStart: () => $('btnVoice').classList.add('listening'),
      onEnd: () => {
        $('btnVoice').classList.remove('listening');
        activeRecognizer = null;
      },
      onInterim: (interim) => {
        input.value = interim;
      },
      onResult: (finalText) => {
        input.value = finalText;
        handleSendMessage();
      },
      onError: (err) => {
        showToast(`Voice error: ${err}`, 'error');
      },
    });
    activeRecognizer?.start();
  });

  // Knowledge Vault dropzone & upload
  const dropzone = $('vaultDropzone');
  const fileInput = $('vaultFileInput');
  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', async (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    for (const file of [...(e.dataTransfer?.files || [])]) {
      await indexFile(file);
    }
  });
  fileInput.addEventListener('change', async () => {
    for (const file of [...(fileInput.files || [])]) {
      await indexFile(file);
    }
    fileInput.value = '';
  });
  $('btnVaultSearch').addEventListener('click', handleVaultSearch);
  $('vaultSearchInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleVaultSearch();
  });
  $('btnExportVault').addEventListener('click', () => {
    exportVaultMarkdown(cachedDocs, store.notes, store.memories);
    showToast('Knowledge Vault exported', 'success');
  });

  // Notes & Tasks
  $('btnSaveNote').addEventListener('click', () => {
    const content = $('noteContentInput').value.trim();
    if (!content) {
      showToast('Enter note content first', 'error');
      return;
    }
    store.addNote(content, $('noteTitleInput').value.trim(), $('noteTagInput').value.trim());
    $('noteTitleInput').value = '';
    $('noteContentInput').value = '';
    showToast('Note saved & indexed', 'success');
  });
  $('btnAddTask').addEventListener('click', () => {
    const text = $('taskTextInput').value.trim();
    if (!text) return;
    store.addTask(text, $('taskDueInput').value);
    $('taskTextInput').value = '';
    $('taskDueInput').value = '';
    showToast('Task added', 'success');
  });
  $('taskTextInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('btnAddTask').click();
  });

  // Course Studio
  $('btnGenerateCourse').addEventListener('click', () => {
    const topic = $('courseTopicInput').value.trim();
    if (!topic) {
      showToast('Enter a topic to generate a course', 'error');
      return;
    }
    const course = generateOfflineCourse(topic);
    store.addCourse(course);
    $('courseTopicInput').value = '';
    showToast(`Created course: ${course.topic}`, 'success');
  });
  $('courseTopicInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('btnGenerateCourse').click();
  });

  // Memory Bank
  $('btnSaveMemory').addEventListener('click', () => {
    const key = $('memKeyInput').value.trim();
    const val = $('memValueInput').value.trim();
    if (!key || !val) {
      showToast('Enter both key and value', 'error');
      return;
    }
    store.addMemory(key, val, $('memCategoryInput').value);
    $('memKeyInput').value = '';
    $('memValueInput').value = '';
    showToast('Memory saved & indexed', 'success');
  });

  // Parameters & Engine Switchers
  document.querySelectorAll('[data-engine]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setActiveEngine(btn.dataset.engine);
      showToast(
        btn.dataset.engine === 'webgpu'
          ? 'Switched to In-Browser AI (SmolLM2)'
          : 'Switched to Local Ollama'
      );
    });
  });
  document.querySelectorAll('[data-select-engine]').forEach((card) => {
    card.addEventListener('click', () => setActiveEngine(card.dataset.selectEngine));
  });
  $('btnQuickLoadWebGPU')?.addEventListener('click', () => {
    webgpuLLM.loadModel(store.parameters.webgpuModel);
  });
  $('btnLoadWebGPU')?.addEventListener('click', () => {
    const modelId = $('paramWebgpuModel').value || WEBGPU_MODELS[0].id;
    store.updateParameters({ webgpuModel: modelId });
    webgpuLLM.loadModel(modelId);
  });
  $('btnUnloadWebGPU')?.addEventListener('click', () => {
    webgpuLLM.unloadModel();
    showToast('Browser AI unloaded from memory');
  });
  $('paramWebgpuModel')?.addEventListener('change', (e) => {
    store.updateParameters({ webgpuModel: e.target.value });
    updateWebGPUBanner();
    updateStatusIndicators();
  });
  webgpuLLM.onChange((state) => {
    updateWebGPUBanner(state);
    updateStatusIndicators();
  });

  $('paramTemp').addEventListener('input', (e) => {
    $('tempVal').textContent = e.target.value;
  });
  $('btnTestOllama').addEventListener('click', handleTestOllama);
  $('btnSaveParams').addEventListener('click', saveParametersFromForm);
  $('btnResetParams').addEventListener('click', () => {
    store.resetParameters();
    renderParametersForm();
    updateStatusIndicators();
    showToast('Settings reset to defaults');
  });

  // Store reactivity & auto-sync into IndexedDB Knowledge Vault
  store.on('notes', renderNotesAndTasks);
  store.on('tasks', renderNotesAndTasks);
  store.on('courses', renderCourses);
  store.on('memories', renderMemories);
  store.on('timers', renderTimers);
  store.on('vaultSourceChanged', async ({ type, item, id, action }) => {
    try {
      if (action === 'upsert') {
        if (type === 'note') await knowledgeDB.syncNote(item);
        else if (type === 'memory') await knowledgeDB.syncMemory(item);
      } else if (action === 'delete') {
        const prefix = type === 'note' ? 'note_doc_' : 'mem_doc_';
        await knowledgeDB.deleteDocument(`${prefix}${id}`);
      }
      if (currentView === 'vault') refreshVaultView();
    } catch (err) {
      console.warn('[Vault] Auto-sync failed:', err);
    }
  });

  // PWA install prompt & online/offline reactivity
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    $('btnInstallApp').hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    $('btnInstallApp').hidden = true;
    showToast('J.A.R.V.I.S. 3.0 installed!', 'success');
  });
  window.addEventListener('online', updateStatusIndicators);
  window.addEventListener('offline', updateStatusIndicators);
}

async function boot() {
  wireEvents();

  $('toggleVaultRag').checked = Boolean(store.parameters.useKnowledgeVaultByDefault);
  if (isIosSafari()) $('btnInstallApp').hidden = false;

  renderSessions();
  renderMessages();
  renderNotesAndTasks();
  renderCourses();
  renderMemories();
  renderParametersForm();
  updateStatusIndicators();

  // Start timer ticker
  setInterval(renderTimers, 1000);

  // Register offline-first Service Worker
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('[SW] Registration skipped:', err);
    });
  }

  // Initial IndexedDB sync for existing Notes & Memories
  try {
    await knowledgeDB.syncAllNotesAndMemories(store.notes, store.memories);
    cachedDocs = await knowledgeDB.listDocuments();
    updateNavCounts();
  } catch (err) {
    console.warn('[Vault] IndexedDB initialization warning:', err);
  }

  // Deep link hash support for PWA shortcuts
  const initialHash = location.hash.replace('#', '');
  if (VIEW_META[initialHash]) switchView(initialHash);

  // Detect WebGPU support silently for Browser AI panel
  webgpuLLM.detectHardware();

  // Silent non-blocking Ollama check on startup when Ollama mode is selected
  if (store.parameters.aiEngine === 'ollama' && !detectMixedContent(store.parameters.ollamaUrl)) {
    testOllamaConnection(store.parameters.ollamaUrl, 2500).then((res) => {
      store.lastOllamaStatus = res;
      if (res.ok) {
        availableModels = res.models;
        populateModelSelect(store.parameters.ollamaModel);
      }
      updateStatusIndicators();
    });
  }
}

boot();
