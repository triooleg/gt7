import winsound
from speech import Speech, TEST

voice = Speech("denis")
try:
    winsound.PlaySound(voice.wav(TEST), winsound.SND_MEMORY)
finally:
    voice.close()
