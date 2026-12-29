package com.apexradio.gt7;

import android.content.Context;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import java.io.File;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.ReentrantLock;

/** File-only Android TTS engine. Playback and prioritization stay in the race panel. */
public final class SpeechBridge implements AutoCloseable {
    private static final long TIMEOUT_MS = 3500;
    private final Context context;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final CountDownLatch initialized = new CountDownLatch(1);
    private final ReentrantLock writer = new ReentrantLock(true);
    private volatile TextToSpeech engine;
    private volatile boolean ready, closed;
    private volatile Render current;
    private String selected;
    private int sequence;

    private static final class Render {
        final String id;
        final CountDownLatch latch = new CountDownLatch(1);
        volatile boolean success;
        Render(String id) { this.id = id; }
    }

    public SpeechBridge(Context context) {
        this.context = context.getApplicationContext();
        main.post(() -> {
            if (closed) return;
            try {
                engine = new TextToSpeech(this.context,
                    status -> main.post(() -> init(status)));
            } catch (RuntimeException e) {
                initialized.countDown();
            }
        });
    }

    private void init(int status) {
        try {
            if (closed || status != TextToSpeech.SUCCESS || engine == null) return;
            ready = engine.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                private void finish(String id, boolean ok) {
                    Render active = current;
                    if (active != null && active.id.equals(id)) {
                        active.success = ok;
                        active.latch.countDown();
                    }
                }
                @Override public void onStart(String id) {}
                @Override public void onDone(String id) { finish(id,true); }
                @Override public void onError(String id) { finish(id,false); }
                @Override public void onStop(String id,boolean interrupted) { finish(id,false); }
            }) == TextToSpeech.SUCCESS;
        } catch (RuntimeException e) {
            ready = false;
        } finally {
            initialized.countDown();
        }
    }

    private boolean select(TextToSpeech tts, String language) {
        if (language.equals(selected)) return true;
        Locale wanted;
        switch(language) {
            case "uk": wanted = new Locale("uk","UA"); break;
            case "ru": wanted = new Locale("ru","RU"); break;
            case "en": wanted = Locale.US; break;
            default: return false;
        }
        Set<android.speech.tts.Voice> voices = tts.getVoices();
        if (voices == null) return false;
        android.speech.tts.Voice best = null;
        int score = Integer.MIN_VALUE;
        for (android.speech.tts.Voice voice : voices) {
            if (!language.equals(voice.getLocale().getLanguage()) || voice.isNetworkConnectionRequired()
                    || voice.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) continue;
            int rank = (wanted.equals(voice.getLocale()) ? 2000 : 0) + voice.getQuality() - voice.getLatency();
            if (rank > score) { score = rank; best = voice; }
        }
        if (best == null) return false;
        selected = null;
        if (tts.setVoice(best) != TextToSpeech.SUCCESS) return false;
        selected = language;
        tts.setSpeechRate(1.08f);
        return true;
    }

    private static long remaining(long deadline) {
        return Math.max(0L, deadline - SystemClock.elapsedRealtime());
    }

    /** Called by Python in an executor. The recipient owns and removes successful files. */
    public String speak(String language, String text) {
        if (closed || language == null || text == null || text.trim().isEmpty()
                || text.length() > TextToSpeech.getMaxSpeechInputLength()
                || Looper.myLooper() == Looper.getMainLooper()) return "";
        long deadline = SystemClock.elapsedRealtime() + TIMEOUT_MS;
        boolean locked = false;
        File file = null;
        try {
            if (!initialized.await(TIMEOUT_MS, TimeUnit.MILLISECONDS) || !ready || closed) return "";
            locked = writer.tryLock(remaining(deadline), TimeUnit.MILLISECONDS);
            if (!locked || closed) return "";
            TextToSpeech tts = engine;
            if (tts == null || !select(tts,language) || remaining(deadline) == 0) return "";
            file = File.createTempFile("panel-", ".wav", context.getCacheDir());
            Render task = new Render("panel-" + (++sequence));
            current = task;
            if (closed || tts.synthesizeToFile(text, new Bundle(), file, task.id) != TextToSpeech.SUCCESS)
                return "";
            if (!task.latch.await(remaining(deadline),TimeUnit.MILLISECONDS)) {
                tts.stop();
                return "";
            }
            if (!task.success || closed || file.length() <= 44 || file.length() > 4194304) return "";
            String result = file.getAbsolutePath();
            file = null;
            return result;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return "";
        } catch (java.io.IOException | RuntimeException e) {
            return "";
        } finally {
            if (file != null) file.delete();
            if (locked) { current = null; writer.unlock(); }
        }
    }

    @Override public void close() {
        closed = true;
        initialized.countDown();
        Render pending = current;
        if (pending != null) pending.latch.countDown();
        main.post(() -> {
            TextToSpeech tts = engine;
            engine = null;
            if (tts != null) {
                try { tts.stop(); } catch (RuntimeException ignored) {}
                try { tts.shutdown(); } catch (RuntimeException ignored) {}
            }
        });
    }
}
