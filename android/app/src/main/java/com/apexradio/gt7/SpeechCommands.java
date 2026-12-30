package com.apexradio.gt7;

import android.Manifest;
import android.app.ActivityManager;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.*;
import android.webkit.*;
import org.json.*;
import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.*;

/** Local panel only. No JavaScript object, external URL, arbitrary file path or PCM crosses this port. */
final class SpeechCommands {
    private static final ExecutorService WORK=Executors.newSingleThreadExecutor(r->new Thread(()->{
        android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND);
        r.run();
    },"ApexASR"));
    private static final ExecutorService CHECK=Executors.newSingleThreadExecutor(r->new Thread(()->{
        android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND);
        r.run();
    },"ApexASRProfile"));
    private final RaceService service;
    private final RacePanel panel;
    private final Handler main=new Handler(Looper.getMainLooper());
    private WebMessagePort port;
    private Object session;
    private volatile SpeechModel model;
    private SpeechModel trial;
    private String failure;
    private volatile boolean enabled;
    private boolean checking;
    private boolean requested;
    private volatile int version;
    private volatile long muteUntil;
    private volatile boolean patterns;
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
    private boolean onTrack(){
        Telemetry.Frame f=service.frame;
        return f!=null&&f.driving&&!f.paused;
    }
    private void profile(String lang,Object token){
        if(!lang.matches("en|uk|ru"))return;
        WebMessagePort target=port;
        if(checking){
            SpeechProfile p=new SpeechProfile();p.reason="busy";
            report(p,lang,token);return;
        }
        checking=true;
        int id=version;
        CHECK.execute(()->{
            SpeechProfile result;
            try{result=SpeechProfile.inspect(service,root(),new SpeechModel(root(),lang),true,
                    ()->!active(id)||enabled||onTrack());}
            catch(RuntimeException e){result=new SpeechProfile();}
            SpeechProfile ready=result;
            main.post(()->{
                checking=false;
                if(!service.closed&&target==port)report(ready,lang,token);
            });
        });
    }
    private void report(SpeechProfile p,String lang,Object token){
        try{post(p.json(lang,token));}catch(JSONException ignored){}
    }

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
        if("profile".equals(op)){profile(msg.optString("lang"),msg.opt("sessionId"));return;}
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
        requested="small".equals(msg.optString("variant"));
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
        boolean allowSmall=requested;
        WORK.execute(()->run(id,selected,allowSmall));
    }
    private void run(int id,SpeechModel base,boolean allowSmall){
        failure="error";trial=null;
        try{
            if(!active(id))return;
            SpeechProfile profile=SpeechProfile.inspect(service,root(),base,allowSmall,()->!active(id)||onTrack());
            if(!active(id))return;
            SpeechModel selected=profile.selected;
            if(!"ok".equals(profile.reason)){
                failure=profile.reason;
                main.post(()->{if(active(id))report(profile,base.lang,session);});
                return;
            }
            File folder=selected.prepare(new SpeechModel.Observer(){
                private long next;
                @Override public void check()throws InterruptedIOException{
                    if(!active(id))throw new InterruptedIOException();
                    if(onTrack()){failure="busy";throw new InterruptedIOException();}
                    long now=SystemClock.elapsedRealtime();
                    if(now>=next){
                        String block=blocked(true);
                        if(block!=null){failure=block;throw new InterruptedIOException();}
                        if(profile.network!=null&&!profile.network.equals(SpeechProfile.unmetered(service))){
                            failure="wifi";throw new InterruptedIOException();
                        }
                        next=now+1000;
                    }
                }
                @Override public HttpURLConnection open(URL url)throws IOException{
                    if(profile.network==null)throw new IOException();
                    return (HttpURLConnection)profile.network.openConnection(url);
                }
                @Override public void progress(int n){state(id,n==100?"loading":"download",n);}
            });
            if(!active(id))return;
            trial=selected;
            new SpeechInput(this,id).listen(folder);
        }catch(Exception|LinkageError|OutOfMemoryError error){
            if(active(id)&&trial!=null)discard(id);
        }finally{
            String reason=failure;
            main.post(()->{
                if(active(id)){
                    cancel();
                    try{post(new JSONObject().put("state","error").put("reason",reason));}
                    catch(JSONException ignored){}
                }
            });
        }
    }
    // Only called from the serial decoder worker. Existing, proven models survive a failed trial.
    void accepted(int id){
        if(!active(id)||trial==null)return;
        try{trial.accepted();}catch(IOException ignored){}
        trial=null;
    }
    void rejected(int id){
        if(active(id)){failure="slow";discard(id);}
    }
    private void discard(int id){
        if(trial==null)return;
        try{trial.rejected();}catch(IOException ignored){}
        if(trial.small){
            SpeechModel fallback=new SpeechModel(root(),trial.lang);
            SpeechProfile result=new SpeechProfile();
            result.installed=fallback.installed();result.bytes=fallback.remaining();result.reason=failure;
            main.post(()->{if(active(id))report(result,fallback.lang,session);});
        }
        trial=null;
    }
    String blocked(boolean loading){
        if(Build.VERSION.SDK_INT>=29&&service.getSystemService(PowerManager.class).getCurrentThermalStatus()
                >=PowerManager.THERMAL_STATUS_SEVERE)return "hot";
        ActivityManager.MemoryInfo info=new ActivityManager.MemoryInfo();
        service.getSystemService(ActivityManager.class).getMemoryInfo(info);
        if(info.lowMemory||info.availMem<info.threshold+(loading?360L:90L)*1024*1024)return "busy";
        Telemetry.Frame f=service.frame;
        return loading&&f!=null&&f.driving&&!f.paused?"busy":null;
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
        if(port!=null)try{
            if(!data.has("sessionId"))data.put("sessionId",session);
            port.postMessage(new WebMessage(data.toString()));
        }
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
