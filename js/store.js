/**
 * J.A.R.V.I.S. 3.0 — Persistent localStorage store with backward-compatible
 * migration and lightweight pub/sub notifications.
 */
import { DEFAULT_PARAMETERS, STORAGE_KEYS, createId } from './config.js';

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.warn(`[Store] Could not persist ${key}:`, err);
  }
}

class JarvisStore {
  constructor() {
    this.listeners = new Map();
    this.parameters = this._loadParameters();
    this.sessions = this._loadSessions();
    this.activeSessionId = this._loadActiveSessionId();
    this.notes = readJson(STORAGE_KEYS.notes, []);
    this.tasks = readJson(STORAGE_KEYS.tasks, []);
    this.memories = readJson(STORAGE_KEYS.memories, []);
    this.courses = readJson(STORAGE_KEYS.courses, []);
    this.timers = []; // ephemeral live timers
    this.lastOllamaStatus = null;
  }

  on(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(fn);
    return () => this.listeners.get(event)?.delete(fn);
  }

  emit(event, payload) {
    this.listeners.get(event)?.forEach((fn) => {
      try {
        fn(payload);
      } catch (err) {
        console.error(`[Store] listener error on ${event}:`, err);
      }
    });
  }

  _loadParameters() {
    const saved = readJson(STORAGE_KEYS.parameters, {});
    return { ...DEFAULT_PARAMETERS, ...(saved && typeof saved === 'object' ? saved : {}) };
  }

  _loadSessions() {
    const saved = readJson(STORAGE_KEYS.sessions, null);
    if (Array.isArray(saved) && saved.length > 0) return saved;

    // Backward-compatible migration from legacy flat messages list
    const legacy = readJson(STORAGE_KEYS.legacyMessages, null);
    const initialMessages = Array.isArray(legacy) && legacy.length > 0
      ? legacy
      : [this._createWelcomeMessage()];

    const session = {
      id: createId('sess'),
      title: 'Command Session',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      messages: initialMessages,
    };
    writeJson(STORAGE_KEYS.sessions, [session]);
    return [session];
  }

  _loadActiveSessionId() {
    const saved = readJson(STORAGE_KEYS.activeSessionId, '');
    if (saved && this.sessions.some((s) => s.id === saved)) return saved;
    const id = this.sessions[0].id;
    writeJson(STORAGE_KEYS.activeSessionId, id);
    return id;
  }

  _createWelcomeMessage() {
    return {
      id: createId('msg'),
      role: 'assistant',
      content:
        'Systems ready, Boss. Choose your independent offline brain right above the composer: **Local Ollama** (your PC running Llama / Qwen / DeepSeek) or **Browser AI** (SmolLM2 running 100% inside this tab with zero server and zero API keys).\n\nDrop PDFs into **Knowledge Vault** to search documents and notes completely offline, or try `help` for built-in math, units, timers, and courses.',
      tier: 'offline-tool',
      tierLabel: 'Independent Offline AI',
      createdAt: new Date().toISOString(),
      citations: [],
    };
  }

  // ---- Parameters ------------------------------------------------------
  updateParameters(patch) {
    this.parameters = { ...this.parameters, ...patch };
    writeJson(STORAGE_KEYS.parameters, this.parameters);
    this.emit('parameters', this.parameters);
  }

  resetParameters() {
    this.parameters = { ...DEFAULT_PARAMETERS };
    writeJson(STORAGE_KEYS.parameters, this.parameters);
    this.emit('parameters', this.parameters);
  }

  // ---- Sessions & Messages --------------------------------------------
  getActiveSession() {
    return this.sessions.find((s) => s.id === this.activeSessionId) || this.sessions[0];
  }

  createSession(title = 'New Chat') {
    const session = {
      id: createId('sess'),
      title,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      messages: [this._createWelcomeMessage()],
    };
    this.sessions.unshift(session);
    this.activeSessionId = session.id;
    writeJson(STORAGE_KEYS.sessions, this.sessions);
    writeJson(STORAGE_KEYS.activeSessionId, this.activeSessionId);
    this.emit('sessions', this.sessions);
    return session;
  }

