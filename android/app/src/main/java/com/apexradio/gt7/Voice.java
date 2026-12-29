package com.apexradio.gt7;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.SoundPool;
import android.media.ToneGenerator;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import java.io.File;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/** Local speech only. Calls and all playback decisions run on the main thread. */
public final class Voice implements AutoCloseable {
    private static final String[] PEDALS = {"brake", "gas", "full"};
    private final Handler main = new Handler(Looper.getMainLooper());
    private final File cache;
    private final String lang;
    private final AudioAttributes attributes = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build();
    private final Map<String,File> files = new HashMap<>();
    private final Map<Integer,String> loading = new HashMap<>();
    private final Map<String,Integer> samples = new HashMap<>();
    private TextToSpeech tts;
    private ToneGenerator tones;
    private SoundPool pool;
    private boolean closed;
    private String status = "loading";
    private String speaking, spokenKey;
    private int stream, serial;
    private long pedalUntil;

    public Voice(Context context, String language) {
        cache = context.getCacheDir();
        lang = "en".equals(language) || "ru".equals(language) ? language : "uk";
        try {
            tones = new ToneGenerator(AudioManager.STREAM_MUSIC, 65);
        } catch (RuntimeException ignored) { }
        try {
            pool = new SoundPool.Builder().setMaxStreams(1).setAudioAttributes(attributes).build();
            pool.setOnLoadCompleteListener((p,id,result) -> main.post(() -> {
                if (closed) return;
                String key = loading.remove(id);
                if (result == 0 && key != null) samples.put(key,id);
                discard(key);
            }));
            for(String key:new String[]{"brake","gas","full","test","learn"}){
                int resource=context.getResources().getIdentifier(lang+"_"+key,"raw",context.getPackageName());
                if(resource!=0){
                    int id=pool.load(context,resource,1);
                    if(id!=0)loading.put(id,key);
                }
            }
        } catch (RuntimeException ignored) { pool = null; }
        try {
            tts = new TextToSpeech(context.getApplicationContext(),
                    code -> main.post(() -> init(code)));
            main.postDelayed(() -> {
                if ("loading".equals(status)) status = "tones";
            }, 8000);
        } catch (RuntimeException ignored) { status = "tones"; }
    }

