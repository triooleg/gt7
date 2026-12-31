package com.apexradio.gt7;

import android.os.Debug;
import android.os.Process;
import java.io.File;
import java.lang.reflect.Method;
import java.util.Arrays;
import java.util.concurrent.locks.LockSupport;
import org.json.*;

/** Isolated Java path only. No sockets, audio, service or user profiles. */
public final class Bench {
    private final Bench service = this;
    private boolean nativeFinish(Telemetry.Frame f) { return false; }
    // INSERT_MOBILE_SERIALIZER

    private static double p95(long[] values) {
        Arrays.sort(values);
        return values[(int)Math.ceil(values.length*.95)-1] / 1e6;
    }

    public static void main(String[] args) throws Exception {
        int count=Integer.parseInt(args[0]), hz=Integer.parseInt(args[1]);
        System.setProperty("gt7.ext",args[2]);
        Method packet=TelemetryTest.class.getDeclaredMethod("packet",int.class,int.class,int.class,float.class);
        packet.setAccessible(true);
        byte[][] rows=new byte[1200][];
        for(int i=0;i<rows.length;i++)rows[i]=(byte[])packet.invoke(null,i,1,i<10?1:2,30f);
        Bench bridge=new Bench();
        Coach coach=new Coach(new File(args[3]),(k,v)->{});
        Telemetry.Decoder decoder=new Telemetry.Decoder();
        long[] latency=new long[count], endToEnd=new long[count];
        long bytes=0, misses=0;
        long pss0=Debug.getPss(), peak=pss0;
        long cpu0=Process.getElapsedCpuTime(), start=System.nanoTime();
        for(int i=0;i<count;i++){
            int idx=i%rows.length;
            long due=start+i*1_000_000_000L/hz;
            long wait;
            while((wait=due-System.nanoTime())>0)LockSupport.parkNanos(wait);
            long now=System.nanoTime();
            if(idx==0)decoder=new Telemetry.Decoder();
            Telemetry.Frame f=decoder.decode(rows[idx],now/1_000_000L);
            if(f==null||f.seq!=idx)throw new AssertionError("decode "+i);
            f.receivedNanos=now;
            String payload=bridge.payload(f);
            if(i==0 && new JSONObject(payload).has("ext")!=Boolean.parseBoolean(args[2]))
                throw new AssertionError("extension mode mismatch");
            bytes+=payload.length();
            coach.accept(f,now/1_000_000L);
            long end=System.nanoTime();
            latency[i]=end-now;
            endToEnd[i]=end-due;
            if(endToEnd[i]>1_000_000_000L/hz)misses++;
            if((i+1)%(5*hz)==0)peak=Math.max(peak,Debug.getPss());
        }
        double seconds=(System.nanoTime()-start)/1e9;
        long cpu=Process.getElapsedCpuTime()-cpu0, pss1=Debug.getPss();
        System.out.println(new JSONObject().put("frames",count).put("hz",hz).put("seconds",seconds)
            .put("cpuMs",cpu).put("cpuOneCorePct",cpu/seconds/10).put("pssStartKiB",pss0)
            .put("pssEndKiB",pss1).put("maxSampledPssKiB",Math.max(peak,pss1))
            .put("workP95Ms",p95(latency)).put("scheduledToDoneP95Ms",p95(endToEnd))
            .put("missedDeadlines",misses).put("payloadChars",bytes));
    }
}
