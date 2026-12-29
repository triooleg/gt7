package com.apexradio.gt7;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.os.*;
import android.text.InputType;
import android.view.*;
import android.widget.*;
import java.util.*;

public final class MainActivity extends Activity {
    static final int BG=0xff0b0f14,CARD=0xff191f28,GREEN=0xffc0fc32,WHITE=0xfff4f7fa,GREY=0xffafbdcd,SOFT=0xff28323e;
    private SharedPreferences prefs;
    private License license;
    private boolean en;
    private final Handler handler=new Handler(Looper.getMainLooper());
    private TextView state,detail,speed,lap,coach,lead,sound,plan,stats;
    private EditText ip;
    private Button power,test,activate;
    private ModeBar modes;
    private long openUntil;
    private SeekBar slider;
    private final Button[] languages=new Button[3];
    private String language;
    private int dp(int value){return Math.round(value*getResources().getDisplayMetrics().density);}
    private String t(String uk,String english){return en?english:uk;}
    static String status(String s,boolean en){
        switch(s){
            case "searching":return en?"Looking for PS5":"Пошук PS5";
            case "waiting":return en?"Waiting for GT7":"Очікування GT7";
            case "receiving":return en?"GT7 connected":"GT7 підключено";
            case "stale":return en?"Restoring connection":"Відновлення зв’язку";
            case "error":return en?"Check Wi-Fi and PS5 IP":"Перевір Wi-Fi та IP PS5";
            default:return en?"Server stopped":"Сервер зупинено";
        }
    }
    GradientDrawable shape(int color,int radius){
        GradientDrawable g=new GradientDrawable();g.setColor(color);g.setCornerRadius(dp(radius));return g;
    }
    LinearLayout box(LinearLayout parent,boolean row){
        LinearLayout b=new LinearLayout(this);
        b.setOrientation(row?LinearLayout.HORIZONTAL:LinearLayout.VERTICAL);
        if(parent!=null){
            LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);
            p.topMargin=dp(row?4:12);parent.addView(b,p);
            if(!row){b.setPadding(dp(16),dp(12),dp(16),dp(14));b.setBackground(shape(CARD,18));}
            else b.setGravity(Gravity.CENTER_VERTICAL);
        }
        return b;
    }
    void add(LinearLayout b,View v){
        boolean row=b.getOrientation()==LinearLayout.HORIZONTAL;
        LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(row?0:-1,-2,row?1:0);
        if(row&&b.getChildCount()>0)p.leftMargin=dp(6);
        p.topMargin=dp(4);p.bottomMargin=dp(3);b.addView(v,p);
    }
    TextView text(LinearLayout b,String s,int size,int color){
        TextView v=new TextView(this);v.setTextSize(size);v.setTextColor(color);v.setText(s);
        if(size>=17)v.setTypeface(Typeface.DEFAULT_BOLD);add(b,v);return v;
    }
    Button btn(LinearLayout b,String label,View.OnClickListener action){
        Button v=new Button(this);v.setAllCaps(false);v.setTextSize(15);v.setText(label);
        v.setTextColor(WHITE);v.setMinHeight(dp(48));v.setPadding(dp(6),dp(8),dp(6),dp(8));
        v.setBackground(shape(SOFT,12));v.setOnClickListener(action);add(b,v);return v;
    }
    @Override protected void onCreate(Bundle saved){
        super.onCreate(saved);
        prefs=getSharedPreferences("radio",0);license=new License(this);
        en=prefs.getBoolean("en",!"ru".equals(java.util.Locale.getDefault().getLanguage()));language=prefs.getString("lang","uk");
        ScrollView scroll=new ScrollView(this);scroll.setBackgroundColor(BG);
        LinearLayout shell=box(null,false);shell.setBackgroundColor(BG);
        shell.setOnApplyWindowInsetsListener((v,i)->{
            v.setPadding(i.getSystemWindowInsetLeft(),i.getSystemWindowInsetTop(),i.getSystemWindowInsetRight(),i.getSystemWindowInsetBottom());return i;
        });
        LinearLayout page=box(null,false);page.setPadding(dp(16),dp(10),dp(16),dp(24));scroll.addView(page);
        modes=new ModeBar(this,en,false,v->openRemote(),null);
        shell.addView(modes,-1,-2);
        shell.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
        setContentView(shell);
        LinearLayout header=box(page,true);
        ImageView logo=new ImageView(this);logo.setImageDrawable(getApplicationInfo().loadIcon(getPackageManager()));
        header.addView(logo,dp(48),dp(48));
        TextView brand=text(header,"APEX RADIO",21,GREEN);brand.setTypeface(Typeface.DEFAULT,Typeface.BOLD_ITALIC);
        Button toggle=btn(header,en?"UA":"EN",v->{prefs.edit().putBoolean("en",!en).apply();recreate();});
        toggle.setLayoutParams(new LinearLayout.LayoutParams(dp(56),dp(48)));
        LinearLayout dash=box(page,false);
        state=text(dash,"",20,WHITE);detail=text(dash,"",14,GREY);
        LinearLayout live=box(dash,true);
        speed=text(live,"",26,WHITE);lap=text(live,"",16,GREY);lap.setGravity(Gravity.END);
        coach=text(dash,"",16,GREEN);
        stats=text(dash,"",14,GREY);
        power=btn(page,"",v->toggleServer());
        LinearLayout links=box(page,true);
        btn(links,t("Пульт ПК / Linux","PC / Linux remote"),v->remote());
        btn(links,"Discord · PS5",v->BotService.settings(this,en));
        LinearLayout net=box(page,false);
        text(net,t("Підключення PS5","PS5 connection"),18,WHITE);
        text(net,t("Телефон і PS5 мають бути в одній мережі. Вимкни інший сервер Apex Radio перед стартом.","Use the same network as your PS5. Stop any other Apex Radio server before starting."),14,GREY);
        ip=new EditText(this);ip.setTextColor(WHITE);ip.setHintTextColor(GREY);ip.setSingleLine(true);
        ip.setInputType(InputType.TYPE_CLASS_PHONE);ip.setText(prefs.getString("ip",""));
        ip.setHint(t("Автопошук або введи IP","Auto search or enter IP"));add(net,ip);
        LinearLayout audio=box(page,false);text(audio,t("Голос тренера","Coach voice"),18,WHITE);
        LinearLayout choices=box(audio,true);
        String[] labels={"UA","EN","RU"},codes={"uk","en","ru"};
        for(int i=0;i<3;i++){
            String code=codes[i];
            languages[i]=btn(choices,labels[i],v->{language=code;prefs.edit().putString("lang",code).apply();select();});
            languages[i].setTag(code);
        }
        select();sound=text(audio,"",14,GREY);
        test=btn(audio,t("Перевірити звук","Test sound"),v->{if(RaceService.live!=null)RaceService.live.test();});
        lead=text(audio,"",16,WHITE);slider=new SeekBar(this);slider.setMax(30);slider.setProgress(prefs.getInt("lead",550)/50);
        slider.setMinimumHeight(dp(44));slider.setProgressTintList(android.content.res.ColorStateList.valueOf(GREEN));
        slider.setThumbTintList(android.content.res.ColorStateList.valueOf(GREEN));add(audio,slider);
        slider.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener(){
            public void onProgressChanged(SeekBar b,int p,boolean fromUser){updateLead();}
            public void onStartTrackingTouch(SeekBar b){}
            public void onStopTrackingTouch(SeekBar b){}
        });updateLead();
        text(audio,t("Більше значення — раніші команди. Налаштовуй до запуску сервера.","Higher values give earlier cues. Adjust before starting the server."),14,GREY);
        LinearLayout info=box(page,false);
        plan=text(info,license.summary(en),15,WHITE);
        activate=btn(info,t("Ввести код ліцензії","Enter license code"),v->activate());
        String version="";
        try{version=getPackageManager().getPackageInfo(getPackageName(),0).versionName;}
        catch(android.content.pm.PackageManager.NameNotFoundException ignored){}
        text(page,"APEX RADIO    /    ANDROID   "+version+"   ·   BETA",12,GREY);
        new Thread(()->license.check(null)).start();
    }
    private void updateLead(){
        int value=slider.getProgress()*50;prefs.edit().putInt("lead",value).apply();
        lead.setText(t("Випередження  ·  ","Cue lead  ·  ")+value+t(" мс"," ms"));
    }
    private void select(){
        for(Button b:languages){
            boolean active=language.equals(b.getTag());
            b.setBackground(shape(active?GREEN:SOFT,12));b.setTextColor(active?BG:WHITE);
        }
    }
    private void remote(){
        EditText field=new EditText(this);field.setSingleLine(true);field.setHint("http://…:8787");
        field.setText(prefs.getString("remote",""));
        new AlertDialog.Builder(this).setTitle(t("Адреса пульта на ПК","Remote URL on PC"))
            .setMessage(t("Введи локальну адресу з вікна сервера без коду прив’язки. Для мікрофона потрібен HTTPS.",
                "Enter the local URL shown by the server without the pairing code. Microphone requires HTTPS."))
            .setView(field).setNegativeButton(android.R.string.cancel,null)
            .setPositiveButton(t("Відкрити","Open"),(d,b)->{
                String url=field.getText().toString().trim();
                if(url.isEmpty()||url.contains("@")||url.contains("?")||url.contains("#"))return;
                prefs.edit().putString("remote",url).apply();
                startActivity(new Intent(this,PanelActivity.class).putExtra("remote",url));
            }).show();
    }
    private void activate(){
        EditText input=new EditText(this);input.setSingleLine(true);
        input.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);
        new AlertDialog.Builder(this).setTitle(t("Ліцензія","License")).setView(input)
            .setNegativeButton(android.R.string.cancel,null).setPositiveButton(t("Активувати","Activate"),(d,w)->{
                String code=input.getText().toString().trim();activate.setEnabled(false);
                new Thread(()->{
                    boolean ok=license.check(code);
                    runOnUiThread(()->{
                        if(isDestroyed())return;
                        activate.setEnabled(true);
                        Toast.makeText(this,ok?license.summary(en):t("Перевір код та з’єднання","Check code and connection"),Toast.LENGTH_LONG).show();
                    });
                }).start();
            }).show();
    }
    private void openRemote(){
        if(RaceService.live!=null){
            if(openUntil!=0){openUntil=0;return;}
            openUntil=SystemClock.elapsedRealtime()+45000;
            return;
        }
        new AlertDialog.Builder(this).setTitle(t("Де працюватиме сервер?","Choose a server"))
            .setMessage(t("На телефоні сервер зупинено. Запусти його або підключися до сервера на ПК.",
                          "The phone server is off. Start it or connect to a computer."))
            .setPositiveButton(t("Цей телефон","This phone"),(d,w)->{
                if(!license.allowed()){Toast.makeText(this,license.summary(en),Toast.LENGTH_LONG).show();return;}
                if(RaceService.live==null)startLocal();
                else openRemote();
            }).setNeutralButton(t("ПК / Linux","PC / Linux"),(d,w)->remote())
            .setNegativeButton(android.R.string.cancel,null).show();
    }
    private void startLocal(){
        if(startReceiver())openUntil=SystemClock.elapsedRealtime()+45000;
    }
    private void toggleServer(){
        openUntil=0;
        if(RaceService.live!=null){stopService(new Intent(this,RaceService.class));return;}
        startReceiver();
    }
    private boolean startReceiver(){
        Intent i=new Intent(this,RaceService.class);

        String value=ip.getText().toString().trim();
        if(!value.isEmpty())try{Telemetry.privateAddress(value);}catch(Exception e){ip.setError(t("Введи локальну IPv4-адресу","Enter a local IPv4 address"));return false;}
        prefs.edit().putString("ip",value).apply();
        if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=0)
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},1);
        startForegroundService(i);return true;
    }
    static String time(int ms){
        return ms<=0?"—":String.format(Locale.ROOT,"%d:%02d.%03d",ms/60000,ms/1000%60,ms%1000);
    }
    static void set(TextView view,String text){if(!text.contentEquals(view.getText()))view.setText(text);}
    private boolean wasRunning;
    private long nextLicense;
    private final Runnable refresh=new Runnable(){
        public void run(){
            RaceService s=RaceService.live;boolean running=s!=null;
            long now=SystemClock.elapsedRealtime();
            if(nextLicense<=now){set(plan,license.summary(en));nextLicense=now+1000;}
            if(wasRunning!=running||power.length()==0){
                wasRunning=running;
                power.setText(running?t("Зупинити сервер","Stop server"):t("Запустити сервер","Start server"));
                power.setBackground(shape(running?SOFT:GREEN,14));power.setTextColor(running?WHITE:BG);
                ip.setEnabled(!running);slider.setEnabled(!running);for(Button b:languages)b.setEnabled(!running);
            }
            boolean ready=running&&s.mobile!=null&&s.mobile.ready;
            boolean failed=running&&s.mobile!=null&&s.mobile.failed;
            if(openUntil!=0){
                if(failed||now>=openUntil){
                    openUntil=0;
                    Toast.makeText(MainActivity.this,t("Перезапусти сервер","Restart the server"),Toast.LENGTH_LONG).show();
                }else if(ready){
                    openUntil=0;
                    startActivity(new Intent(MainActivity.this,PanelActivity.class));
                }
            }
            set(modes.status,openUntil!=0?t("Відкриваю пульт… Натисни ще раз, щоб скасувати","Opening remote… Tap again to cancel"):
                failed?t("Помилка пульта · перезапусти сервер","Remote error · restart server"):
                running&&!ready?t("Android · Підготовка пульта…","Android · Preparing remote…"):
                t("Сервер на телефоні · ","Phone server · ")+(running?t("працює","running"):t("зупинено","stopped")));
            power.setEnabled(running||license.allowed());power.setAlpha(power.isEnabled()?1f:.5f);
            Telemetry.Frame f=running?s.frame:null;
            set(state,status(running?s.status:"",en));
            set(detail,running&&!s.address.isEmpty()?"PS5   /   "+s.address:t("Локальний сервер  ·  Android","Local server  ·  Android"));
            set(speed,(f==null?"—":Math.round(f.speedKmh))+t(" км/год"," km/h"));
            set(lap,t("Коло  ","Lap  ")+(f==null||f.lap<1?"—":f.lap));
            stats.setVisibility(f==null?View.GONE:View.VISIBLE);
            if(f!=null){
                String fuel=f.capacity>0?"  ·  "+t("Пальне ","Fuel ")+Math.round(100*f.fuel/f.capacity)+"%":"";
                int left=Coach.remaining(f);
                String finish=left==1?t("\nОстаннє коло","\nFinal lap"):
                    left>1?t("\nКіл до фінішу: ","\nLaps to go: ")+left:"";
                set(stats,t("Газ ","Throttle ")+Math.round(f.throttle*100)+"%  ·  "+t("Гальмо ","Brake ")+Math.round(f.brake*100)+"%"+fuel
                    +"\n"+t("Останнє ","Last ")+time(f.lastLapMs)+"  ·  "+t("Найкраще ","Best ")+time(f.bestLapMs)+finish);
            }
            String tip=t("Очікування заїзду","Waiting for a run");
            if(f!=null&&f.paused)tip=t("Пауза","Paused");
            else if(f!=null&&f.driving){
                tip="ready".equals(s.coachState)?t("Тренер активний","Coach active"):t("Навчання · проїдь повне коло","Learning · complete a full lap");
                if(now-s.cueTime<1000)switch(s.cue){
                    case "brake":tip=t("ГАЛЬМУЙ","BRAKE");break;
                    case "gas":tip=t("ГАЗ","THROTTLE");break;
                    case "full":tip=t("ПОВНИЙ ГАЗ","FULL THROTTLE");break;
                }
            }
            set(coach,tip);
            String mode=running?s.sound():"";
            set(sound,!running?t("Вибери голос Android до старту.","Choose the Android voice language before starting."):
                "bundled".equals(mode)?t("Вбудований голос для команд. Для часу кіл встанови голос Android.","Built-in voice for cues. Install an Android voice for lap times."):
                "tones".equals(mode)?t("Немає локального голосу. Сигнали: низький — гальмо, високий — газ, подвійний — повний газ.","No local voice. Low tone for brake, high for throttle, double for full throttle."):
                "ready".equals(mode)?t("Голос готовий","Voice ready"):t("Підготовка голосу…","Preparing voice…"));
            test.setVisibility(running?View.VISIBLE:View.GONE);
            test.setEnabled(!"loading".equals(mode)&&(f==null||!f.driving||f.paused));
            handler.postDelayed(this,running?150:500);
        }
    };
    protected void onResume(){super.onResume();handler.post(refresh);}
    protected void onPause(){handler.removeCallbacks(refresh);super.onPause();}
}
