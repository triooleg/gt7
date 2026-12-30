package com.apexradio.gt7;

/** Small, bounded operations on the ASR worker. No PCM is kept by the gate. */
final class SpeechTuning {
    static final int PROBE_FRAMES=12;
    // Estimate the floor from the quieter part of a rolling 1.92 s window.
    // A syllable or shift click must not make the mic deaf. A quiet room
    // retains the original threshold. Limit attenuation of distant voices.
    private final long[] levels=new long[24];
    private int count,head;
    private long threshold=55*55;
    boolean passes(long energy,int length){
        if(length<=0)return false;
        long power=energy/length;
        boolean open=energy>length*threshold;
        levels[head]=power;
        head=(head+1)%levels.length;
        if(count<levels.length)count++;
        if(count==levels.length){
            // Third-lowest mean square, allocation-free. Keep ~4 dB of
            // separation above steady noise, without learning impulsive peaks.
            long a=Long.MAX_VALUE,b=a,c=a;
            for(long x:levels){
                if(x<a){c=b;b=a;a=x;}
                else if(x<b){c=b;b=x;}
                else if(x<c)c=x;
            }
            long goal=Math.max(55*55,Math.min(320*320,c*5/2));
            threshold=goal<threshold?goal:threshold+(goal-threshold+3)/4;
        }
        return open;
    }
    // Deterministic 960 ms voiced surrogate with moving harmonics and short
    // pauses. Exercises Vosk's acoustic path, never a user's microphone.
    static short[] testSignal(int rate,int frameSize){
        short[] pcm=new short[frameSize*PROBE_FRAMES];
        double phase=0;
        for(int i=0;i<pcm.length;i++){
            double t=i/(double)rate;
            phase+=2*Math.PI*(135+30*Math.sin(13*t))/rate;
            double gate=Math.min(1,Math.max(0,4*Math.sin(2*Math.PI*t/.32)));
            pcm[i]=(short)(gate*(3500*Math.sin(phase)+2200*Math.sin(4*phase)+900*Math.sin(11*phase)));
        }
        return pcm;
    }
    static boolean fits(long elapsedMs,int rate,int samples){
        // Reserve at least 10% of wall time. The live pressure monitor
        // still enforces the tighter per-frame limit and thermal guard.
        return elapsedMs>=0&&elapsedMs*rate<=900L*samples;
    }
}
