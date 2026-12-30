package com.apexradio.gt7;

import android.Manifest;
import android.app.ActivityManager;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.*;
import android.webkit.*;
import org.json.*;
import java.io.*;
import java.util.concurrent.*;

/** Local panel only. No JavaScript object, external URL, arbitrary file path or PCM crosses this port. */
final class SpeechCommands {
    private static final ExecutorService WORK=Executors.newSingleThreadExecutor(r->new Thread(()->{
        android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND);
        r.run();
    },"ApexASR"));
    private final RaceService service;
    private final RacePanel panel;
    private final Handler main=new Handler(Looper.getMainLooper());
    private WebMessagePort port;
    private Object session;
    private SpeechModel model;
    private volatile int version;
    private volatile long muteUntil;
    private volatile boolean patterns;
    private boolean enabled;
    private long lastStart;
    SpeechCommands(RaceService service,RacePanel panel){this.service=service;this.panel=panel;}

    void connect(WebView view){
        if(port!=null||service.closed)return;
        WebMessagePort[] pair=view.createWebMessageChannel();
        port=pair[0];
        port.setWebMessageCallback(new WebMessagePort.WebMessageCallback(){
            @Override public void onMessage(WebMessagePort source,WebMessage message){
                String data=message.getData();
                if(source!=port||data==null||data.length()>256||service.closed)return;
                try{receive(new JSONObject(data));}catch(JSONException invalid){/* Not a supported command. */}
            }
        });
        view.postWebMessage(new WebMessage("apex-vosk",new WebMessagePort[]{pair[1]}),Uri.parse(PanelActivity.LOCAL));
    }
    private File root(){return new File(service.getNoBackupFilesDir(),"speech-model");}
    private void receive(JSONObject msg)throws JSONException{
        String op=msg.optString("op");
        if("patterns".equals(op)){
            if(model!=null)patterns=msg.optBoolean("enabled",false);
            return;
        }
        if("mute".equals(op)){
            if(enabled)muteUntil=SystemClock.elapsedRealtime()+Math.max(0,Math.min(15000,msg.optInt("ms",800)));
            return;
        }
        if("stop".equals(op)){stop();return;}
        PanelActivity owner=panel.visibleOwner();
        if(owner==null)return;
        if("remove".equals(op)){
            stop();
            int id=version;
            WORK.execute(()->{
                try{SpeechModel.remove(root());state(id,"removed",-1);}
                catch(IOException e){state(id,"error",-1);}
            });
            return;
        }
        if(!"start".equals(op))return;
        cancel();
        session=msg.opt("sessionId");
        String lang=msg.optString("lang");
        long now=SystemClock.elapsedRealtime();
        if(!lang.matches("en|uk|ru")||lastStart>0&&now-lastStart<500){send("error",-1);return;}
        lastStart=now;
        model=new SpeechModel(root(),lang);
        patterns=msg.optBoolean("patterns",false);
        int id=version;
        if(service.checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED)approve(id);
        else if(!owner.requestCommands(id))deny(id);
    }
    void deny(int id){if(id==version){cancel();send("permission",-1);}}
    void approve(int id){
        if(id!=version||service.closed||model==null||enabled)return;
        if(panel.visibleOwner()==null){deny(id);return;}
        try{service.microphone(true);}
        catch(RuntimeException unavailable){deny(id);return;}
        enabled=true;
        send("loading",-1);
        SpeechModel selected=model;
        WORK.execute(()->run(id,selected));
    }
    private void run(int id,SpeechModel selected){
        try{
            // Never download or construct a new decoder during a hot lap.
            String reason=null;
            while(active(id)){
                String wait=blocked(true);
                if(wait==null)break;
                if(!wait.equals(reason)){state(id,wait,-1);reason=wait;}
                Thread.sleep(1500);
            }
            if(!active(id))return;
            File folder=selected.install(new SpeechModel.Observer(){
                @Override public void check()throws InterruptedIOException{
                    if(!active(id))throw new InterruptedIOException();
                }
                @Override public void progress(int n){state(id,n==100?"loading":"download",n);}
            });
            new SpeechInput(this,id).listen(folder);
        }catch(Exception|LinkageError|OutOfMemoryError failure){
            // Do not log recognition text or native exception details.
        }finally{
            main.post(()->{if(active(id)){cancel();send("error",-1);}});
        }
    }
    String blocked(boolean loading){
        if(Build.VERSION.SDK_INT>=29&&service.getSystemService(PowerManager.class).getCurrentThermalStatus()
                >=PowerManager.THERMAL_STATUS_SEVERE)return "hot";
        ActivityManager.MemoryInfo info=new ActivityManager.MemoryInfo();
        service.getSystemService(ActivityManager.class).getMemoryInfo(info);
        if(info.lowMemory||info.availMem<info.threshold+(loading?360L:90L)*1024*1024)return "busy";
        Telemetry.Frame f=service.frame;
        return loading&&f!=null&&f.driving&&!f.paused&&f.speedKmh>2?"busy":null;
    }
    boolean active(int id){return !service.closed&&id==version;}
    boolean muted(){return SystemClock.elapsedRealtime()<muteUntil;}
    boolean patterns(){return patterns;}
    void result(int id,String text,boolean partial,double confidence,long stamp,String pattern){
        main.post(()->{
            if(!active(id)||muted()||SystemClock.elapsedRealtime()-stamp>800)return;
            try{
                JSONObject msg=new JSONObject().put("text",text).put("partial",partial);
                if(confidence>=0&&confidence<=1)msg.put("confidence",confidence);
                if(patterns&&!partial&&!pattern.isEmpty())msg.put("pattern",pattern);
                post(msg);
            }catch(JSONException ignored){}
        });
    }
    private void post(JSONObject data)throws JSONException{
        if(port!=null)try{port.postMessage(new WebMessage(data.put("sessionId",session).toString()));}
        catch(IllegalStateException gone){disconnect();}
    }
    void state(int id,String value,int percent){main.post(()->{if(active(id))send(value,percent);});}
    private void send(String value,int percent){
        try{
            JSONObject msg=new JSONObject().put("state",value);
            if(percent>=0)msg.put("percent",percent);
            post(msg);
        }catch(JSONException ignored){}
    }
    private void cancel(){
        version++;
        model=null;
        patterns=false;
        muteUntil=0;
        if(enabled){
            enabled=false;
            try{service.microphone(false);}
            catch(RuntimeException unavailable){/* The OS may already be stopping the foreground service. */}
        }
    }
    void stop(){cancel();send("off",-1);}
    void disconnect(){
        cancel();
        if(port!=null){port.close();port=null;}
    }
    void close(){disconnect();main.removeCallbacksAndMessages(null);}
}
