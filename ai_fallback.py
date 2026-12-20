"""Multi-tier LLM fallback for Jarvis CLI: Local Ollama first, then optional Gemini."""
import config
import ollama_client

try:
    import google.generativeai as genai
except ImportError:
    genai = None

_model = None


def _get_gemini_model():
    global _model
    if _model is None and genai and config.GEMINI_API_KEY:
        genai.configure(api_key=config.GEMINI_API_KEY)
        _model = genai.GenerativeModel(config.GEMINI_MODEL)
    return _model


def ask(text: str, context: str = "") -> str:
    system_prompt = f"You are {config.BOT_NAME}, a concise voice assistant. Answer in 1-3 short sentences."

    # Tier 1: Local Ollama (zero cost, zero quota)
    try:
        reply = ollama_client.chat(
            prompt=text,
            context=context,
            system_prompt=system_prompt,
            model=config.OLLAMA_MODEL,
            base_url=config.OLLAMA_URL,
            timeout=30,
        )
        if reply:
            return reply
    except RuntimeError:
        pass

    # Tier 2: Optional Gemini API failover
    model = _get_gemini_model()
    if model is not None:
        prompt = f"{system_prompt}\n{context}\nUser: {text}\nAssistant:"
        try:
            return model.generate_content(prompt).text.strip()
        except Exception as err:
            return f"My AI connection failed: {err}"

    return (
        "Local Ollama is not running and GEMINI_API_KEY is not set. "
        "Start Ollama (`ollama serve`) or set GEMINI_API_KEY for open-ended answers."
    )
