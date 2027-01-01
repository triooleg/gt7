package com.apexradio.gt7;

import android.app.*;
import android.content.*;
import android.os.*;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import java.net.*;
import java.util.*;
import java.util.concurrent.*;

public final class RaceService extends Service implements Telemetry.Listener {
    static volatile RaceService live;
    private final RacePanel panel=new RacePanel(this);
    RacePanel panel(){return panel;}
    void silenceBasic(){if(voice!=null)voice.silence();cue="";}
    volatile MobileHost mobile;
    static String newPin(){
        RaceService s=live;
        return s==null||s.mobile==null?"":s.mobile.pair();
    }
    volatile long frames;
    volatile Telemetry.Frame frame;
    private volatile Telemetry.Frame spokenFinish;
    boolean nativeFinish(Telemetry.Frame f){
        Telemetry.Frame spoken=spokenFinish;
        return spoken!=null && spoken.lap==f.lap && spoken.carId==f.carId && spoken.totalLaps==f.totalLaps;
    }
    volatile String status="searching", address="", coachState="learning", cue="";
    volatile long cueTime;
    volatile boolean closed;
    private boolean driving;
    private final Handler ui=new Handler(Looper.getMainLooper());
    private final ScheduledExecutorService jobs=Executors.newScheduledThreadPool(2);
    private Telemetry receiver;
    void selectFormat(String mode){if(receiver!=null&&!closed)receiver.requestFormat(mode);}
    @Override public String recording(){
        MobileHost host=mobile;
        return host==null||closed?null:host.recording;
    }
    private Coach coach;
    private final Coach.Worker coachWorker=new Coach.Worker();
    private Voice voice;
    private License license;
    private PowerManager.WakeLock wake;
    private WifiManager.MulticastLock multicast;
    private WifiManager.WifiLock wifi;
    private UiLanguage lang;
    private static final String CHANNEL="gt7-live";
    public IBinder onBind(Intent i){return null;}

