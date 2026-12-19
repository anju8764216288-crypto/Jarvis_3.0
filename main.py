"""Jarvis entry point: listen -> process -> speak."""
import config
from core.brain import Brain
from core.listener import Listener
from core.memory import Memory
from core.speaker import Speaker


def main():
    listener, speaker, memory = Listener(), Speaker(), Memory()
    brain = Brain(memory)

    speaker.speak(f"{config.BOT_NAME} online. Hello {config.USER_NAME}.")
    while True:
        try:
            text = listener.listen()
        except (KeyboardInterrupt, EOFError):
            break
        if not text:
            continue
        if any(w in text for w in config.EXIT_WORDS):
            speaker.speak("Shutting down. Goodbye!")
            break
        try:
            reply = brain.process(text)
        except Exception as err:  # one bad command must not kill the loop
            reply = f"Something went wrong: {err}"
        if reply:
            memory.add(text, reply)
            speaker.speak(reply)


if __name__ == "__main__":
    main()
