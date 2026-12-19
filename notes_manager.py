"""Timestamped notes saved to a text file."""
import os
import re
from datetime import datetime

import config


def _ensure():
    os.makedirs(os.path.dirname(config.NOTES_FILE), exist_ok=True)


def add_note(content: str) -> str:
    _ensure()
    stamp = datetime.now().strftime("%Y-%m-%d %H:%M")
    with open(config.NOTES_FILE, "a", encoding="utf-8") as f:
        f.write(f"[{stamp}] {content}\n")
    return "Note saved."


def read_notes(limit: int = 5) -> str:
    if not os.path.exists(config.NOTES_FILE):
        return "You have no notes yet."
    with open(config.NOTES_FILE, encoding="utf-8") as f:
        lines = [l.strip() for l in f if l.strip()]
    if not lines:
        return "You have no notes yet."
    return "Your latest notes: " + ". ".join(lines[-limit:])


def clear_notes() -> str:
    _ensure()
    open(config.NOTES_FILE, "w", encoding="utf-8").close()
    return "All notes cleared."


def handle(text: str) -> str:
    if re.search(r"\b(read|show|list|what are)\b", text):
        return read_notes()
    if re.search(r"\b(clear|delete|erase)\b", text):
        return clear_notes()
    content = re.sub(r"\b(take|add|make|write|save|a|an|the|note|notes|remind me to|remind me|reminder|that|to)\b", " ", text)
    content = re.sub(r"\s+", " ", content).strip()
    if not content:
        return "What should I write in the note?"
    return add_note(content)
