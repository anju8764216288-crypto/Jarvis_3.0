"""Course / roadmap generator (template based, works offline)."""
import re

_STOP = r"(?:create|make|generate|give me|build|a|an|the|me|course|roadmap|tutorial|curriculum|syllabus|on|for|about|to learn|learn)"


def extract_topic(text: str) -> str:
    topic = re.sub(rf"\b{_STOP}\b", " ", text)
    topic = re.sub(r"\s+", " ", topic).strip()
    return topic or "your chosen subject"


def generate(text: str) -> str:
    t = extract_topic(text).title()
    modules = [
        f"Module 1 - Foundations: what {t} is, tools and setup",
        f"Module 2 - Core concepts of {t}",
        f"Module 3 - Hands-on practice: small exercises in {t}",
        f"Module 4 - Intermediate {t}: patterns and best practices",
        f"Module 5 - Project: build something real with {t}",
        f"Module 6 - Advanced {t}, review and next steps",
    ]
    return f"Here is a 6 module course on {t}. " + ". ".join(modules) + "."
