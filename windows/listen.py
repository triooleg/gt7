import os
import winsound
from speech import Speech, TEST

language = os.environ.get("APEX_UI_LANGUAGE")
voice = Speech({"en": "alex", "uk": "lada"}.get(language, "denis"))
try:
    winsound.PlaySound(voice.wav(TEST), winsound.SND_MEMORY)
finally:
    voice.close()
