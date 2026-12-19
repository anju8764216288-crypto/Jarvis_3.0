"""Short-term session memory and simple preferences."""
from collections import deque


class Memory:
    def __init__(self, max_turns: int = 10):
        self.history = deque(maxlen=max_turns)   # (user_text, reply) pairs
        self.preferences = {}
        self.last_topic = None

    def add(self, user_text: str, reply: str) -> None:
        self.history.append((user_text, reply))

    def remember(self, key: str, value) -> None:
        self.preferences[key] = value

    def recall(self, key: str, default=None):
        return self.preferences.get(key, default)

    def context_text(self) -> str:
        """History formatted for an LLM prompt."""
        return "\n".join(f"User: {u}\nAssistant: {a}" for u, a in self.history)
