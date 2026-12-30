package com.apexradio.gt7;

import android.media.*;
import android.os.SystemClock;
import org.json.*;
import org.vosk.*;
import java.io.File;
import java.io.IOException;

/** Bounded microphone reader and decoder, run serially on the background ASR thread.
 * No producer queue. Slow processing discards the input instead of catching up. */
final class SpeechInput {
    private static final int RATE=16000, SAMPLES=1280; // 80 ms
    private final SpeechCommands bridge;
    private final int id;
    private final CallPattern pattern=new CallPattern();
    private int coldFrames;
    private String previous="";
    private long lastPartial;
    SpeechInput(SpeechCommands bridge,int id){this.bridge=bridge;this.id=id;}
    private boolean active(){return bridge.active(id);}
    private void state(String value){bridge.state(id,value,-1);}
    private void cooldown(String value)throws InterruptedException{
        state(value);
        long retryAt=SystemClock.elapsedRealtime()+6000;
        while(active()&&SystemClock.elapsedRealtime()<retryAt)Thread.sleep(250);
    }
    private boolean probe(Recognizer decoder,short[] signal){
        long start=SystemClock.elapsedRealtime();
        short[] frame=new short[SAMPLES];
        for(int i=0;active()&&i<signal.length;i+=SAMPLES){
            System.arraycopy(signal,i,frame,0,SAMPLES);
            if(decoder.acceptWaveForm(frame,SAMPLES))decoder.getResult();
        }
        decoder.getFinalResult();
        decoder.reset();
        return SpeechTuning.fits(SystemClock.elapsedRealtime()-start,RATE,signal.length);
    }
    void listen(File path)throws Exception{
        while(active()){
            String waiting=bridge.blocked(true);
            if(waiting!=null){cooldown(waiting);continue;}
            state("loading");
            LibVosk.setLogLevel(LogLevel.WARNINGS);
            String blocked=null;
            try(Model model=new Model(path.getPath());Recognizer decoder=new Recognizer(model,RATE)){
                decoder.setWords(true);
                decoder.setEndpointerMode(Recognizer.EndpointerMode.SHORT);
                // Force native kernel initialization before opening the mic, once per model.
                // Use silence only. Do not retain a user's utterances for warming up.
                short[] silence=new short[SAMPLES];
                for(int i=0;i<10&&active();i++)decoder.acceptWaveForm(silence,SAMPLES);
                decoder.getFinalResult();
                decoder.reset();
                if(!active())return;
                // Never benchmark on a running lap. Recheck after each pass:
                // transient memory/thermal pressure is not model failure.
                if(bridge.blocked(true)!=null)continue;
                short[] signal=SpeechTuning.testSignal(RATE,SAMPLES);
                boolean fits=probe(decoder,signal);
                if(!active())return;
                if(bridge.blocked(true)!=null)continue;
                if(!fits){
                    Thread.sleep(200);
                    if(!active())return;
                    if(bridge.blocked(true)!=null)continue;
                    fits=probe(decoder,signal);
                    if(!active())return;
                    if(bridge.blocked(true)!=null)continue;
                    if(!fits){bridge.rejected(id);return;}
                }
                bridge.accepted(id);
                coldFrames=6;
                while(active()){
                    blocked=bridge.blocked(false);
                    if(blocked!=null)break;
                    if(!record(decoder))break;
                    // CPU pressure. Keep the loaded model, release the microphone.
                    decoder.reset();
                    cooldown("busy");
                }
            }
            if(blocked!=null)cooldown(blocked);
        }
    }
    private boolean record(Recognizer decoder)throws Exception{
        int minimum=AudioRecord.getMinBufferSize(RATE,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT);
        if(minimum<=0)throw new IOException();
        AudioRecord mic=new AudioRecord.Builder()
            .setAudioSource(MediaRecorder.AudioSource.VOICE_RECOGNITION)
            .setAudioFormat(new AudioFormat.Builder().setSampleRate(RATE)
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_IN_MONO).build())
            .setBufferSizeInBytes(Math.max(minimum,SAMPLES*2*8)).build();
        try{
            mic.startRecording();
            if(mic.getRecordingState()!=AudioRecord.RECORDSTATE_RECORDING)throw new IOException();
            state("ready");
            short[][] chunks=new short[3][SAMPLES];
            int[] lengths=new int[chunks.length];
            SpeechTuning gate=new SpeechTuning();
            int index=0,history=0,tail=0,pressure=0;
            long nextCheck=0;
            boolean muted=false;
            previous="";
            while(active()){
                short[] samples=chunks[index];
                int length=mic.read(samples,0,SAMPLES,AudioRecord.READ_BLOCKING);
                if(length<=0)throw new IOException();
                if(!active())break;
                long stamp=SystemClock.elapsedRealtime();
                if(stamp>=nextCheck){
                    String block=bridge.blocked(false);
                    if(block!=null)return false;
                    nextCheck=stamp+2000;
                }
                if(bridge.muted()){
                    if(!muted){
                        decoder.reset();pattern.reset();tail=history=0;previous="";muted=true;
                        for(short[] chunk:chunks)java.util.Arrays.fill(chunk,(short)0);
                    }
                    continue;
                }
                if(muted){state("ready");muted=false;}
                // Keep the 160 ms pre-roll and 1.2 s release tail around
                // adaptive onset detection, even on short AudioRecord reads.
                long energy=0;
                for(int i=0;i<length;i++)energy+=(long)samples[i]*samples[i];
                lengths[index]=length;
                boolean voice=gate.passes(energy,length);
                if(voice){
                    if(tail==0)for(int n=history;n>0;n--){
                        int j=(index+chunks.length-n)%chunks.length;
                        decode(decoder,chunks[j],lengths[j],stamp);
                    }
                    tail=15;
                }
                if(tail>0){
                    decode(decoder,samples,length,stamp);
                    history=0;
                    if(--tail==0){emit(decoder.getFinalResult(),false,stamp);decoder.reset();previous="";}
                }else history=Math.min(2,history+1);
                index=(index+1)%chunks.length;
                long elapsed=SystemClock.elapsedRealtime()-stamp;
                pressure=elapsed>80?pressure+1:Math.max(0,pressure-1);
                // A single initial decoder spike fits in the 640 ms audio ring.
                // Never grant the cold-start allowance again on a CPU cooldown.
                if(pressure>=4||elapsed>(coldFrames>0?600:450))return true;
                if(coldFrames>0&&energy>0&&(tail>0||voice))coldFrames--;
            }
            return false;
        }finally{pattern.reset();mic.release();}
    }
    private void decode(Recognizer decoder,short[] samples,int length,long stamp)throws JSONException{
        if(!active()||bridge.muted())return;
        if(bridge.patterns())pattern.push(samples,length);
        else pattern.reset();
        if(decoder.acceptWaveForm(samples,length)){
            emit(decoder.getResult(),false,stamp);
            previous="";
        }else if(stamp-lastPartial>=200){
            lastPartial=stamp;
            emit(decoder.getPartialResult(),true,stamp);
        }
    }
    private void emit(String result,boolean partial,long stamp)throws JSONException{
        JSONObject obj=new JSONObject(result);
        String text=obj.optString(partial?"partial":"text").trim();
        String contour=partial?"":pattern.finish();
        if(text.isEmpty()&&contour.isEmpty()||text.length()>300||partial&&text.equals(previous))return;
        if(partial)previous=text;
        double confidence=-1;
        JSONArray words=obj.optJSONArray("result");
        if(!partial&&words!=null&&words.length()>0){
            double sum=0;
            for(int i=0;i<words.length();i++)sum+=words.getJSONObject(i).optDouble("conf",Double.NaN);
            confidence=sum/words.length();
        }
        bridge.result(id,text,partial,confidence,stamp,contour);
    }
}