    void refreshLanguage(){
        lang=UiLanguage.read(this);
        if(!closed)getSystemService(NotificationManager.class).notify(7,notification(MainActivity.status(status,lang),mic));
    }
    private boolean mic;
    // The default type set would include the microphone before the user opted in.
    void microphone(boolean enabled){
        if(closed||enabled==mic)return;
        foreground(enabled,notification(MainActivity.status(status,lang),enabled));
        mic=enabled;
    }
    private void foreground(boolean listening,Notification notification){
        if(Build.VERSION.SDK_INT<29){startForeground(7,notification);return;}
        int types=ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE|ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK;
        if(listening&&Build.VERSION.SDK_INT>=30)types|=ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
        startForeground(7,notification,types);
    }
    private Notification notification(String text,boolean listening){
        PendingIntent open=PendingIntent.getActivity(this,1,new Intent(this,MainActivity.class),PendingIntent.FLAG_IMMUTABLE);
        PendingIntent stop=PendingIntent.getService(this,2,new Intent(this,RaceService.class).setAction("stop"),PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder builder=new Notification.Builder(this,CHANNEL).setContentTitle("Apex Radio  •  GT7")
            .setSmallIcon(android.R.drawable.ic_media_play).setContentText(text).setOnlyAlertOnce(true)
            .setOngoing(true).setContentIntent(open).addAction(android.R.drawable.ic_delete,lang.text("Зупинити","Stop","Остановить"),stop);
        if(listening){
            PendingIntent off=PendingIntent.getService(this,3,new Intent(this,RaceService.class).setAction("mic-off"),PendingIntent.FLAG_IMMUTABLE);
            builder.setContentTitle("Apex Radio  •  "+(lang.text("Мікрофон","Microphone","Микрофон")))
                .addAction(android.R.drawable.ic_btn_speak_now,lang.text("Вимкнути мікрофон","Mic off","Выключить микрофон"),off);
        }
        return builder.build();
    }
    public int onStartCommand(Intent intent,int flags,int id){
        if(intent==null||"stop".equals(intent.getAction())){stopSelf();return START_NOT_STICKY;}
        if("mic-off".equals(intent.getAction())){
            if(live==this)panel.commands.stop();else stopSelf();
            return START_NOT_STICKY;
        }
        if(live==this)return START_NOT_STICKY;
        SharedPreferences prefs=getSharedPreferences("radio",0);
        lang=UiLanguage.read(this);
        NotificationManager manager=getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL,"GT7",NotificationManager.IMPORTANCE_LOW));
        foreground(false,notification(MainActivity.status(status,lang),false));
        license=new License(this);
        if(!license.allowed()){stopSelf();return START_NOT_STICKY;}
        wake=getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"ApexRadio:GT7");
        wake.acquire();
        WifiManager wm=(WifiManager)getApplicationContext().getSystemService(WIFI_SERVICE);
        if(wm!=null){
            wifi=wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF,"ApexRadio");
            wifi.acquire();
            multicast=wm.createMulticastLock("ApexRadio");
            multicast.acquire();
        }
        voice=new Voice(this,prefs.getString("lang","uk"));
        coach=new Coach(getFilesDir(),(key,value)->{
            long stamp=SystemClock.elapsedRealtime();
            Telemetry.Frame source=coach.source();
            long sampleNs=coach.sampleNanos();
            ui.post(()->{
                Telemetry.Frame current=frame;
                if(closed||panel.active()||current==null||!current.driving||current.paused||
                        source==null||source.carId!=current.carId||source.lap!=current.lap||
                        System.nanoTime()-sampleNs>180_000_000L)return;
                if("finish".equals(key)){
                    if(Coach.remaining(current)==value && current.brake<=.02f && current.throttle>=.92f &&
                            voice.cue(key,value))spokenFinish=current;
                    return;
                }
                cue=key;cueTime=stamp;
                voice.cue(key,value);
            });
        });
        coach.setLead(prefs.getInt("lead",550));
        receiver=new Telemetry(this);
        live=this;
        mobile=new MobileHost(this,license);
        mobile.start();
        jobs.execute(()->receiver.runOnWifi(prefs.getString("ip",""),RaceService::broadcast));
        jobs.scheduleWithFixedDelay(()->{
            license.check(null);
            if(!license.allowed())ui.post(this::stopSelf);
        },0,60,TimeUnit.SECONDS);
        return START_NOT_STICKY;
    }
    static String broadcast(){
        try{
            for(NetworkInterface ni:Collections.list(NetworkInterface.getNetworkInterfaces())){
                if(!ni.isUp()||!ni.getName().startsWith("wlan"))continue;
                for(InterfaceAddress a:ni.getInterfaceAddresses()){
                    if(a.getBroadcast()!=null&&a.getAddress().isSiteLocalAddress())return a.getBroadcast().getHostAddress();
                }
            }
        }catch(Exception ignored){}
        return "255.255.255.255";
    }
    public void onStatus(String next,String ip){
        if(closed)return;
        address=ip;status=next;
        if(!"receiving".equals(next)){
            frame=null;driving=false;
            // Silence immediately, but let the next sequence decide if a short stall is recoverable.
            if(!"stale".equals(next))offerCoach(null);
            ui.post(()->{if(!closed){voice.silence();cue="";}});
        }
        ui.post(()->{if(!closed)getSystemService(NotificationManager.class).notify(7,notification(MainActivity.status(next,lang),mic));});
    }
    public void onFrame(Telemetry.Frame f){
        if(closed)return;
        frames++;frame=f;
        if(!nativeFinish(f)||(!f.paused&&!f.driving))spokenFinish=null;
        if(mobile!=null)mobile.offer(f);
        boolean moving=f.driving&&!f.paused;
        if(!moving&&driving)ui.post(()->{if(!closed){voice.silence();cue="";}});
        driving=moving;
        offerCoach(f);
    }
    private void offerCoach(Telemetry.Frame f){
        coachWorker.offer(coach,f,()->coachState=coach.state());
    }
    String sound(){return voice.state();}
    void test(){if(!driving)voice.cue("test",0);}
    public void onDestroy(){
        closed=true;if(live==this)live=null;
        panel.close();
        if(receiver!=null)receiver.close();
        coachWorker.close();
        if(mobile!=null)mobile.close();
        jobs.shutdownNow();ui.removeCallbacksAndMessages(null);
        if(voice!=null)voice.close();
        if(multicast!=null&&multicast.isHeld())multicast.release();
        if(wifi!=null&&wifi.isHeld())wifi.release();
        if(wake!=null&&wake.isHeld())wake.release();
        stopForeground(true);super.onDestroy();
    }
}
