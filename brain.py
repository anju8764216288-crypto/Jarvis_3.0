"""Intent router: decides which module handles a command."""
import re

import config
from modules import ai_fallback, course_gen, notes_manager, system_tools, web_search


def _has(text: str, words) -> bool:
    return any(re.search(rf"\b{re.escape(w)}\b", text) for w in words)


class Brain:
    def __init__(self, memory):
        self.memory = memory
        # Order matters: first match wins. Register new features here.
        self.routes = [
            (("course", "roadmap", "tutorial", "curriculum", "syllabus"), self._course),
            (("battery", "charging", "cpu", "ram", "memory usage"), self._system),
            (("time", "date", "day", "today"), self._clock),
            (("note", "notes", "remind", "reminder"), self._notes),
            (("wikipedia", "google", "search", "who is", "what is", "open"), self._web),
        ]

    def process(self, text: str) -> str:
        text = self._strip_wake_word(text)
        if not text:
            return ""

        for phrase, reply in config.SMALL_TALK.items():
            if re.fullmatch(rf"{re.escape(phrase)}( {config.BOT_NAME.lower()})?", text):
                return reply

        for keywords, handler in self.routes:
            if _has(text, keywords):
                reply = handler(text)
                if reply:
                    return reply

        return ai_fallback.ask(text, self.memory.context_text())

    # ---- helpers -------------------------------------------------------
    def _strip_wake_word(self, text: str) -> str:
        w = config.WAKE_WORD.lower()
        if text.startswith(w):
            return text[len(w):].strip(" ,.")
        return "" if config.REQUIRE_WAKE_WORD else text

    # ---- handlers ------------------------------------------------------
    def _course(self, text):
        self.memory.last_topic = text
        return course_gen.generate(text)

    def _system(self, text):
        return system_tools.report(text)

    def _clock(self, text):
        return system_tools.time_date(text)

    def _notes(self, text):
        return notes_manager.handle(text)

    def _web(self, text):
        return web_search.handle(text)
