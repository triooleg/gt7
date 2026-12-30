package com.apexradio.gt7;

/** Small, bounded operations on the ASR worker. No PCM is kept by the gate. */
final class SpeechTuning {
    static final int PROBE_FRAMES=12;
    // Fourth-order Butterworth high-pass at 140 Hz for 16 kHz PCM. Suppress
    // bass from speakers and wheel rumble before both the gate and Vosk.
    // No look-ahead, frame buffering or per-read allocations. The lowest
    // call-sign contour band starts at 180 Hz (less than 0.6 dB loss there).
    private static final class HighPass {
        private final double gain,a1,a2;
        private double z1,z2;
        HighPass(double damping){
            double k=Math.tan(Math.PI*140/16000);
            gain=1/(1+damping*k+k*k);
            a1=2*(k*k-1)*gain;
            a2=(1-damping*k+k*k)*gain;
        }
        double apply(double input){
            double x=input*gain,y=x+z1;
            z1=z2-2*x-a1*y;
            z2=x-a2*y;
            return y;
        }
        void reset(){z1=z2=0;}
    }
    private final HighPass first=new HighPass(2*Math.cos(Math.PI/8));
    private final HighPass second=new HighPass(2*Math.cos(3*Math.PI/8));
    void resetFilter(){first.reset();second.reset();}
    long filter(short[] pcm,int length){
        long energy=0;
        for(int i=0;i<length;i++){
            double y=second.apply(first.apply(pcm[i]));
            int sample=(int)Math.max(-32768,Math.min(32767,Math.round(y)));
            pcm[i]=(short)sample;
            energy+=(long)sample*sample;
        }
        return energy;
    }
    // Estimate the floor from the quieter part of a rolling 1.92 s window.
    // A syllable or shift click must not make the mic deaf. A quiet room
    // retains the original threshold. Limit attenuation of distant voices.
    private final long[] levels=new long[24];
    private int count,head;
    private long threshold=55*55;
    private long steadyFloor;
    boolean passes(long energy,int length){
        if(length<=0)return false;
        long power=energy/length;
        boolean open=energy>length*threshold;
        // The normal threshold deliberately caps at RMS 320. A loud,
        // stationary fan would otherwise keep the decoder busy indefinitely.
        // Exit this range immediately when the background level changes.
        if(steadyFloor>0&&power*2>=steadyFloor&&power*4<=steadyFloor*5)open=false;
        levels[head]=power;
        head=(head+1)%levels.length;
        if(count<levels.length)count++;
        if(count==levels.length){
            // Third-lowest mean square, allocation-free. Keep ~4 dB of
            // separation above steady noise, without learning impulsive peaks.
            long a=Long.MAX_VALUE,b=a,c=a,peak=0;
            for(long x:levels){
                peak=Math.max(peak,x);
                if(x<a){c=b;b=a;a=x;}
                else if(x<b){c=b;b=x;}
                else if(x<c)c=x;
            }
            long goal=Math.max(55*55,Math.min(320*320,c*5/2));
            threshold=goal<threshold?goal:threshold+(goal-threshold+3)/4;
            steadyFloor=c>320*320&&peak*4<=c*5?c:0;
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
