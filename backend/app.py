"""Optional local server for J.A.R.V.I.S. 3.0 PWA + multi-provider failover proxy.

Run locally:
    pip install -r backend/requirements.txt
    python backend/app.py

Serves the static PWA at http://localhost:5000 and provides /api/chat failover:
  1. Local Ollama (http://localhost:11434)
  2. Gemini Flash (GEMINI_API_KEY / GEMINI_BACKUP_API_KEY)
  3. OpenAI GPT-4o (OPENAI_API_KEY)
  4. NVIDIA NIM (NVIDIA_API_KEY)
  5. Kimi / Moonshot (KIMI_API_KEY)
"""
import json
import os
import urllib.error
import urllib.request
from pathlib import Path

from flask import Flask, jsonify, request, send_from_directory
from flask_cors import CORS

ROOT_DIR = Path(__file__).resolve().parent.parent
app = Flask(__name__, static_folder=str(ROOT_DIR), static_url_path="")
CORS(app)

OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://localhost:11434").rstrip("/")
DEFAULT_OLLAMA_MODEL = os.environ.get("OLLAMA_MODEL", "llama3.2:3b")


def _post_json(url: str, payload: dict, headers: dict, timeout: int = 35) -> dict:
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={"Content-Type": "application/json", **headers},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _try_ollama(messages: list, system_prompt: str, model: str, temperature: float):
    full = ([{"role": "system", "content": system_prompt}] if system_prompt else []) + messages
    data = _post_json(
        f"{OLLAMA_URL}/api/chat",
        {
            "model": model or DEFAULT_OLLAMA_MODEL,
            "messages": full,
            "stream": False,
            "options": {"temperature": temperature},
        },
        headers={},
        timeout=45,
    )
    reply = (data.get("message", {}).get("content") or "").strip()
    if not reply:
        raise ValueError("Empty Ollama response")
    return reply, f"ollama/{model or DEFAULT_OLLAMA_MODEL}"


def _try_gemini(api_key: str, messages: list, system_prompt: str, temperature: float):
    contents = [
        {"role": "model" if m.get("role") == "assistant" else "user", "parts": [{"text": m.get("content", "")}]}
        for m in messages
    ]
    payload = {"contents": contents, "generationConfig": {"temperature": temperature}}
    if system_prompt:
        payload["systemInstruction"] = {"parts": [{"text": system_prompt}]}
    url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key={api_key}"
    data = _post_json(url, payload, headers={})
    text = data["candidates"][0]["content"]["parts"][0]["text"].strip()
    return text, "gemini-2.0-flash"


def _try_openai_compatible(base_url: str, api_key: str, model: str, messages: list, system_prompt: str, temperature: float):
    full = ([{"role": "system", "content": system_prompt}] if system_prompt else []) + messages
    data = _post_json(
        f"{base_url.rstrip('/')}/chat/completions",
        {"model": model, "messages": full, "temperature": temperature},
        headers={"Authorization": f"Bearer {api_key}"},
    )
    text = data["choices"][0]["message"]["content"].strip()
    return text, model


@app.route("/api/health", methods=["GET"])
def health():
    return jsonify({"status": "ok", "ollamaUrl": OLLAMA_URL})


@app.route("/api/ollama/tags", methods=["GET"])
def ollama_tags():
    target = request.args.get("url", OLLAMA_URL).rstrip("/")
    try:
        with urllib.request.urlopen(f"{target}/api/tags", timeout=5) as resp:
            return jsonify(json.loads(resp.read().decode("utf-8")))
    except (urllib.error.URLError, TimeoutError, OSError) as err:
        return jsonify({"error": str(err)}), 502


@app.route("/api/chat", methods=["POST"])
def chat_proxy():
    body = request.get_json(silent=True) or {}
    messages = body.get("messages")
    if not messages and body.get("message"):
        messages = [{"role": "user", "content": str(body["message"])}]
    if not messages:
        return jsonify({"error": "Missing messages"}), 400

    system_prompt = body.get("systemPrompt", "")
    model = body.get("model", DEFAULT_OLLAMA_MODEL)
    temperature = float(body.get("temperature", 0.7))

    providers = [
        ("ollama", lambda: _try_ollama(messages, system_prompt, model, temperature)),
    ]
    if os.environ.get("GEMINI_API_KEY"):
        key = os.environ["GEMINI_API_KEY"]
        providers.append(("gemini-primary", lambda k=key: _try_gemini(k, messages, system_prompt, temperature)))
    if os.environ.get("GEMINI_BACKUP_API_KEY"):
        key = os.environ["GEMINI_BACKUP_API_KEY"]
        providers.append(("gemini-backup", lambda k=key: _try_gemini(k, messages, system_prompt, temperature)))
    if os.environ.get("OPENAI_API_KEY"):
        key = os.environ["OPENAI_API_KEY"]
        providers.append(("openai", lambda k=key: _try_openai_compatible("https://api.openai.com/v1", k, "gpt-4o", messages, system_prompt, temperature)))
    if os.environ.get("NVIDIA_API_KEY"):
        key = os.environ["NVIDIA_API_KEY"]
        providers.append(("nvidia-nim", lambda k=key: _try_openai_compatible("https://integrate.api.nvidia.com/v1", k, "meta/llama-3.1-70b-instruct", messages, system_prompt, temperature)))
    if os.environ.get("KIMI_API_KEY"):
        key = os.environ["KIMI_API_KEY"]
        providers.append(("kimi", lambda k=key: _try_openai_compatible("https://api.moonshot.cn/v1", k, "moonshot-v1-8k", messages, system_prompt, temperature)))

    errors = []
    for name, fn in providers:
        try:
            reply, used_model = fn()
            return jsonify({"reply": reply, "provider": name, "model": used_model})
        except Exception as err:
            errors.append(f"{name}: {err}")

    return jsonify({"error": "All inference providers unavailable.", "details": errors}), 503


@app.route("/")
def serve_index():
    return send_from_directory(ROOT_DIR, "index.html")


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "5000"))
    app.run(host="0.0.0.0", port=port, debug=False)
