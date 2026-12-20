/**
 * J.A.R.V.I.S. 3.0 — IndexedDB Knowledge Vault store (`jarvis_knowledge_v1`).
 * Persists uploaded PDF/text documents, semantic chunks, embeddings, and
 * auto-synced Notes & Memories for 100% offline local RAG retrieval.
 */
import { KNOWLEDGE_DB_NAME, KNOWLEDGE_DB_VERSION, createId } from './config.js';
import { chunkText, computeEmbedding, hybridScore, tokenize } from './embeddings.js';

class KnowledgeDB {
  constructor() {
    this.dbPromise = null;
  }

  open() {
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB is unavailable in this browser.'));
        return;
      }
      const req = indexedDB.open(KNOWLEDGE_DB_NAME, KNOWLEDGE_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('documents')) {
          const docs = db.createObjectStore('documents', { keyPath: 'id' });
          docs.createIndex('sourceType', 'sourceType', { unique: false });
        }
        if (!db.objectStoreNames.contains('chunks')) {
          const chunks = db.createObjectStore('chunks', { keyPath: 'id' });
          chunks.createIndex('documentId', 'documentId', { unique: false });
          chunks.createIndex('sourceType', 'sourceType', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB.'));
    });
    return this.dbPromise;
  }

  async _tx(storeNames, mode, fn) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeNames, mode);
      let result;
      try {
        result = fn(tx);
      } catch (err) {
        tx.abort();
        reject(err);
        return;
      }
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed.'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted.'));
    });
  }

  async listDocuments() {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const req = db.transaction('documents', 'readonly').objectStore('documents').getAll();
      req.onsuccess = () => {
        const docs = (req.result || []).sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
        resolve(docs);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async saveDocumentWithChunks(doc, chunks) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['documents', 'chunks'], 'readwrite');
      tx.objectStore('documents').put(doc);
      const chunkStore = tx.objectStore('chunks');
      for (const ch of chunks) {
        // Ensure Float32Array is safely serializable
        const embeddingArr =
          ch.embedding instanceof Float32Array
            ? ch.embedding
            : new Float32Array(ch.embedding || []);
        chunkStore.put({ ...ch, embedding: embeddingArr });
      }
      tx.oncomplete = () => resolve(doc);
      tx.onerror = () => reject(tx.error || new Error('Failed to save document chunks.'));
    });
  }

  async getChunksByDocument(documentId) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const idx = db
        .transaction('chunks', 'readonly')
        .objectStore('chunks')
        .index('documentId');
      const req = idx.getAll(documentId);
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async deleteDocument(documentId) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['documents', 'chunks'], 'readwrite');
      tx.objectStore('documents').delete(documentId);
      const chunkStore = tx.objectStore('chunks');
      const idx = chunkStore.index('documentId');
      const cursorReq = idx.openCursor(IDBKeyRange.only(documentId));
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        }
      };
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error || new Error('Failed to delete document.'));
    });
  }

  async syncNote(note) {
    const docId = `note_doc_${note.id}`;
    await this.deleteDocument(docId);
    const fullText = `${note.title}\n${note.content}`.trim();
    if (!fullText) return;
    const pieces = chunkText(fullText);
    const chunks = pieces.map((text, idx) => ({
      id: `${docId}_c${idx}`,
      documentId: docId,
      sourceType: 'note',
      sourceLabel: `Note: ${note.title}`,
      pageNumber: null,
      text,
      tokens: tokenize(text),
      embedding: computeEmbedding(text),
    }));
    const doc = {
      id: docId,
      name: note.title,
      sourceType: 'note',
      pageCount: 1,
      chunkCount: chunks.length,
      fileSizeBytes: new Blob([fullText]).size,
      status: 'ready',
      createdAt: note.updatedAt || note.createdAt || new Date().toISOString(),
    };
    await this.saveDocumentWithChunks(doc, chunks);
  }

  async syncMemory(memory) {
    const docId = `mem_doc_${memory.id}`;
    await this.deleteDocument(docId);
    const fullText = `${memory.key}: ${memory.value} (${memory.category || 'Preference'})`;
    const chunks = [
      {
        id: `${docId}_c0`,
        documentId: docId,
        sourceType: 'memory',
        sourceLabel: `Memory: ${memory.key}`,
        pageNumber: null,
        text: fullText,
        tokens: tokenize(fullText),
        embedding: computeEmbedding(fullText),
      },
    ];
    const doc = {
      id: docId,
      name: memory.key,
      sourceType: 'memory',
      pageCount: 1,
      chunkCount: 1,
      fileSizeBytes: new Blob([fullText]).size,
      status: 'ready',
      createdAt: memory.updatedAt || memory.createdAt || new Date().toISOString(),
    };
    await this.saveDocumentWithChunks(doc, chunks);
  }

  async syncAllNotesAndMemories(notes, memories) {
    for (const note of notes || []) {
      await this.syncNote(note);
    }
    for (const mem of memories || []) {
      await this.syncMemory(mem);
    }
  }

  async getStats() {
    const docs = await this.listDocuments();
    const pdfDocs = docs.filter((d) => d.sourceType === 'pdf' || d.sourceType === 'text');
    const noteDocs = docs.filter((d) => d.sourceType === 'note');
    const memoryDocs = docs.filter((d) => d.sourceType === 'memory');
    const totalChunks = docs.reduce((acc, d) => acc + (d.chunkCount || 0), 0);
    const totalBytes = pdfDocs.reduce((acc, d) => acc + (d.fileSizeBytes || 0), 0);
    return {
      totalDocs: docs.length,
      pdfCount: pdfDocs.length,
      noteCount: noteDocs.length,
      memoryCount: memoryDocs.length,
      totalChunks,
      totalBytes,
    };
  }

  async getAllChunks() {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const req = db.transaction('chunks', 'readonly').objectStore('chunks').getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  /**
   * Hybrid vector + BM25 search across PDFs, text docs, Notes, and Memories.
   */
  async search(query, { topK = 4, minScore = 0.08, sourceTypes = null } = {}) {
    const cleaned = String(query || '').trim();
    if (!cleaned) return [];
    const allChunks = await this.getAllChunks();
    const candidates = sourceTypes
      ? allChunks.filter((c) => sourceTypes.includes(c.sourceType))
      : allChunks;
    if (candidates.length === 0) return [];

    const queryTokens = tokenize(cleaned);
    const queryVec = computeEmbedding(cleaned);
    if (queryTokens.length === 0) return [];

    // Compute corpus average doc length & IDF across candidates
    let totalLen = 0;
    const dfMap = new Map();
    const uniqueQ = [...new Set(queryTokens)];
    for (const ch of candidates) {
      const tokens = Array.isArray(ch.tokens) ? ch.tokens : tokenize(ch.text);
      totalLen += tokens.length || 1;
      const tokenSet = new Set(tokens);
      for (const qt of uniqueQ) {
        if (tokenSet.has(qt)) dfMap.set(qt, (dfMap.get(qt) || 0) + 1);
      }
    }
    const avgDocLen = totalLen / candidates.length;
    const N = candidates.length;
    const idfMap = new Map();
    for (const qt of uniqueQ) {
      const df = dfMap.get(qt) || 0;
      idfMap.set(qt, Math.log(1 + (N - df + 0.5) / (df + 0.5)));
    }

    const scored = candidates
      .map((chunk) => ({
        ...chunk,
        score: hybridScore(queryVec, queryTokens, cleaned, chunk, avgDocLen, idfMap),
      }))
      .filter((item) => item.score >= minScore)
      .sort((a, b) => b.score - a.score);

    return scored.slice(0, topK);
  }

  async createEmptyPdfRecord(file) {
    return {
      id: createId('doc'),
      name: file.name,
      sourceType: file.name.toLowerCase().endsWith('.pdf') ? 'pdf' : 'text',
      pageCount: 0,
      chunkCount: 0,
      fileSizeBytes: file.size || 0,
      status: 'indexing',
      createdAt: new Date().toISOString(),
    };
  }
}

export const knowledgeDB = new KnowledgeDB();
