"""Optional LLM fallback (Gemini). Works without a key, with a polite message."""
import config

try:
    import google.generativeai as genai
except ImportError:
    genai = None

_model = None


def _get_model():
    global _model
    if _model is None and genai and config.GEMINI_API_KEY:
        genai.configure(api_key=config.GEMINI_API_KEY)
        _model = genai.GenerativeModel(config.GEMINI_MODEL)
    return _model


def ask(text: str, context: str = "") -> str:
    model = _get_model()
    if model is None:
        return "I didn't understand that. Set GEMINI_API_KEY to enable open-ended answers."
    prompt = (
        f"You are {config.BOT_NAME}, a concise voice assistant. Answer in 1-3 short sentences.\n"
        f"{context}\nUser: {text}\nAssistant:"
    )
    try:
        return model.generate_content(prompt).text.strip()
    except Exception as err:
        return f"My AI connection failed: {err}"