  renameSession(sessionId, newTitle) {
    const clean = String(newTitle || '').trim();
    if (!clean) return null;
    const session = this.sessions.find((s) => s.id === sessionId);
    if (!session) return null;
    session.title = clean.slice(0, 80);
    session.updatedAt = new Date().toISOString();
    writeJson(STORAGE_KEYS.sessions, this.sessions);
    this.emit('sessions', this.sessions);
    return session;
  }

  selectSession(sessionId) {
    if (!this.sessions.some((s) => s.id === sessionId)) return;
    this.activeSessionId = sessionId;
    writeJson(STORAGE_KEYS.activeSessionId, sessionId);
    this.emit('sessions', this.sessions);
  }

  deleteSession(sessionId) {
    if (this.sessions.length <= 1) {
      const only = this.sessions[0];
      only.messages = [this._createWelcomeMessage()];
      only.title = 'Command Session';
      only.updatedAt = new Date().toISOString();
    } else {
      this.sessions = this.sessions.filter((s) => s.id !== sessionId);
      if (this.activeSessionId === sessionId) {
        this.activeSessionId = this.sessions[0].id;
        writeJson(STORAGE_KEYS.activeSessionId, this.activeSessionId);
      }
    }
    writeJson(STORAGE_KEYS.sessions, this.sessions);
    this.emit('sessions', this.sessions);
  }

  addMessage(msg) {
    const session = this.getActiveSession();
    const record = {
      id: msg.id || createId('msg'),
      role: msg.role,
      content: msg.content || '',
      createdAt: msg.createdAt || new Date().toISOString(),
      tier: msg.tier || null,
      tierLabel: msg.tierLabel || null,
      model: msg.model || null,
      metrics: msg.metrics || null,
      citations: Array.isArray(msg.citations) ? msg.citations : [],
    };
    session.messages.push(record);
    session.updatedAt = record.createdAt;
    // Auto-title session from first user message
    if (
      record.role === 'user' &&
      (session.title === 'Command Session' || session.title === 'New Session' || session.title === 'New Chat')
    ) {
      session.title = record.content.slice(0, 44).trim() + (record.content.length > 44 ? '…' : '');
    }
    writeJson(STORAGE_KEYS.sessions, this.sessions);
    this.emit('messages', session.messages);
    return record;
  }

  updateMessage(messageId, patch, persist = true) {
    const session = this.getActiveSession();
    const idx = session.messages.findIndex((m) => m.id === messageId);
    if (idx === -1) return null;
    session.messages[idx] = { ...session.messages[idx], ...patch };
    session.updatedAt = new Date().toISOString();
    if (persist) writeJson(STORAGE_KEYS.sessions, this.sessions);
    this.emit('messageUpdated', session.messages[idx]);
    return session.messages[idx];
  }

