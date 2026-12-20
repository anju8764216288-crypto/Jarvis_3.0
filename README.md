# J.A.R.V.I.S. 3.0 — Offline Power & Document Intelligence

An installable, offline-capable personal AI assistant (Progressive Web App + optional local Python server & voice CLI) designed for both **desktop** and **mobile**.

## What's New in 3.0

- **Local Ollama Engine & Model Selector** — Direct browser-to-Ollama streaming (`/api/chat`) with live token speed (`tok/s`), model discovery (`/api/tags`), temperature & context tuning, and zero API quota limits.
- **Knowledge Vault (Offline PDF & Notes RAG)** — Upload PDFs, TXT, or Markdown files parsed in a background Web Worker using vendored **PDF.js** (100% offline, zero CDN needed), chunked and embedded into local **IndexedDB** (`jarvis_knowledge_v1`) alongside auto-synced Notes & Memory, with clickable source citations.
- **Installable Cross-Device PWA** — Service Worker (`sw.js`) precaches the full app shell, vendored PDF parser, and icons so J.A.R.V.I.S. launches instantly even in Airplane Mode. Desktop uses a `240px` left rail; mobile (`< 768px`) uses a thumb-zone bottom tab bar.
- **Zero Dead-End Intelligence Ladder**:
  1. Instant deterministic offline tools (safe math, unit conversions, timers, date/time, countdowns, notes/tasks/memory, 6-module Course Studio)
  2. **Local Ollama** (unlimited local LLM + RAG context)
  3. **Optional Cloud Proxy** (`backend/app.py`: Gemini → OpenAI → NVIDIA NIM → Kimi)
  4. **Offline RAG Excerpt Search** (returns exact ranked passages from PDFs & notes when no LLM is reachable)
- **Markdown Export (`.md`)** — One-click local download for chat sessions (with citations), study courses, and Knowledge Vault summaries.

## Project Structure

```text
├── index.html                 # Zero-build PWA shell (Cloudflare Pages ready)
├── manifest.webmanifest       # Installable PWA manifest + shortcuts
├── sw.js                      # Offline-first Service Worker
├── css/styles.css             # Calm precision console design system
├── js/
│   ├── app.js                 # Workspace controller & event wiring
│   ├── config.js              # Defaults & helpers
│   ├── store.js               # localStorage state + migration + pub/sub
│   ├── embeddings.js          # Local feature-hashing vectors & hybrid BM25
│   ├── knowledge-db.js        # IndexedDB vector/chunk store
│   ├── ollama.js              # Direct Ollama client & Mixed-Content wizard
│   ├── offline-engine.js      # Safe math, units, timers, notes, Course Studio
│   ├── router.js              # 4-tier intelligence ladder
│   ├── markdown.js            # Safe XSS-free Markdown renderer
│   ├── export.js              # Client-side .md Blob exporter
│   └── voice.js               # Web Speech API input & TTS
├── workers/pdf-worker.js      # Background PDF/text extraction & indexing worker
├── vendor/pdfjs/              # Vendored PDF.js (100% offline PDF parsing)
├── icons/                     # 32, 180, 192, 512, maskable-512 PNG icons
├── backend/
│   ├── app.py                 # Optional local Flask proxy (Ollama -> Cloud failover)
│   └── requirements.txt
├── ollama_client.py           # Zero-dependency Ollama client for Python CLI
├── config.py                  # Python CLI settings (Ollama first, Gemini fallback)
└── ai_fallback.py             # Python CLI multi-tier fallback
```

## Connecting Local Ollama

### 1. Same Computer (Desktop Browser)
Allow CORS for the app origin and start Ollama:

**Windows PowerShell:**
```powershell
$env:OLLAMA_ORIGINS="*"
ollama serve
```

**macOS / Linux:**
```bash
OLLAMA_ORIGINS="*" ollama serve
```

Pull a fast model:
```bash
ollama pull llama3.2:3b
```

Then open **Parameters** in J.A.R.V.I.S., leave URL as `http://localhost:11434`, and tap **Test & Fetch Models**.

### 2. Phone on Home Wi-Fi (HTTPS Mixed-Content Rule)
Because `https://jarvis-3-0-89r.pages.dev/` is served over HTTPS, mobile browsers block direct `http://192.168.x.x:11434` calls. Expose Ollama over HTTPS on your PC:

- **Tailscale Serve (recommended):** `tailscale serve 11434`
- **Cloudflare Quick Tunnel:** `cloudflared tunnel --url http://localhost:11434`

Paste the generated `https://...` URL into **Parameters → Ollama Endpoint URL** on your phone.

### 3. Away From PC (Mobile-Only Offline)
Switch **Routing Priority** to **Offline Only**. PDF search, notes, tasks, timers, math, unit conversions, memory bank, and Course Studio continue working with zero internet and zero errors.

## Optional Local Server (Cloud Failover Proxy)

```bash
pip install -r backend/requirements.txt
python backend/app.py
```

Open `http://localhost:5000` and set **Cloud Proxy URL** to `/api/chat`. Configure any subset of:
- `OLLAMA_URL` / `OLLAMA_MODEL`
- `GEMINI_API_KEY` / `GEMINI_BACKUP_API_KEY`
- `OPENAI_API_KEY`
- `NVIDIA_API_KEY`
- `KIMI_API_KEY`

## Deploying to Cloudflare Pages

This app requires **zero build step** — push the repository root to `main`, and Cloudflare Pages serves `index.html`, `sw.js`, `manifest.webmanifest`, `css/`, `js/`, `workers/`, `vendor/`, and `icons/` directly.
