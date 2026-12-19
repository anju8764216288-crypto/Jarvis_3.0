"""Voice: gTTS synthesis + pygame playback, with print fallback."""
import os
import tempfile

import config

try:
    from gtts import gTTS
    import pygame
    pygame.mixer.init()
    _TTS_OK = True
except Exception:  # missing package or no audio device
    _TTS_OK = False


class Speaker:
    def __init__(self):
        self.enabled = bool(config.USE_VOICE_OUTPUT and _TTS_OK)

    def speak(self, text: str) -> None:
        print(f"{config.BOT_NAME}: {text}")
        if not self.enabled or not text:
            return
        path = None
        try:
            fd, path = tempfile.mkstemp(suffix=".mp3")
            os.close(fd)
            gTTS(text=text[:500], lang=config.LANGUAGE).save(path)
            pygame.mixer.music.load(path)
            pygame.mixer.music.play()
            while pygame.mixer.music.get_busy():
                pygame.time.Clock().tick(10)
            pygame.mixer.music.unload()  # release the file handle
        except Exception as err:
            print(f"[speaker] Speech failed ({err}). Switching to text only.")
            self.enabled = False
        finally:
            if path and os.path.exists(path):
                try:
                    os.remove(path)
                except OSError:
                    pass
