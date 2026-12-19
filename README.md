# Jarvis AI

A modular voice/keyboard assistant. One file = one responsibility.

## Structure
- `main.py` - main loop (listen -> process -> speak)
- `config.py` - names, wake word, paths, settings
- `core/` - listener, speaker, brain (intent router), memory
- `modules/` - features: course generator, web search, system tools, notes, AI fallback

## Setup
```bash
pip install -r requirements.txt
python main.py
```
Voice input/output fall back to keyboard/text automatically if the mic or audio fails.

Optional: `export GEMINI_API_KEY=your_key` for open-ended answers.

## Example commands
- "create a course on python"
- "battery status" / "cpu usage"
- "what time is it" / "what is today's date"
- "take a note buy milk" / "read my notes"
- "who is Ada Lovelace" / "google best laptops" / "open youtube"

## Add a feature
1. Create `modules/my_feature.py` with a function that returns a string.
2. Import it in `core/brain.py` and add one line to `self.routes`.
