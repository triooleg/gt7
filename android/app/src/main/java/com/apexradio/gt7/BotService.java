package com.apexradio.gt7;

import android.app.*;
import android.content.*;
import android.os.*;
import android.text.InputType;
import android.view.WindowManager;
import android.widget.*;
import java.net.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.*;
import java.security.SecureRandom;
import org.json.JSONObject;

/** Isolate Node.js, its event loop and voice libraries from the UDP receiver. */
public final class BotService extends Service {
    private static final String CONFIG="discord.v1";
    // MIUI can reclaim a separate bound service during screen lock. Keep
    // the supervisor with RaceService and isolate only the Node child.
    private boolean started;
    private boolean destroyed;
    private volatile java.lang.Process child;
    private static boolean supported(Context c){
        return new File(c.getApplicationInfo().nativeLibraryDir,"libdavey.so").isFile();
    }
    static boolean configured(Context context){
        SharedPreferences prefs=context.getSharedPreferences(CONFIG,0);
        return prefs.contains("sealed")&&prefs.contains("channel");
    }
    static void settings(Activity a,UiLanguage lang){
        SharedPreferences prefs=a.getSharedPreferences(CONFIG,0);
        LinearLayout layout=new LinearLayout(a);layout.setOrientation(LinearLayout.VERTICAL);
        int pad=(int)(20*a.getResources().getDisplayMetrics().density);layout.setPadding(pad,0,pad,0);
        TextView help=new TextView(a);
        help.setText(!supported(a)?(lang.text("Локальний Discord потребує ARM. На цьому пристрої використовуй пульт ПК.","Local Discord requires an ARM phone. Use a PC remote on this device.","Локальный Discord требует ARM. На этом устройстве используй пульт ПК.")):
            (lang.text("Використовуй свого бота. Зайди до голосового каналу як власник бота. Зупини інші копії бота. Увімкни Discord у пульті заїзду.","Use your own bot. Join the voice channel as its owner. Stop any other copy of this bot. Turn Discord on in the race panel.","Используй своего бота. Войди в голосовой канал как владелец. Останови другие копии бота. Включи Discord на пульте заезда.")));
        layout.addView(help);
        TextView hints=new TextView(a);
        hints.setText(lang.text("Токен бота: Developer Portal → твій застосунок → Bot. ID каналу: увімкни режим розробника в Discord, затисни голосовий канал → Копіювати ID каналу.","Bot token: Developer Portal → your app → Bot. Channel ID: enable Developer Mode in Discord, then press and hold the voice channel → Copy Channel ID.","Токен бота в Developer Portal → приложение → Bot. Для ID канала включи режим разработчика Discord, удерживай голосовой канал → Скопировать ID канала."));
        hints.setPadding(0,pad/2,0,pad/2);
        layout.addView(hints);
        EditText token=new EditText(a), channel=new EditText(a);
        token.setHint(prefs.contains("sealed")?(lang.text("Новий токен (за потреби)","New token (optional)","Новый токен (необязательно)")):(lang.text("Токен бота","Bot token","Токен бота")));
        token.setSingleLine(true);token.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);
        token.setSaveEnabled(false);token.setImportantForAutofill(android.view.View.IMPORTANT_FOR_AUTOFILL_NO);
        channel.setHint(lang.text("ID голосового каналу","Voice channel ID","ID голосового канала"));channel.setInputType(InputType.TYPE_CLASS_NUMBER);
        channel.setText(prefs.getString("channel",""));layout.addView(token);layout.addView(channel);
        Button test=new Button(a);test.setText(lang.text("Перевірити аудіомодуль (офлайн)","Check audio engine (offline)","Проверить аудиомодуль офлайн"));
        layout.addView(test);
        test.setOnClickListener(v->{
            if(RaceService.live!=null){help.setText(lang.text("Зупини сервер перед тестом","Stop the local server before this test","Останови сервер перед тестом"));return;}
            test.setEnabled(false);help.setText(lang.text("Перевірка…","Testing…","Проверка…"));
            ResultReceiver callback=new ResultReceiver(new Handler(Looper.getMainLooper())){
                protected void onReceiveResult(int result,Bundle data){
                    if(a.isDestroyed()||test.isEnabled())return;
                    test.setEnabled(true);
                    help.setText(result==1?(supported(a)?"Discord · Opus + DAVE OK":"Discord · Opus OK · DAVE — ARM"):
                        (lang.text("Помилка перевірки","Offline test failed","Ошибка проверки")));
                }
            };
            test.postDelayed(()->{if(!test.isEnabled())callback.send(0,null);},25000);
            a.startService(new Intent(a,BotService.class).putExtra("test",callback));
        });
        ScrollView scroll=new ScrollView(a);scroll.addView(layout);
        AlertDialog dialog=new AlertDialog.Builder(a).setTitle("Discord · PS5").setView(scroll)
            .setPositiveButton(lang.text("Зберегти","Save","Сохранить"),null)
            .setNeutralButton(lang.text("Видалити","Forget","Забыть"),(d,w)->{
                prefs.edit().clear().apply();
                RaceService race=RaceService.live;
                if(race!=null&&race.mobile!=null)race.mobile.stopRelay();
                a.stopService(new Intent(a,BotService.class));
            })
            .setNegativeButton(android.R.string.cancel,null).create();
        dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        dialog.show();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(supported(a));
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->{
            String value=token.getText().toString().trim(),id=channel.getText().toString().trim();
            if(!id.matches("[1-9][0-9]{14,21}")){channel.setError("ID");return;}
            if(!(value.isEmpty()&&prefs.contains("sealed"))&&!value.matches("[!-~]{20,1024}")){token.setError("Token");return;}
            try{
                SharedPreferences.Editor edit=prefs.edit().putString("channel",id);
                if(!value.isEmpty())edit.putString("sealed",License.encrypt(value));
                if(!edit.commit())throw new IOException();token.setText("");dialog.dismiss();
            }catch(Exception failure){help.setText(lang.text("Не вдалося зберегти токен","Could not save token","Не удалось сохранить токен"));}
        });
    }
    // The foreground receiver owns the separate voice process via this binding.
    // An ordinary started service can be stopped when Android backgrounds the UI.
    static final class Link implements ServiceConnection {
        private final RaceService service;
        private boolean bound;
        private Bundle configuration;
        private final CountDownLatch signal=new CountDownLatch(1);
        private volatile boolean ready;
        Link(RaceService service){this.service=service;}
        public synchronized void onServiceConnected(ComponentName name,IBinder binder){
            if(!bound||configuration==null)return;
            Message message=Message.obtain(null,1);
            message.setData(configuration);
            configuration=null;
            try{new Messenger(binder).send(message);}
            catch(RemoteException failure){signal.countDown();}
        }
        public void onServiceDisconnected(ComponentName name){signal.countDown();}
        public void onBindingDied(ComponentName name){signal.countDown();}
        synchronized boolean bind(Bundle config){
            if(service.closed||signal.getCount()==0)return false;
            configuration=config;
            bound=service.bindService(new Intent(service,BotService.class),this,Context.BIND_AUTO_CREATE);
            return bound;
        }
        synchronized void close(){
            configuration=null;
            signal.countDown();
            if(bound){bound=false;service.unbindService(this);}
        }
    }
    static String launch(Link link)throws Exception{
        Context c=link.service;
        if(!supported(c)||!c.getSharedPreferences(CONFIG,0).contains("sealed"))return "{}";
        byte[] bytes=new byte[32];new SecureRandom().nextBytes(bytes);
        String secret=android.util.Base64.encodeToString(bytes,android.util.Base64.NO_WRAP);
        int port;
        try(ServerSocket probe=new ServerSocket(0,1,InetAddress.getByName("127.0.0.1"))){port=probe.getLocalPort();}
        // A framework Messenger is parcelable without the app class loader.
        Messenger ready=new Messenger(new Handler(Looper.getMainLooper(),ack->{
            link.ready=ack.what==1;link.signal.countDown();return true;
        }));
        // Binding intents are identified without extras. Deliver the per-run
        // loopback credentials directly to the private service after binding.
        Bundle config=new Bundle();
        config.putInt("port",port);
        config.putString("secret",secret);
        config.putParcelable("ready",ready);
        if(!link.bind(config)||!link.signal.await(25,TimeUnit.SECONDS)||!link.ready)return "{}";
        return new JSONObject().put("port",port).put("secret",secret).toString();
    }
    public IBinder onBind(Intent intent){
        return new Messenger(new Handler(Looper.getMainLooper(),message->{
            if(!started&&message.what==1){
                started=true;
                Intent request=new Intent().putExtras(message.getData());
                new Thread(()->run(request),"discord-runtime").start();
            }
            return true;
        })).getBinder();
    }
    public int onStartCommand(Intent intent,int flags,int id){
        if(started||intent==null)return START_NOT_STICKY;
        started=true;
        new Thread(()->run(intent),"discord-runtime").start();
        return START_NOT_STICKY;
    }
    private void run(Intent intent){
        ResultReceiver test=intent.getParcelableExtra("test");
        boolean ok=false;
        try{
            String libs=getApplicationInfo().nativeLibraryDir;
            File bot=new File(getFilesDir(),"bot");
            MobileHost.python(this).getModule("mobile_boot").callAttr("extract",
                MobileHost.archive(this,"bot.zip"),bot.getAbsolutePath());
            File launcher=new File(libs,"libapexnode.so");
            if(!launcher.isFile())throw new IOException();
            ProcessBuilder builder=new ProcessBuilder(launcher.getAbsolutePath(),
                new File(bot,"mobile.cjs").getAbsolutePath(),test==null?"stdin":"selftest");
            if(supported(this))builder.command().add(new File(libs,"libdavey.so").getAbsolutePath());
            else if(test==null)throw new IOException();
            builder.environment().put("LD_LIBRARY_PATH",libs);
            builder.directory(bot);
            java.lang.Process proc=builder.start();
            synchronized(this){
                if(destroyed){proc.destroyForcibly();return;}
                child=proc;
            }
            try(OutputStream out=proc.getOutputStream()){
                if(test==null){
                    SharedPreferences prefs=getSharedPreferences(CONFIG,0);
                    JSONObject json=new JSONObject().put("token",License.decrypt(prefs.getString("sealed","")))
                        .put("channel",prefs.getString("channel","")).put("port",intent.getIntExtra("port",0))
                        .put("secret",intent.getStringExtra("secret"));
                    out.write(json.toString().getBytes(StandardCharsets.UTF_8));
                }
            }
            if(test==null){
                Messenger ready=intent.getParcelableExtra("ready");
                if(proc.getInputStream().read()!=1)throw new IOException();
                ready.send(Message.obtain(null,1));
            }else if(!proc.waitFor(20,TimeUnit.SECONDS))throw new IOException();
            int result=proc.waitFor();
            ok=result==0;if(test!=null)android.util.Log.i("ApexProbe","result "+result);
        }catch(Exception failure){if(test!=null)android.util.Log.e("ApexProbe","Test failed");}
        java.lang.Process current=child;
        if(current!=null)current.destroyForcibly();
        if(test!=null)test.send(ok?1:0,null);
        stopSelf();
    }
    @Override public synchronized void onDestroy(){
        destroyed=true;
        super.onDestroy();
        if(child!=null)child.destroyForcibly();
        child=null;
    }
}
