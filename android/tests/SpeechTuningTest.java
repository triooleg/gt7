package com.apexradio.gt7;

/** Pure JVM checks, no microphone, platform or speech model required. */
public final class SpeechTuningTest {
    private static void check(boolean ok){if(!ok)throw new AssertionError();}
    private static boolean frame(SpeechTuning gate,long rms){return gate.passes(1280*rms*rms,1280);}
    private static long tone(int hz){
        SpeechTuning gate=new SpeechTuning();
        short[] samples=new short[1600];
        for(int i=0;i<samples.length;i++)samples[i]=(short)(5000*Math.sin(2*Math.PI*hz*i/16000));
        gate.filter(samples.clone(),samples.length);
        return gate.filter(samples,samples.length)/samples.length;
    }
    private static void noisySpeech(){
        check(tone(60)<16000); // > 28 dB attenuation
        check(tone(180)>10_800_000&&tone(1000)>12_300_000);
        SpeechTuning gate=new SpeechTuning();
        short[] signal=SpeechTuning.testSignal(16000,1280), block=new short[1280];
        for(int n=-50;n<12;n++){
            for(int j=0;j<block.length;j++){
                int i=n*1280+j;
                block[j]=(short)(1800*Math.sin(2*Math.PI*50*i/16000)+(n>=0?signal[i]/5:0));
            }
            long energy=gate.filter(block,block.length);
            boolean detected=gate.passes(energy,block.length);
            if(n<0&&n>-40)check(!detected);
            if(n>=0&&n%4==0)check(detected); // first frame of each syllable
        }
        short[] split=signal.clone(),tail=java.util.Arrays.copyOfRange(signal,257,signal.length);
        long total=new SpeechTuning().filter(signal,signal.length);
        gate.resetFilter();
        check(gate.filter(split,257)+gate.filter(tail,tail.length)==total);
        System.arraycopy(tail,0,split,257,tail.length);
        check(java.util.Arrays.equals(signal,split));
        short[] loud={32767,-32768,-32768,32767,0};
        gate.resetFilter();
        gate.filter(loud,4);
        check(loud[1]==-32768&&loud[4]==0);
        for(int i=0;i<60;i++)frame(gate,740+i%20);
        check(!frame(gate,765)&&frame(gate,975));
    }
    public static void main(String[] args){
        noisySpeech();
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