  // ---- Notes -----------------------------------------------------------
  addNote(content, title = '', tag = 'General') {
    const note = {
      id: createId('note'),
      title: title.trim() || content.trim().slice(0, 48),
      content: content.trim(),
      tag: tag.trim() || 'General',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.notes.unshift(note);
    writeJson(STORAGE_KEYS.notes, this.notes);
    this.emit('notes', this.notes);
    this.emit('vaultSourceChanged', { type: 'note', item: note, action: 'upsert' });
    return note;
  }

  updateNote(id, patch) {
    const idx = this.notes.findIndex((n) => n.id === id);
    if (idx === -1) return null;
    this.notes[idx] = { ...this.notes[idx], ...patch, updatedAt: new Date().toISOString() };
    writeJson(STORAGE_KEYS.notes, this.notes);
    this.emit('notes', this.notes);
    this.emit('vaultSourceChanged', { type: 'note', item: this.notes[idx], action: 'upsert' });
    return this.notes[idx];
  }

  deleteNote(id) {
    this.notes = this.notes.filter((n) => n.id !== id);
    writeJson(STORAGE_KEYS.notes, this.notes);
    this.emit('notes', this.notes);
    this.emit('vaultSourceChanged', { type: 'note', id, action: 'delete' });
  }

  // ---- Tasks -----------------------------------------------------------
  addTask(text, due = '') {
    const task = {
      id: createId('task'),
      text: text.trim(),
      due: due || '',
      done: false,
      createdAt: new Date().toISOString(),
    };
    this.tasks.unshift(task);
    writeJson(STORAGE_KEYS.tasks, this.tasks);
    this.emit('tasks', this.tasks);
    return task;
  }

  toggleTask(id) {
    const t = this.tasks.find((item) => item.id === id);
    if (!t) return null;
    t.done = !t.done;
    writeJson(STORAGE_KEYS.tasks, this.tasks);
    this.emit('tasks', this.tasks);
    return t;
  }

  deleteTask(id) {
    this.tasks = this.tasks.filter((t) => t.id !== id);
    writeJson(STORAGE_KEYS.tasks, this.tasks);
    this.emit('tasks', this.tasks);
  }

  // ---- Memories --------------------------------------------------------
  addMemory(key, value, category = 'Preference') {
    const mem = {
      id: createId('mem'),
      key: key.trim(),
      value: value.trim(),
      category: category.trim() || 'Preference',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    // Update existing memory with identical key (case-insensitive)
    const existingIdx = this.memories.findIndex(
      (m) => m.key.toLowerCase() === mem.key.toLowerCase()
    );
    if (existingIdx !== -1) {
      this.memories[existingIdx] = {
        ...this.memories[existingIdx],
        value: mem.value,
        category: mem.category,
        updatedAt: mem.updatedAt,
      };
      writeJson(STORAGE_KEYS.memories, this.memories);
      this.emit('memories', this.memories);
      this.emit('vaultSourceChanged', {
        type: 'memory',
        item: this.memories[existingIdx],
        action: 'upsert',
      });
      return this.memories[existingIdx];
    }
    this.memories.unshift(mem);
    writeJson(STORAGE_KEYS.memories, this.memories);
    this.emit('memories', this.memories);
    this.emit('vaultSourceChanged', { type: 'memory', item: mem, action: 'upsert' });
    return mem;
  }

  deleteMemory(id) {
    this.memories = this.memories.filter((m) => m.id !== id);
    writeJson(STORAGE_KEYS.memories, this.memories);
    this.emit('memories', this.memories);
    this.emit('vaultSourceChanged', { type: 'memory', id, action: 'delete' });
  }

  // ---- Courses ---------------------------------------------------------
  addCourse(course) {
    const record = {
      id: createId('course'),
      createdAt: new Date().toISOString(),
      completedModules: [],
      ...course,
    };
    this.courses.unshift(record);
    writeJson(STORAGE_KEYS.courses, this.courses);
    this.emit('courses', this.courses);
    return record;
  }

  toggleCourseModule(courseId, moduleIndex) {
    const course = this.courses.find((c) => c.id === courseId);
    if (!course) return null;
    if (!Array.isArray(course.completedModules)) course.completedModules = [];
    const pos = course.completedModules.indexOf(moduleIndex);
    if (pos === -1) course.completedModules.push(moduleIndex);
    else course.completedModules.splice(pos, 1);
    writeJson(STORAGE_KEYS.courses, this.courses);
    this.emit('courses', this.courses);
    return course;
  }

  deleteCourse(courseId) {
    this.courses = this.courses.filter((c) => c.id !== courseId);
    writeJson(STORAGE_KEYS.courses, this.courses);
    this.emit('courses', this.courses);
  }

  // ---- Live Timers -----------------------------------------------------
  addTimer(label, durationSec) {
    const timer = {
      id: createId('tmr'),
      label: label || 'Timer',
      durationSec,
      endsAt: Date.now() + durationSec * 1000,
    };
    this.timers.push(timer);
    this.emit('timers', this.timers);
    return timer;
  }

  removeTimer(id) {
    this.timers = this.timers.filter((t) => t.id !== id);
    this.emit('timers', this.timers);
  }
}

export const store = new JarvisStore();