    private void init(int code) {
        if (closed) return;
        status = "tones";
        if (code != TextToSpeech.SUCCESS || tts == null) return;
        try {
            Locale locale = new Locale(lang, lang.equals("uk") ? "UA" : lang.equals("en") ? "US" : "RU");
            android.speech.tts.Voice local = null;
            for (android.speech.tts.Voice v : tts.getVoices()) {
                if (!v.getLocale().getLanguage().equals(lang) || v.isNetworkConnectionRequired()
                        || v.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) continue;
                if (local == null || score(v,locale) > score(local,locale)) local = v;
            }
            if (local == null || tts.setVoice(local) != TextToSpeech.SUCCESS) return;
            tts.setAudioAttributes(attributes);
            tts.setSpeechRate(1.08f);
            tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String id) { }
                @Override public void onDone(String id) { main.post(() -> finished(id,true)); }
                @Override public void onError(String id) { main.post(() -> finished(id,false)); }
            });
            status = "ready";
            if (pool != null) for (String key : PEDALS) {
                if(samples.containsKey(key)||loading.containsValue(key))continue;
                try {
                    File file = File.createTempFile("apex-", ".wav", cache);
                    files.put(key,file);
                    if (tts.synthesizeToFile(text(key,0),new Bundle(),file,key) != TextToSpeech.SUCCESS)
                        discard(key);
                } catch (Exception ignored) { discard(key); }
            }
        } catch (RuntimeException ignored) { status = "tones"; }
    }

    private static int score(android.speech.tts.Voice voice, Locale locale) {
        return (locale.equals(voice.getLocale()) ? 2000 : 0) + voice.getQuality() - voice.getLatency();
    }

    private void discard(String key) {
        File file = files.remove(key);
        if (file != null) file.delete();
    }

    private void finished(String id, boolean ok) {
        if (closed || id == null) return;
        if (id.equals(speaking)) {
            speaking = null;
            if (!ok) {
                status = "tones";
                if (SystemClock.elapsedRealtime() < pedalUntil || "test".equals(spokenKey)) beep(spokenKey);
            }
            return;
        }
        File file = files.get(id);
        if (file == null) return;
        int sample = 0;
        if (ok && pool != null) {
            try { sample = pool.load(file.getPath(), 1); } catch (RuntimeException ignored) { }
        }
        if (sample > 0) loading.put(sample,id);
        else discard(id);
    }

    private String tr(String uk, String en, String ru) {
        return lang.equals("en") ? en : lang.equals("ru") ? ru : uk;
    }

    private String text(String key,int value) {
        switch (key) {
            case "brake": return tr("Гальмуй", "Brake", "Тормози");
            case "gas": return tr("Газ", "Gas", "Газ");
            case "full": return tr("Повний газ", "Full throttle", "Полный газ");
            case "finish":
                switch(value){
                    case 1:return tr("Останнє коло","Final lap","Последний круг");
                    case 2:return tr("До фінішу два кола","Two laps to go","До финиша два круга");
                    case 3:return tr("До фінішу три кола","Three laps to go","До финиша три круга");
                    case 5:return tr("До фінішу п’ять кіл","Five laps to go","До финиша пять кругов");
                    case 10:return tr("До фінішу десять кіл","Ten laps to go","До финиша десять кругов");
                    default:return "";
                }
            case "learn": return tr("Вивчаю трасу", "Learning the track", "Изучаю трассу");
            case "test": return tr("Тренер на зв’язку", "Coach online", "Тренер на связи");
            case "best":
            case "lap":
                if (value <= 0) return "";
                String label = key.equals("best") ? tr("Найкраще коло", "Best lap", "Лучший круг")
                        : tr("Час кола", "Lap time", "Время круга");
                int tenths = (int)((value + 50L) / 100);
                int seconds = tenths / 10;
                String minutes = seconds >= 60 ? (seconds / 60 + ", ") : "";
                return label + ". " + minutes + (seconds % 60) + tr(" і ", " point ", " и ") + (tenths % 10);
            default: return "";
        }
    }

    private void beep(String key) {
        if (tones == null) return;
        switch (key) {
            case "brake": tones.startTone(ToneGenerator.TONE_DTMF_1,180); break;
            case "gas": tones.startTone(ToneGenerator.TONE_DTMF_9,105); break;
            case "full": tones.startTone(ToneGenerator.TONE_PROP_BEEP2,210); break;
            case "test": tones.startTone(ToneGenerator.TONE_PROP_BEEP,150); break;
        }
    }

    public boolean cue(String key, int value) {
        if (closed || key == null) return false;
        boolean pedal = "brake".equals(key) || "gas".equals(key) || "full".equals(key);
        long now = SystemClock.elapsedRealtime();
        if (!pedal && (now < pedalUntil || speaking != null)) return false;
        String phrase = text(key,value);
        if (phrase.isEmpty()) return false;
        if (pedal) {
            silence();
            pedalUntil = now + 1100;
        }
        if (pedal || "test".equals(key) || "learn".equals(key)) {
            Integer sample = samples.get(key);
            if (sample != null && pool != null) {
                stream = pool.play(sample,1f,1f,1,0,1f);
                if (stream != 0) return true;
            }
        }
        if ("ready".equals(status)) {
            speaking = "live" + (++serial);
            spokenKey = key;
            try {
                if (tts.speak(phrase,pedal ? TextToSpeech.QUEUE_FLUSH : TextToSpeech.QUEUE_ADD,new Bundle(),speaking)
                        == TextToSpeech.SUCCESS) return true;
            } catch (RuntimeException ignored) { }
            status = "tones";
            speaking = null;
        }
        beep(key);
        return false;
    }

    public String state() {
        if (!"ready".equals(status) && samples.keySet().containsAll(java.util.Arrays.asList(PEDALS)))return "bundled";
        return status;
    }

    public void silence() {
        if (closed) return;
        boolean wasSpeaking = speaking != null;
        speaking = null;
        pedalUntil = 0;
        if (tts != null && wasSpeaking) tts.stop();
        if (stream != 0 && pool != null) pool.stop(stream);
        stream = 0;
        if (tones != null) tones.stopTone();
    }

    @Override public void close() {
        if (closed) return;
        silence();
        closed = true;
        main.removeCallbacksAndMessages(null);
        if (tts != null) tts.shutdown();
        if (pool != null) pool.release();
        if (tones != null) tones.release();
        for (File file : files.values()) file.delete();
        files.clear();
    }
}
