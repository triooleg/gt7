package com.apexradio.gt7;

/** Pure JVM checks, no microphone, platform or speech model required. */
public final class SpeechTuningTest {
    private static void check(boolean ok){if(!ok)throw new AssertionError();}
    private static boolean frame(SpeechTuning gate,long rms){return gate.passes(1280*rms*rms,1280);}
    public static void main(String[] args){
        SpeechTuning gate=new SpeechTuning();
        check(!frame(gate,55)&&frame(gate,56));
        for(int i=0;i<60;i++)frame(gate,140);
        check(!frame(gate,140)&&!frame(gate,160)&&frame(gate,295));
        for(int i=0;i<80;i++)frame(gate,32768);
        check(frame(gate,330)); // bounded even after a prolonged overload
        for(int i=0;i<3;i++)check(!frame(gate,0));
        check(frame(gate,56));
        short[] signal=SpeechTuning.testSignal(16000,1280);
        check(signal.length==15360);
        long energy=0;
        for(short v:signal)energy+=(long)v*v;
        check(energy>signal.length*500L*500);
        check(SpeechTuning.fits(864,16000,signal.length));
        check(!SpeechTuning.fits(865,16000,signal.length));
        System.out.println("Adaptive noise floor, recovery, probe and latency boundaries OK");
    }
}
