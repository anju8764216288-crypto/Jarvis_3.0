"""Ears: microphone input with automatic keyboard fallback."""
import config

try:
    import speech_recognition as sr
except ImportError:  # e.g. Pydroid 3 / Termux without the package
    sr = None


class Listener:
    def __init__(self):
        self.voice_ok = bool(config.USE_VOICE_INPUT and sr)
        self.recognizer = sr.Recognizer() if self.voice_ok else None

    def listen(self) -> str:
        """Return lowercase text from the mic, or from the keyboard if voice fails."""
        if self.voice_ok:
            text = self._from_mic()
            if text is not None:
                return text
        return input("You: ").strip().lower()

    def _from_mic(self):
        try:
            with sr.Microphone() as source:
                self.recognizer.adjust_for_ambient_noise(source, duration=0.5)
                print("Listening...")
                audio = self.recognizer.listen(source, timeout=8, phrase_time_limit=12)
            text = self.recognizer.recognize_google(audio, language=config.LANGUAGE)
            print(f"You: {text}")
            return text.lower().strip()
        except sr.WaitTimeoutError:
            return ""
        except sr.UnknownValueError:
            return ""
        except (sr.RequestError, OSError, AttributeError) as err:
            # Mic or network problem: switch to keyboard so the app never crashes
            print(f"[listener] Voice input unavailable ({err}). Using keyboard.")
            self.voice_ok = False
            return None
