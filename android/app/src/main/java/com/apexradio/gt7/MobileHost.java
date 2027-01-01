package com.apexradio.gt7;

import android.content.*;
import android.util.Log;
import com.chaquo.python.*;
import com.chaquo.python.android.AndroidPlatform;
import org.json.*;
import java.io.*;
import java.net.*;
import java.security.SecureRandom;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicLong;

public final class MobileHost {
    private final RaceService service;
    private final License license;
    private final SpeechBridge speech;
    private static final ExecutorService lifecycle=Executors.newSingleThreadExecutor();
    private final AtomicLong dropped=new AtomicLong();
    // Preserve short stalls for lap analysis. Only the live consumer filters by age.
    private final ThreadPoolExecutor feed=new ThreadPoolExecutor(1,1,0,TimeUnit.SECONDS,
        new ArrayBlockingQueue<Runnable>(180),(task,pool)->{
            if(pool.isShutdown())return;
            if(pool.getQueue().poll()!=null)dropped.incrementAndGet();
            if(!pool.isShutdown())pool.execute(task);
        });
    volatile boolean closed,ready,failed;
    volatile String recording;
    private volatile PyObject engine;
    MobileHost(RaceService service,License license){
        this.service=service;this.license=license;speech=new SpeechBridge(service);
    }
    static synchronized Python python(Context c){
        if(!Python.isStarted())Python.start(new AndroidPlatform(c.getApplicationContext()));
        return Python.getInstance();
    }
    static String archive(Context c,String name)throws IOException{
        File file=new File(c.getCacheDir(),name);
        try(InputStream in=c.getAssets().open(name);OutputStream out=new FileOutputStream(file)){
            byte[] buf=new byte[65536];int n;
            while((n=in.read(buf))!=-1)out.write(buf,0,n);
        }
        return file.getAbsolutePath();
    }
    void start(){
        lifecycle.execute(()->{
            if(closed)return;
            try{
                Python runtime=python(service);
                engine=runtime.getModule("mobile_engine");
                if(!closed)runtime.getModule("mobile_boot").callAttr("start",archive(service,"engine.zip"),
                    new File(service.getFilesDir(),"engine").getAbsolutePath(),
                    new File(service.getFilesDir(),"races").getAbsolutePath(),this);
            }catch(Exception ex){
                failed=true;
                Log.e("ApexHost","Panel failed: "+ex.getClass().getSimpleName());
            }finally{ready=false;engine=null;}
        });
    }
    public void ready(String ignored){
        if(closed){stopEngine();return;}
        ready=true;
    }
    public void selectFormat(String mode){if(!closed)service.selectFormat(mode);}
    public void capture(String id){recording=closed||id==null||id.isEmpty()?null:id;}
    public String decodeCapture(String encoded)throws JSONException{
        // Replay runs off the receiver thread. Never reuse live sequence state.
        byte[] packet=java.util.Base64.getDecoder().decode(encoded);
        Telemetry.Frame f=new Telemetry.Decoder().decode(packet,0);
        return f==null?"":payload(f,false);
    }
    String pair(){
        PyObject host=engine;
        if(!ready||host==null||closed)return "";
        try{return host.callAttr("pair").toString();}catch(Exception e){return "";}
    }
    public String speak(String lang,String text){return closed?"":speech.speak(lang,text);}
    public String license(String code)throws Exception{return license.panel(code,UiLanguage.read(service));}
    private BotService.Link bot;
    public String relay()throws Exception{
        BotService.Link link;
        synchronized(this){
            if(closed||bot!=null)return "{}";
            bot=link=new BotService.Link(service);
        }
        // Never hold the shutdown lock while waiting for the Node handshake.
        return BotService.launch(link);
    }
    public synchronized void stopRelay(){if(bot!=null){bot.close();bot=null;}}
    private static JSONArray wheelData(float[] array)throws JSONException{
        JSONArray res=new JSONArray();
        for(float f:array)res.put(Float.isFinite(f)?(Object)f:JSONObject.NULL);
        return res;
    }
    private static Object extValue(float n){
        return Float.isFinite(n)?(Object)(double)n:JSONObject.NULL;
    }
    private static JSONArray vector(java.nio.ByteBuffer b,int offset,int count){
        JSONArray values=new JSONArray();
        for(int i=0;i<count;i++)values.put(extValue(b.getFloat(offset+i*4)));
        return values;
    }
    private static JSONObject groupA(Telemetry.Frame f)throws JSONException{
        java.nio.ByteBuffer b=f.groupA;
        if(b==null)return null;
        int suggested=(b.get(0x90)&255)>>4;
        float boost=b.getFloat(0x50);
        JSONObject a=new JSONObject().put("v",1)
            .put("suggestedGear",f.gear>=1&&f.gear<=10&&suggested>=1&&suggested<=10?suggested:JSONObject.NULL)
            .put("rpmLow",b.getShort(0x88)==0?JSONObject.NULL:b.getShort(0x88))
            .put("rpmHigh",b.getShort(0x8a)==0?JSONObject.NULL:b.getShort(0x8a))
            .put("boost",(f.flags&16)!=0&&boost>0?extValue(boost-1):JSONObject.NULL)
            .put("oilPressure",extValue(b.getFloat(0x54)))
            .put("clutch",extValue(b.getFloat(0xf4))).put("engagement",extValue(b.getFloat(0xf8)))
            .put("transRpm",extValue(b.getFloat(0xfc))).put("gearRatios",vector(b,0x104,8))
            .put("velocity",vector(b,0x10,3)).put("rotation",vector(b,0x1c,3))
            .put("orientation",extValue(b.getFloat(0x28))).put("angularVelocity",vector(b,0x2c,3))
            .put("bodyHeight",extValue(b.getFloat(0x38))).put("roadPlane",vector(b,0x94,3))
            .put("roadDistance",extValue(b.getFloat(0xa0))).put("wheelOmega",vector(b,0xa4,4))
            .put("wheelRadius",vector(b,0xb4,4)).put("suspension",vector(b,0xc4,4));
        String[] bits={"turbo","limiter","handbrake","lights","highBeam","lowBeam","asmBit","tcsBit"};
        for(int i=0;i<bits.length;i++)a.put(bits[i],(f.flags>>(i+4))&1);
        return a;
    }
    private String payload(Telemetry.Frame f)throws JSONException{
        return payload(f,true);
    }
    private String payload(Telemetry.Frame f,boolean live)throws JSONException{
        return new JSONObject().put("seq",Integer.toUnsignedLong(f.seq)).put("car",f.carId).put("flags",f.flags)
            .put("_tail",f.tail==null?null:java.util.Base64.getEncoder().encodeToString(f.tail))
            .put("_yaw",f.tail==null?null:extValue(f.yaw))
            .put("lap",f.lap).put("total",f.totalLaps).put("speed",f.speedKmh).put("rpm",f.rpm)
            .put("nativeFinish",live&&service.nativeFinish(f)?Boolean.TRUE:null)
            .put("gear",f.gear==0?"R":f.gear==15?"N":Integer.toString(f.gear))
            .put("gas",100*f.throttle).put("brake",100*f.brake).put("fuel",f.fuel).put("capacity",f.capacity)
            .put("pos",new JSONArray().put(f.x).put(f.y).put(f.z)).put("gridPosition",f.grid).put("totalCars",f.totalCars)
            .put("tyres",wheelData(f.tyres)).put("wheelKmh",wheelData(f.wheels)).put("last",f.lastLapMs)
            .put("ext",groupA(f)).put("best",f.bestLapMs).toString();
    }
    void offer(Telemetry.Frame f){
        if(closed||!ready)return;
        feed.execute(()->{
            if(closed||!ready)return;
            try{
                String packet=f.datagram==null?null:java.util.Base64.getEncoder().encodeToString(f.datagram);
                if(!engine.callAttr("feed",payload(f),f.receivedNanos,dropped.get(),f.recording,packet).toBoolean())
                    dropped.incrementAndGet();
            }catch(Exception ignored){dropped.incrementAndGet();}
        });
    }
    private void stopEngine(){
        PyObject host=engine;
        if(host!=null)try{host.callAttr("stop");}catch(Exception ignored){}
    }
    void close(){
        closed=true;ready=false;feed.shutdownNow();speech.close();
        stopRelay();new Thread(this::stopEngine).start();
    }
}
