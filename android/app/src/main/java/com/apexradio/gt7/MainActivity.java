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
    static final int BG=0xff0d1117,CARD=0xff171e27,GREEN=0xffc0fc42,WHITE=0xfff4f7fa,GREY=0xffafbdcd,SOFT=0xff28323e;
    private SharedPreferences prefs;
    private License license;
    private UiLanguage lang;
    private final Handler handler=new Handler(Looper.getMainLooper());
    private TextView state,detail,speed,lap,coach,lead,sound,plan,stats;
    private EditText ip;
    private Button power,test,activate,networkRow,voiceRow,botRow;
    private Button copySerial,refreshLicense;
    private TextView serial;
    private boolean checking;
    private TextView rate,fuelLevel;
    private long sampleAt,sampleFrames;
    private RaceService sampleOwner;
    private ModeBar modes;
    private long openUntil;
    private SeekBar slider;
    private final Button[] languages=new Button[3];
    private String language;
    private int dp(int value){return Math.round(value*getResources().getDisplayMetrics().density);}

    static String status(String s,UiLanguage lang){
        switch(s){
            case "searching":return lang.text("Пошук PS5","Looking for PS5","Поиск PS5");
            case "waiting":return lang.text("Очікування GT7","Waiting for GT7","Ожидание GT7");
            case "receiving":return lang.text("GT7 підключено","GT7 connected","GT7 подключена");
            case "stale":return lang.text("Відновлення зв’язку","Restoring connection","Восстановление связи");
            case "error":return lang.text("Перевір Wi-Fi та IP PS5","Check Wi-Fi and PS5 IP","Проверь Wi-Fi и IP PS5");
            default:return lang.text("Сервер зупинено","Server stopped","Сервер остановлен");
        }
    }
    GradientDrawable shape(int color,int radius){
        GradientDrawable g=new GradientDrawable();g.setColor(color);g.setCornerRadius(dp(radius));
        if(color==CARD)g.setStroke(dp(1),0xff29323e);
        return g;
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
    private Button row(LinearLayout parent,String label,View.OnClickListener click){
        Button action=btn(parent,label,click);
        action.setGravity(Gravity.CENTER_VERTICAL|Gravity.START);
        action.setPadding(dp(15),dp(13),dp(13),dp(13));
        action.setBackground(shape(CARD,15));
        return action;
    }
    private Button fold(LinearLayout parent,LinearLayout contents,String label){
        contents.setVisibility(View.GONE);
        parent.removeView(contents);
        Button action=row(parent,label,v->{
            boolean expand=contents.getVisibility()!=View.VISIBLE;
            contents.setVisibility(expand?View.VISIBLE:View.GONE);
            v.setSelected(expand);
        });
        parent.addView(contents);
        return action;
    }
    private void chooseLanguage(){
        UiLanguage[] options=UiLanguage.values();
        new AlertDialog.Builder(this)
            .setTitle(lang.text("Мова сервера","Server language","Язык сервера"))
            .setSingleChoiceItems(new String[]{"Українська","English","Русский"},lang.ordinal(),(d,index)->{
                d.dismiss();
                if(options[index]==lang)return;
                prefs.edit().putString("shellLanguage",options[index].code).apply();
                if(RaceService.live!=null)RaceService.live.refreshLanguage();
                recreate();
            }).setNegativeButton(android.R.string.cancel,null).show();
    }
    private void background(){
        new AlertDialog.Builder(this)
            .setTitle(lang.text("Фонова робота","Background operation","Фоновая работа"))
            .setMessage(lang.text("Залиш сервер увімкненим. У пульті ввімкни фоновий звук і перевір Discord до блокування. Дозволь сповіщення та роботу без обмежень батареї в налаштуваннях Android.",
                "Leave the server running. In the remote enable background audio and check Discord before locking the phone. Allow notifications and unrestricted battery usage in Android settings.",
                "Оставь сервер включённым. В пульте включи фоновый звук и проверь Discord до блокировки. Разреши уведомления и фоновую работу без ограничений батареи в настройках Android."))
            .setPositiveButton(lang.text("Налаштування Android","Android settings","Настройки Android"),(d,i)->{
                Intent settings=new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    android.net.Uri.fromParts("package",getPackageName(),null));
                if(settings.resolveActivity(getPackageManager())!=null)startActivity(settings);
            }).setNegativeButton(android.R.string.cancel,null).show();
    }
    @Override protected void onCreate(Bundle saved){
        super.onCreate(saved);
        prefs=getSharedPreferences("radio",0);license=new License(this);
        lang=UiLanguage.read(this);language=prefs.getString("lang","uk");
        ScrollView scroll=new ScrollView(this);scroll.setBackgroundColor(BG);
        LinearLayout shell=box(null,false);shell.setBackgroundColor(BG);
        shell.setOnApplyWindowInsetsListener((v,i)->{
            v.setPadding(i.getSystemWindowInsetLeft(),i.getSystemWindowInsetTop(),i.getSystemWindowInsetRight(),i.getSystemWindowInsetBottom());return i;
        });
        LinearLayout page=box(null,false);page.setPadding(dp(16),dp(10),dp(16),dp(24));scroll.addView(page);
        Button locale=new Button(this);
        locale.setText(lang.label);locale.setTextSize(14);locale.setTextColor(GREEN);
        locale.setPadding(0,0,0,0);locale.setBackgroundColor(BG);
        locale.setContentDescription(lang.text("Мова сервера","Server language","Язык сервера")+" · "+lang.label);
        locale.setOnClickListener(v->chooseLanguage());
        modes=new ModeBar(this,lang,false,v->openRemote(),locale);
        shell.addView(modes,-1,-2);
        shell.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
        if(getResources().getConfiguration().screenHeightDp>=480){
            Button remote=btn(shell,lang.text("Відкрити пульт","Open remote","Открыть пульт"),v->openRemote());
            remote.setBackground(shape(GREEN,14));remote.setTextColor(BG);
            remote.setTypeface(Typeface.DEFAULT_BOLD);
            ((LinearLayout.LayoutParams)remote.getLayoutParams()).setMargins(dp(16),dp(8),dp(16),dp(10));
        }
        setContentView(shell);
        text(page,lang.text("Сервер на телефоні","Phone server","Сервер на телефоне"),23,WHITE);
        LinearLayout dash=box(page,false);
        LinearLayout title=box(dash,true);
        state=text(title,"",19,WHITE);
        rate=text(title,"—",14,GREEN);rate.setGravity(Gravity.END);
        rate.setLayoutParams(new LinearLayout.LayoutParams(-2,-2));
        detail=text(dash,"",14,GREY);
        LinearLayout live=box(dash,true);
        text(live,lang.text("Швидкість","Speed","Скорость"),12,GREY);
        text(live,lang.text("Коло","Lap","Круг"),12,GREY).setGravity(Gravity.CENTER);
        text(live,lang.text("Пальне","Fuel","Топливо"),12,GREY).setGravity(Gravity.END);
        LinearLayout values=box(dash,true);
        speed=text(values,"",17,WHITE);
        lap=text(values,"",17,WHITE);lap.setGravity(Gravity.CENTER);
        fuelLevel=text(values,"",17,WHITE);fuelLevel.setGravity(Gravity.END);
        coach=text(dash,"",16,GREEN);
        stats=text(dash,"",14,GREY);
        power=btn(page,"",v->toggleServer());
        text(page,lang.text("Підключення й голос","Connection and voice","Подключение и голос"),14,GREY);
        botRow=row(page,"Discord · PS5  ›",v->BotService.settings(this,lang));
        LinearLayout net=box(page,false);
        text(net,lang.text("Підключення PS5","PS5 connection","Подключение PS5"),18,WHITE);
        text(net,lang.text("Телефон і PS5 мають бути в одній мережі. Вимкни інший сервер Apex Radio перед стартом.","Use the same network as your PS5. Stop any other Apex Radio server before starting.","Телефон и PS5 должны быть в одной сети. Перед стартом останови другой сервер Apex Radio."),14,GREY);
        ip=new EditText(this);ip.setTextColor(WHITE);ip.setHintTextColor(GREY);ip.setSingleLine(true);
        ip.setInputType(InputType.TYPE_CLASS_PHONE);ip.setText(saved!=null?saved.getString("pendingIp",prefs.getString("ip","")):prefs.getString("ip",""));
        ip.setHint(lang.text("Автопошук або введи IP","Auto search or enter IP","Автопоиск или введи IP"));add(net,ip);
        networkRow=fold(page,net,"PS5");
        LinearLayout audio=box(page,false);text(audio,lang.text("Голос тренера","Coach voice","Голос тренера"),18,WHITE);
        LinearLayout choices=box(audio,true);
        String[] labels={"UA","EN","RU"},codes={"uk","en","ru"};
        for(int i=0;i<3;i++){
            String code=codes[i];
            languages[i]=btn(choices,labels[i],v->{language=code;prefs.edit().putString("lang",code).apply();select();});
            languages[i].setTag(code);
        }
        select();sound=text(audio,"",14,GREY);
        test=btn(audio,lang.text("Перевірити звук","Test sound","Проверить звук"),v->{if(RaceService.live!=null)RaceService.live.test();});
        lead=text(audio,"",16,WHITE);slider=new SeekBar(this);slider.setMax(30);slider.setProgress(prefs.getInt("lead",550)/50);
        slider.setMinimumHeight(dp(44));slider.setProgressTintList(android.content.res.ColorStateList.valueOf(GREEN));
        slider.setThumbTintList(android.content.res.ColorStateList.valueOf(GREEN));add(audio,slider);
        slider.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener(){
            public void onProgressChanged(SeekBar b,int p,boolean fromUser){updateLead();}
            public void onStartTrackingTouch(SeekBar b){}
            public void onStopTrackingTouch(SeekBar b){}
        });updateLead();
        text(audio,lang.text("Більше значення — раніші команди. Налаштовуй до запуску сервера.","Higher values give earlier cues. Adjust before starting the server.","Чем больше значение, тем раньше команды. Настрой до запуска сервера."),14,GREY);
        voiceRow=fold(page,audio,"Android");
        row(page,lang.text("Фонова робота","Background operation","Фоновая работа")+"  ›",v->background());
        text(page,lang.text("Застосунок","Application","Приложение"),14,GREY);
        row(page,lang.text("Пульт ПК / Linux","PC / Linux remote","Пульт ПК / Linux")+"  ›",v->remote());
        LinearLayout info=box(page,false);
        plan=text(info,license.summary(lang),15,WHITE);
        text(info,lang.text("Серійний номер сервера","Server serial number","Серийный номер сервера"),14,GREY);
        serial=text(info,"",15,GREEN);
        serial.setTypeface(Typeface.MONOSPACE);
        copySerial=btn(info,lang.text("Скопіювати номер","Copy number","Скопировать номер"),v->{
            String number=license.serial();
            if(number.isEmpty())return;
            ClipboardManager clipboard=getSystemService(ClipboardManager.class);
            clipboard.setPrimaryClip(ClipData.newPlainText("Apex Radio",number));
            if(Build.VERSION.SDK_INT<33)Toast.makeText(this,lang.text("Номер скопійовано","Number copied","Номер скопирован"),Toast.LENGTH_SHORT).show();
        });
        if(System.currentTimeMillis()/1000L<BetaInstall.SURVEY_CLOSE){
            text(info,lang.text("Номер підставиться автоматично. Заповни анкету до 1 березня 2027 включно й повернися сюди, щоб отримати 365 днів.",
                    "Your number is filled in automatically. Submit by March 1, 2027 and return here to receive 365 days.",
                    "Номер подставится автоматически. Заполни анкету до 1 марта 2027 включительно и вернись сюда, чтобы получить 365 дней."),14,GREY);
            btn(info,lang.text("Відкрити анкету","Open survey","Открыть анкету"),v->{
                String number=license.serial();
                if(!BetaInstall.serialValid(number)){
                    Toast.makeText(this,lang.text("Спочатку онови ліцензію","Refresh license first","Сначала обнови лицензию"),Toast.LENGTH_LONG).show();
                    return;
                }
                String url="https://ap-radio.yoleotard.com/beta?lang="+(lang==UiLanguage.EN?"en":"uk")+"#serial="+number;
                try{startActivity(new Intent(Intent.ACTION_VIEW,android.net.Uri.parse(url)));}
                catch(ActivityNotFoundException e){Toast.makeText(this,"https://ap-radio.yoleotard.com/beta",Toast.LENGTH_LONG).show();}
            });
        }
        refreshLicense=btn(info,lang.text("Оновити ліцензію","Refresh license","Обновить лицензию"),v->syncLicense(true));
        showSerial();
        activate=btn(info,lang.text("Ввести код ліцензії","Enter license code","Ввести код лицензии"),v->activate());
        row(page,lang.text("Мова сервера","Server language","Язык сервера")+"  ·  "+lang.label+"  ›",v->chooseLanguage());
        String version="";
        try{version=getPackageManager().getPackageInfo(getPackageName(),0).versionName;}
        catch(android.content.pm.PackageManager.NameNotFoundException ignored){}
        text(page,"APEX RADIO    /    ANDROID   "+version+"   ·   BETA",12,GREY);
    }
    private void showSerial(){
        String number=license.serial();
        set(serial,!number.isEmpty()?number:checking?lang.text("Перевірка…","Checking…","Проверка…"):
                lang.text("Онови ліцензію онлайн","Refresh license online","Обнови лицензию онлайн"));
        copySerial.setEnabled(!number.isEmpty());
        copySerial.setAlpha(number.isEmpty()?.5f:1f);
        refreshLicense.setEnabled(!checking);
    }
    private void syncLicense(boolean manual){
        if(checking)return;
        checking=true;
        showSerial();
        new Thread(()->{
            boolean ok=manual||System.currentTimeMillis()/1000L<BetaInstall.POLL_END?
                    license.refreshRegistration():license.check(null);
            runOnUiThread(()->{
                if(isDestroyed())return;
                checking=false;
                showSerial();
                set(plan,license.summary(lang));
                if(manual)Toast.makeText(this,ok?license.summary(lang):lang.text("Не вдалося оновити. Повтори пізніше.",
                        "Could not refresh. Try again later.","Не удалось обновить. Повтори позже."),Toast.LENGTH_LONG).show();
            });
        },"LicenseRefresh").start();
    }
    private void updateLead(){
        int value=slider.getProgress()*50;prefs.edit().putInt("lead",value).apply();
        lead.setText(lang.text("Випередження  ·  ","Cue lead  ·  ","Опережение  ·  ")+value+lang.text(" мс"," ms"," мс"));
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
        new AlertDialog.Builder(this).setTitle(lang.text("Адреса пульта на ПК","Remote URL on PC","Адрес пульта на ПК"))
            .setMessage(lang.text("Введи локальну адресу з вікна сервера без коду прив’язки. Для мікрофона потрібен HTTPS.","Enter the local URL shown by the server without the pairing code. Microphone requires HTTPS.","Введи локальный адрес из окна сервера без кода привязки. Для микрофона нужен HTTPS."))
            .setView(field).setNegativeButton(android.R.string.cancel,null)
            .setPositiveButton(lang.text("Відкрити","Open","Открыть"),(d,b)->{
                String url=field.getText().toString().trim();
                String valid=PanelActivity.serverOrigin(url);
                if(valid==null){
                    Toast.makeText(this,lang.text("Введи локальну IPv4-адресу та порт","Enter a local IPv4 address and port","Введи локальный IPv4-адрес и порт"),Toast.LENGTH_LONG).show();
                    return;
                }
                prefs.edit().putString("remote",url).apply();
                startActivity(new Intent(this,PanelActivity.class).putExtra("remote",url));
            }).show();
    }
    private void activate(){
        EditText input=new EditText(this);input.setSingleLine(true);
        input.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);
        new AlertDialog.Builder(this).setTitle(lang.text("Ліцензія","License","Лицензия")).setView(input)
            .setNegativeButton(android.R.string.cancel,null).setPositiveButton(lang.text("Активувати","Activate","Активировать"),(d,w)->{
                String code=input.getText().toString().trim();activate.setEnabled(false);
                new Thread(()->{
                    boolean ok=license.check(code);
                    runOnUiThread(()->{
                        if(isDestroyed())return;
                        activate.setEnabled(true);
                        if(ok)syncLicense(false);
                        Toast.makeText(this,ok?license.summary(lang):lang.text("Перевір код та з’єднання","Check code and connection","Проверь код и подключение"),Toast.LENGTH_LONG).show();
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
        new AlertDialog.Builder(this).setTitle(lang.text("Де працюватиме сервер?","Choose a server","Где запустить сервер?"))
            .setMessage(lang.text("На телефоні сервер зупинено. Запусти його або підключися до сервера на ПК.","The phone server is off. Start it or connect to a computer.","Сервер на телефоне остановлен. Запусти его или подключись к серверу на ПК."))
            .setPositiveButton(lang.text("Цей телефон","This phone","Этот телефон"),(d,w)->{
                if(!license.allowed()){Toast.makeText(this,license.summary(lang),Toast.LENGTH_LONG).show();return;}
                if(RaceService.live==null)startLocal();
                else openRemote();
            }).setNeutralButton(lang.text("ПК / Linux","PC / Linux","ПК / Linux"),(d,w)->remote())
            .setNegativeButton(android.R.string.cancel,null).show();
    }
    private void startLocal(){
        if(startReceiver())openUntil=SystemClock.elapsedRealtime()+45000;
    }
    private void toggleServer(){
        openUntil=0;
        if(RaceService.live!=null){
            RaceService active=RaceService.live;
            new AlertDialog.Builder(this)
                .setTitle(lang.text("Зупинити сервер?","Stop server?","Остановить сервер?"))
                .setMessage(lang.text("Запис заїзду завершиться. Підказки та ефір Discord припиняться.",
                    "The run will end. Coaching and Discord audio will stop.",
                    "Запись заезда завершится. Подсказки и эфир Discord прекратятся."))
                .setPositiveButton(lang.text("Зупинити","Stop","Остановить"),(d,i)->{
                    if(active==RaceService.live)stopService(new Intent(this,RaceService.class));
                }).setNegativeButton(android.R.string.cancel,null).show();
            return;
        }
        startReceiver();
    }
    private boolean startReceiver(){
        Intent i=new Intent(this,RaceService.class);

        String value=ip.getText().toString().trim();
        if(!value.isEmpty())try{Telemetry.privateAddress(value);}catch(Exception e){
            if(!networkRow.isSelected())networkRow.performClick();
            ip.requestFocus();
            ip.setError(lang.text("Введи локальну IPv4-адресу","Enter a local IPv4 address","Введи локальный IPv4-адрес"));return false;}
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
            if(nextLicense<=now){set(plan,license.summary(lang));nextLicense=now+1000;}
            if(wasRunning!=running||power.length()==0){
                wasRunning=running;
                power.setText(running?lang.text("Зупинити сервер","Stop server","Остановить сервер"):lang.text("Запустити сервер","Start server","Запустить сервер"));
                power.setBackground(shape(running?0xff341f25:GREEN,14));power.setTextColor(running?0xffffa29c:BG);
                ip.setEnabled(!running);slider.setEnabled(!running);for(Button b:languages)b.setEnabled(!running);
            }
            boolean ready=running&&s.mobile!=null&&s.mobile.ready;
            boolean failed=running&&s.mobile!=null&&s.mobile.failed;
            if(openUntil!=0){
                if(failed||now>=openUntil){
                    openUntil=0;
                    Toast.makeText(MainActivity.this,lang.text("Перезапусти сервер","Restart the server","Перезапусти сервер"),Toast.LENGTH_LONG).show();
                }else if(ready){
                    openUntil=0;
                    startActivity(new Intent(MainActivity.this,PanelActivity.class));
                }
            }
            set(modes.status,openUntil!=0?lang.text("Відкриваю пульт… Натисни ще раз, щоб скасувати","Opening remote… Tap again to cancel","Открываю пульт… Нажми ещё раз для отмены"):
                failed?lang.text("Помилка пульта · перезапусти сервер","Remote error · restart server","Ошибка пульта · перезапусти сервер"):
                running&&!ready?lang.text("Android · Підготовка пульта…","Android · Preparing remote…","Android · Подготовка пульта…"):
                lang.text("Сервер на телефоні · ","Phone server · ","Сервер на телефоне · ")+(running?lang.text("працює","running","работает"):lang.text("зупинено","stopped","остановлен")));
            power.setEnabled(running||license.allowed());power.setAlpha(power.isEnabled()?1f:.5f);
            Telemetry.Frame f=running?s.frame:null;
            set(state,status(running?s.status:"",lang));
            if(s!=sampleOwner || f==null){
                sampleOwner=s;sampleAt=now;sampleFrames=running?s.frames:0;
                set(rate,"—");
            }else if(now-sampleAt>=1000){
                long count=s.frames;
                set(rate,Math.round((count-sampleFrames)*1000.0/(now-sampleAt))+lang.text(" Гц"," Hz"," Гц"));
                sampleFrames=count;sampleAt=now;
            }
            String locked=running?lang.text(" · лише перегляд"," · view only"," · просмотр"):"";
            set(networkRow,lang.text("Підключення PS5","PS5 connection","Подключение PS5")+locked+(networkRow.isSelected()?"  ⌃":"  ›"));
            set(voiceRow,lang.text("Вбудований голос","Built-in voice","Встроенный голос")+" · "+
                ("uk".equals(language)?"UA":language.toUpperCase(Locale.ROOT))+" · "+slider.getProgress()*50+lang.text(" мс"," ms"," мс")+(voiceRow.isSelected()?"  ⌃":"  ›"));
            set(botRow,"Discord · PS5  ·  "+(BotService.configured(MainActivity.this)?
                lang.text("Бот налаштований","Bot configured","Бот настроен"):lang.text("Налаштувати","Set up","Настроить"))+"  ›");
            set(detail,running&&!s.address.isEmpty()?"PS5   /   "+s.address:lang.text("Локальний сервер  ·  Android","Local server  ·  Android","Локальный сервер  ·  Android"));
            set(speed,f==null?"—":Math.round(f.speedKmh)+lang.text(" км/год"," km/h"," км/ч"));
            set(lap,f==null||f.lap<1?"—":f.lap+(f.totalLaps>0?" / "+f.totalLaps:""));
            set(fuelLevel,f!=null&&f.capacity>0?Math.round(100*f.fuel/f.capacity)+"%":"—");
            stats.setVisibility(f==null?View.GONE:View.VISIBLE);
            if(f!=null){
                int left=Coach.remaining(f);
                String finish=left==1?lang.text("\nОстаннє коло","\nFinal lap","\nПоследний круг"):
                    left>1?lang.text("\nКіл до фінішу: ","\nLaps to go: ","\nКругов до финиша: ")+left:"";
                set(stats,lang.text("Газ ","Throttle ","Газ ")+Math.round(f.throttle*100)+"%  ·  "+lang.text("Гальмо ","Brake ","Тормоз ")+Math.round(f.brake*100)+"%"
                    +"\n"+lang.text("Останнє ","Last ","Последний ")+time(f.lastLapMs)+"  ·  "+lang.text("Найкраще ","Best ","Лучший ")+time(f.bestLapMs)+finish);
            }
            String tip=lang.text("Очікування заїзду","Waiting for a run","Ожидание заезда");
            if(f!=null&&f.paused)tip=lang.text("Пауза","Paused","Пауза");
            else if(f!=null&&f.driving){
                tip="ready".equals(s.coachState)?lang.text("Тренер активний","Coach active","Тренер активен"):lang.text("Навчання · проїдь повне коло","Learning · complete a full lap","Обучение · проедь полный круг");
                if(now-s.cueTime<1000)switch(s.cue){
                    case "brake":tip=lang.text("ГАЛЬМУЙ","BRAKE","ТОРМОЗИ");break;
                    case "gas":tip=lang.text("ГАЗ","THROTTLE","ГАЗ");break;
                    case "full":tip=lang.text("ПОВНИЙ ГАЗ","FULL THROTTLE","ПОЛНЫЙ ГАЗ");break;
                }
            }
            set(coach,tip);
            String mode=running?s.sound():"";
            set(sound,!running?lang.text("Вибери голос Android до старту.","Choose the Android voice language before starting.","Выбери голос Android до старта."):
                "bundled".equals(mode)?lang.text("Вбудований голос для команд. Для часу кіл встанови голос Android.","Built-in voice for cues. Install an Android voice for lap times.","Встроенный голос для команд. Для времени кругов установи голос Android."):
                "tones".equals(mode)?lang.text("Немає локального голосу. Сигнали: низький — гальмо, високий — газ, подвійний — повний газ.","No local voice. Low tone for brake, high for throttle, double for full throttle.","Нет локального голоса. Низкий сигнал — тормоз, высокий — газ, двойной — полный газ."):
                "ready".equals(mode)?lang.text("Голос готовий","Voice ready","Голос готов"):lang.text("Підготовка голосу…","Preparing voice…","Подготовка голоса…"));
            test.setVisibility(running?View.VISIBLE:View.GONE);
            test.setEnabled(!"loading".equals(mode)&&(f==null||!f.driving||f.paused));
            handler.postDelayed(this,running?150:500);
        }
    };
    @Override protected void onSaveInstanceState(Bundle out){
        super.onSaveInstanceState(out);
        out.putString("pendingIp",ip.getText().toString());
    }
    protected void onResume(){super.onResume();sampleOwner=null;handler.post(refresh);syncLicense(false);}
    protected void onPause(){handler.removeCallbacks(refresh);super.onPause();}
}
