"""Wikipedia lookups, Google searches and site opening."""
import re
import urllib.parse
import webbrowser

try:
    import wikipedia
except ImportError:
    wikipedia = None

SITES = {
    "youtube": "https://www.youtube.com",
    "google": "https://www.google.com",
    "github": "https://github.com",
    "wikipedia": "https://www.wikipedia.org",
}


def wiki_summary(topic: str, sentences: int = 2) -> str:
    if wikipedia is None:
        return "Wikipedia support needs the wikipedia package."
    try:
        return wikipedia.summary(topic, sentences=sentences, auto_suggest=False)
    except wikipedia.exceptions.DisambiguationError as e:
        return f"{topic} could mean several things, such as {', '.join(e.options[:3])}."
    except wikipedia.exceptions.PageError:
        return f"I couldn't find a Wikipedia page for {topic}."
    except Exception:
        return "I couldn't reach Wikipedia right now."


def google(query: str) -> str:
    webbrowser.open("https://www.google.com/search?q=" + urllib.parse.quote_plus(query))
    return f"Searching Google for {query}."


def handle(text: str) -> str:
    m = re.match(r"open (.+)", text)
    if m:
        name = m.group(1).strip()
        url = SITES.get(name)
        if url:
            webbrowser.open(url)
            return f"Opening {name}."
        webbrowser.open("https://www." + name.replace(" ", "") + ".com")
        return f"Opening {name}."

    m = re.search(r"(?:google|search(?: for)?)\s+(.+)", text)
    if m:
        return google(m.group(1).strip())

    m = re.search(r"(?:wikipedia|who is|what is)\s+(.+)", text)
    if m:
        return wiki_summary(m.group(1).strip())
    return ""
