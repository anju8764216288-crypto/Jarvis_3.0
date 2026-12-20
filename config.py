"""Global settings for Jarvis. Edit here, not in operational code."""
import os

BOT_NAME = "Jarvis"
USER_NAME = "Boss"
WAKE_WORD = "jarvis"
REQUIRE_WAKE_WORD = False      # True = only react to phrases that start with the wake word

USE_VOICE_INPUT = True         # False = keyboard only
USE_VOICE_OUTPUT = True        # False = print only
LANGUAGE = "en"                # speech recognition / TTS language code

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
NOTES_FILE = os.path.join(BASE_DIR, "data", "notes.txt")

# Tier 1: Local Ollama (zero API cost, zero quota limits)
OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://localhost:11434")
OLLAMA_MODEL = os.environ.get("OLLAMA_MODEL", "llama3.2:3b")

# Tier 2: Optional Cloud Failover (Gemini)
GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "")
GEMINI_MODEL = "gemini-2.0-flash"

EXIT_WORDS = ("exit", "quit", "goodbye", "bye", "shut down", "stop jarvis")

SMALL_TALK = {
    "hello": f"Hello {USER_NAME}! How can I help?",
    "hi": f"Hi {USER_NAME}! What can I do for you?",
    "how are you": "I'm running at full capacity. Thanks for asking!",
    "who are you": f"I'm {BOT_NAME}, your personal offline-capable AI assistant.",
    "thank you": "You're welcome!",
    "thanks": "Anytime!",
}
