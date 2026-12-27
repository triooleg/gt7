"""Export only the fixed test phrases with the engineer image (Python 3.12)."""
import audioop
import io
import wave
from pathlib import Path
from speech import Speech, TEST, VOICES, cue_name


def convert(wav):
    with wave.open(io.BytesIO(wav)) as f:
        if f.getnchannels() != 1 or f.getsampwidth() != 2 or not 0 < f.getnframes() <= 10*f.getframerate():
            raise ValueError("Expected a short mono PCM16 file")
        data, _ = audioop.ratecv(f.readframes(f.getnframes()), 2, 1, f.getframerate(), 48000, None)
    return audioop.tostereo(data, 2, .85, .85)


for name in VOICES:
    folder = Path('/cues') if name == 'denis' else Path('/cues', name)
    voice = Speech(name)
    try:
        pcm = convert(voice.wav(TEST))
    finally:
        voice.wav.cache_clear()
        voice.close()
    for key in ['brake', 'quick', 'full']:
        path = folder / cue_name(name, key)
        if not path.is_file() or path.is_symlink() or folder.is_symlink():
            raise ValueError("Missing cue")
        pcm += bytes(48000*4//2) + convert(path.read_bytes())
    Path('/out', name+'.pcm').write_bytes(pcm + bytes(-len(pcm) % 3840))
