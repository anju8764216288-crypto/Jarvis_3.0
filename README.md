# J.A.R.V.I.S. 3.0 — Independent Offline AI & Knowledge Vault

A truly **independent, zero-API-key** personal AI assistant (installable Progressive Web App) with **dual offline AI brains** for both **desktop** and **mobile**:

- **Mode A — Local Ollama Server:** Stream Llama 3.2, Qwen 2.5, DeepSeek-R1, or Gemma 3 directly from your computer (`http://localhost:11434` or a secure HTTPS tunnel) with live `tok/s` metrics.
- **Mode B — In-Browser WebGPU AI (SmolLM2):** Download a quantized SmolLM2 model (`135M` ~90 MB or `360M` ~220 MB) directly inside your browser tab via Transformers.js (`WebGPU` with automatic `WASM` fallback). After the one-time download, weights cache locally in your browser and run **100% offline with zero server and zero API keys**.

## Key Features

- **ChatGPT & Gemini Style Sidebar:** Collapsible desktop sidebar (and slide-out mobile drawer) with **`+ New Chat`**, **real-time chat history search**, time-grouped sessions (`Today`, `Yesterday`, `Previous 7 Days`, `Older`), inline **rename**, and **delete**.
- **Rich Markdown & Syntax-Highlighted Code Blocks:** Zero-dependency XSS-safe Markdown parser supporting GFM tables, headings, blockquotes, lists, strikethrough, syntax-highlighted code blocks, and one-click **Copy** buttons (`Copied!` feedback).
- **Voice Conversation Mode:** One-tap speech-to-text dictation with a pulsing listening ring, top-bar **TTS auto-speak toggle**, live speaking bar with **Stop** button, and custom speech rate & pitch controls.
- **Simplified Dual-Engine Switcher:** Toggle instantly between **Ollama** and **Browser AI (SmolLM2)** right above the composer — zero third-party cloud key clutter.
- **Knowledge Vault (Offline PDF & Notes RAG):** Upload PDFs, TXT, or Markdown files parsed offline with vendored **PDF.js** (zero CDN dependency), chunked and embedded in a background Web Worker, and stored in **IndexedDB** (`jarvis_knowledge_v1`) alongside auto-synced Notes & Memory with clickable source citations.
- **Offline Tool Engine:** Safe recursive-descent math parser (no `eval()`), unit conversions, live ticking timers, date/time & countdowns, natural-language notes/tasks/memory commands, and 6-module offline **Course Studio**.
- **Installable Cross-Device PWA:** Service Worker (`sw.js`) precaches the full app shell, vendored PDF parser, and icons so J.A.R.V.I.S. launches offline from your home screen. Desktop uses a `240px` left rail; mobile (`< 768px`) uses a thumb-zone bottom bar.
- **Markdown Export (`.md`):** Download chat sessions (with citations), study courses, and Knowledge Vault summaries locally.

## Project Structure

```text
├── index.html                 # Zero-build PWA shell (Cloudflare Pages ready)
├── manifest.webmanifest       # Installable PWA manifest + shortcuts
├── sw.js                      # Offline-first Service Worker (jarvis3-shell-v2)
├── css/styles.css             # Calm precision console design system
├── js/
│   ├── app.js                 # Workspace controller & dual-engine switcher
│   ├── config.js              # Defaults & helpers
│   ├── store.js               # localStorage state + migration + pub/sub
│   ├── embeddings.js          # Local feature-hashing vectors & hybrid BM25
│   ├── knowledge-db.js        # IndexedDB vector/chunk store
│   ├── ollama.js              # Direct Ollama streaming client & CORS guide
│   ├── webgpu-llm.js          # In-browser SmolLM2 WebGPU/WASM controller
│   ├── offline-engine.js      # Safe math, units, timers, notes, Course Studio
│   ├── router.js              # Dual independent engine + Offline RAG router
│   ├── markdown.js            # Safe XSS-free Markdown renderer
│   ├── export.js              # Client-side .md Blob exporter
│   └── voice.js               # Web Speech API input & TTS
├── workers/
│   ├── pdf-worker.js          # Background chunking & embedding worker
│   └── llm-worker.js          # Background WebGPU / WASM SmolLM2 worker
├── vendor/pdfjs/              # Vendored PDF.js (100% offline PDF parsing)
└── icons/                     # 32, 180, 192, 512, maskable-512 PNG icons
```

## Using Mode A: Local Ollama Server

**Windows PowerShell:**
```powershell
$env:OLLAMA_ORIGINS="*"
ollama serve
```

**macOS / Linux:**
```bash
OLLAMA_ORIGINS="*" ollama serve
```

Pull a model:
```bash
ollama pull llama3.2:3b
```

For phone access over HTTPS, expose Ollama using **Tailscale Serve** (`tailscale serve 11434`) or **Cloudflare Quick Tunnel** (`cloudflared tunnel --url http://localhost:11434`), and paste the `https://` URL into **Parameters**.

## Using Mode B: In-Browser WebGPU AI (Zero Server)

1. Tap **Browser AI** in the engine switcher above the composer (or in **Parameters**).
2. Click **Load (~90 MB)** for `SmolLM2 135M (Fastest)` or pick `SmolLM2 360M (Smarter)`.
3. Once cached in your browser, chat works **100% offline** with no server, no PC, and no API keys.

## Deploying to Cloudflare Pages

This repo requires **zero build step** — push directly to `main`, and Cloudflare Pages deploys the PWA immediately.
