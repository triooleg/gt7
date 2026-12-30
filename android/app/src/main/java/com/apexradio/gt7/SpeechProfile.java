package com.apexradio.gt7;

import android.app.ActivityManager;
import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.os.PowerManager;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.util.function.BooleanSupplier;

/** Admission for Vosk Small. Tiers describe headroom, not permission to install other engines. */
final class SpeechProfile {
    static final long MIB=1024L*1024;
    static final long RESERVE=360*MIB;
    long total,available,threshold,disk,bytes;
    int thermal,cores,benchMs;
    boolean low,installed,busy,abi,wide;
    Network network;
    SpeechModel selected;
    boolean arm64,small;
    String device="",tier="lite",reason="error";
    private static volatile int sink;

    static Network unmetered(Context context){
        ConnectivityManager cm=context.getSystemService(ConnectivityManager.class);
        Network network=cm.getActiveNetwork();
        NetworkCapabilities cap=network==null?null:cm.getNetworkCapabilities(network);
        return cap!=null&&!cap.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)
                &&cap.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                &&cap.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)?network:null;
    }

    // Fixed work, no recording, no downloaded weights. Stop between small blocks on a race start.
    static int benchmark(BooleanSupplier stop){
        float[] pcm=new float[1024],filter=new float[32];
        for(int i=0;i<pcm.length;i++)pcm[i]=(i*31%257-128)/128f;
        for(int i=0;i<filter.length;i++)filter[i]=(i%5-2)*.03125f;
        long start=System.nanoTime();
        for(int block=0;block<48;block++){
            if(stop.getAsBoolean())return 0;
            for(int i=32;i<pcm.length;i++){
                float sum=0;
                for(int tap=0;tap<32;tap++)sum+=filter[tap]*pcm[i-tap];
                pcm[i]=sum+pcm[i]*.75f;
            }
            sink=Float.floatToIntBits(pcm[pcm.length-1]);
            if(System.nanoTime()-start>200_000_000L)return 201;
        }
        return 1+(int)((System.nanoTime()-start)/1_000_000L);
    }

    void evaluate(boolean networkOK){
        tier="lite";
        if(busy)reason="busy";
        else if(!abi)reason="abi";
        else if(thermal>=3)reason="hot";
        else if(low||available<threshold+RESERVE)reason="memory";
        else if(small&&available<threshold+1024*MIB)reason="memory";
        else if(!installed&&disk<(selected==null?SpeechModel.SPACE:selected.space()))reason="space";
        else if(benchMs>200)reason="slow";
        else if(bytes>0&&!networkOK)reason="wifi";
        else reason="ok";
        if(benchMs<=0||benchMs>200||!abi||thermal>=2||low||available<threshold+RESERVE)return;
        long free=available-threshold;
        // Manufacturers report nominal decimal RAM; Android reports a lower usable value.
        if(wide&&total>=10_000*MIB&&free>=2048*MIB&&cores>=6&&benchMs<=15)tier="premium";
        else if(total>=4500*MIB&&free>=768*MIB&&cores>=4&&benchMs<=60)tier="standard";
    }

    boolean preferSmall(SpeechModel candidate,boolean requested){
        return !installed&&arm64&&!candidate.failedProbe()&&
            (candidate.installed()||requested&&"premium".equals(tier)&&disk>=candidate.space());
    }

    static SpeechProfile inspect(Context context,File root,SpeechModel model,boolean requested,BooleanSupplier stop){
        SpeechProfile p=new SpeechProfile();
        p.device=Build.MODEL;
        p.cores=Runtime.getRuntime().availableProcessors();
        for(String arch:Build.SUPPORTED_ABIS){
            if("arm64-v8a".equals(arch))p.arm64=true;
            if("arm64-v8a".equals(arch)||"x86_64".equals(arch))p.wide=true;
            if(p.wide||"armeabi-v7a".equals(arch))p.abi=true;
        }
        p.disk=(root.isDirectory()?root:root.getParentFile()).getUsableSpace();
        if("uk".equals(model.lang)&&p.arm64&&!model.installed()){
            SpeechModel larger=new SpeechModel(root,model.lang,true);
            if(larger.installed()&&!larger.failedProbe()){
                model=larger;
                p.small=true;
            }
        }
        p.selected=model;
        p.installed=model.installed();
        p.bytes=model.remaining();
        p.refresh(context);
        p.busy=stop.getAsBoolean();
        p.evaluate(true);
        if("ok".equals(p.reason)){
            p.benchMs=benchmark(stop);
            p.busy=p.benchMs==0||stop.getAsBoolean();
            p.refresh(context);
            p.evaluate(true);
            if("uk".equals(model.lang)){
                SpeechModel larger=new SpeechModel(root,model.lang,true);
                if(p.preferSmall(larger,requested)){
                    p.small=true;
                    p.selected=larger;
                    p.installed=larger.installed();
                    p.bytes=larger.remaining();
                }
            }
            if(p.bytes>0)p.network=unmetered(context);
            p.evaluate(p.network!=null);
        }
        return p;
    }

    private void refresh(Context context){
        if(Build.VERSION.SDK_INT>=29)thermal=context.getSystemService(PowerManager.class).getCurrentThermalStatus();
        ActivityManager.MemoryInfo info=new ActivityManager.MemoryInfo();
        context.getSystemService(ActivityManager.class).getMemoryInfo(info);
        total=info.totalMem;available=info.availMem;threshold=info.threshold;low=info.lowMemory;
    }

    JSONObject json(String lang,Object session)throws JSONException{
        return new JSONObject().put("state","profile").put("sessionId",session).put("lang",lang)
                .put("tier",tier).put("allowed","ok".equals(reason)).put("reason",reason)
                .put("installed",installed).put("bytes",bytes).put("ramMB",total/MIB)
                .put("freeMB",available/MIB).put("diskMB",disk/MIB).put("benchMs",benchMs)
                .put("variant",small?"small":"base").put("device",device).put("cores",cores).put("thermal",thermal);
    }
}
