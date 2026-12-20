"""Zero-dependency local Ollama client for J.A.R.V.I.S. 3.0 CLI & backend."""
import json
import os
import urllib.error
import urllib.request

OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://localhost:11434").rstrip("/")
OLLAMA_MODEL = os.environ.get("OLLAMA_MODEL", "llama3.2:3b")


def list_models(base_url: str = OLLAMA_URL, timeout: int = 5) -> list[str]:
    """Return pulled Ollama model names, or [] if unreachable."""
    url = f"{base_url.rstrip('/')}/api/tags"
    req = urllib.request.Request(url, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            return [m.get("name", "") for m in data.get("models", []) if m.get("name")]
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError):
        return []


def chat(
    prompt: str,
    context: str = "",
    system_prompt: str = "You are J.A.R.V.I.S. 3.0, a concise, helpful personal AI assistant.",
    model: str = OLLAMA_MODEL,
    base_url: str = OLLAMA_URL,
    temperature: float = 0.7,
    timeout: int = 60,
) -> str:
    """Send a chat completion request to local Ollama. Raises RuntimeError on failure."""
    messages = [{"role": "system", "content": system_prompt}]
    if context:
        messages.append({"role": "system", "content": f"Conversation context:\n{context}"})
    messages.append({"role": "user", "content": prompt})

    payload = json.dumps({
        "model": model,
        "messages": messages,
        "stream": False,
        "options": {"temperature": temperature},
    }).encode("utf-8")

    req = urllib.request.Request(
        f"{base_url.rstrip('/')}/api/chat",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            return (data.get("message", {}).get("content") or "").strip()
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError) as err:
        raise RuntimeError(f"Ollama unreachable at {base_url}: {err}") from err
