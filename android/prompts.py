"""Generate short fixed phrases with the project's local Piper models."""
from pathlib import Path
import sys
import io
import wave
import struct

root = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(root))
from speech import Speech

target = root / "runtime/android/prompts"
target.mkdir(exist_ok=True,parents=True)
for language, voice, lines in [
    ("uk","lada",["Гальмуй","Газ","Повний газ","Вивчаю трасу","Тренер на зв’язку"]),
    ("ru","denis",["Тормози","Газ","Полный газ","Изучаю трассу","Тренер на связи"]),
    ("en","alex",["Brake","Gas","Full throttle","Learning the track","Coach online"])]:
    speaker=Speech(voice)
    try:
        for key,text in zip(("brake","gas","full","learn","test"),lines):
            with wave.open(io.BytesIO(speaker.spoken(text))) as src:
                params=src.getparams()
                assert params.sampwidth==2 and params.nchannels==1
                pcm=src.readframes(params.nframes)
            audible=[i for i,(sample,) in enumerate(struct.iter_unpack("<h",pcm)) if abs(sample)>180]
            start=max(0,audible[0]-params.framerate//50)
            end=audible[-1]+params.framerate//14
            with wave.open(str(target/(language+"_"+key+".wav")),"wb") as out:
                out.setparams(params)
                out.writeframes(pcm[start*2:end*2])
            print(language,key,round((end-start)/params.framerate,2))
    finally:
        speaker.close()
