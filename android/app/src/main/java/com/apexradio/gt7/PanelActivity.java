package com.apexradio.gt7;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.net.Uri;
import android.net.http.SslError;
import android.os.*;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import org.json.JSONObject;

import java.io.*;
import java.net.HttpURLConnection;
import java.net.Proxy;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Native host of the same panel used on desktop. The page never receives a native object or the PIN. */
public final class PanelActivity extends Activity {
    static final String LOCAL="http://127.0.0.1:18789";
    private static final int MIC=41, OPEN=42, SAVE=43, COMMANDS=44;
    private final Handler ui=new Handler(Looper.getMainLooper());
    private final ExecutorService io=Executors.newSingleThreadExecutor();
    private UiLanguage lang;
    private boolean local,resumed;
    private volatile int generation;
    private String origin;
    private WebView panel;
    private RacePanel session;
    private TextView status;
    private PermissionRequest microphone;
    private int commandRequest;
    private boolean commandPermission;
    private ValueCallback<Uri[]> chooser;
    private Export pending;
    private WebMessagePort blobPort;
    private long lastConnect;



    // Canonical decimal IPv4 only. No credentials, query, PIN, path, ambiguous host or DNS lookup.
    static String serverOrigin(String text) {
        if(text==null||text.length()>100)return null;
        String input=text.trim();
        if(!input.contains("://"))input="http://"+input;
        try{
            URI uri=new URI(input);
            boolean secure="https".equalsIgnoreCase(uri.getScheme());
            if((!secure&&!"http".equalsIgnoreCase(uri.getScheme()))||uri.getRawUserInfo()!=null
                    ||uri.getRawQuery()!=null||uri.getRawFragment()!=null||uri.getHost()==null
                    ||!("".equals(uri.getRawPath())||"/".equals(uri.getRawPath())))return null;
            String host=uri.getHost();
            Telemetry.privateAddress(host);
            int port=uri.getPort();
            if(port==-1)port=secure?8788:8787;
            if(port<1||port>65535)return null;
            return (secure?"https":"http")+"://"+host+((secure?443:80)==port?"":":"+port);
        }catch(Exception e){return null;}
    }
    private boolean same(Uri url){
        return url!=null&&origin!=null&&origin.equals(url.getScheme()+"://"+url.getEncodedAuthority());
    }

    @Override protected void onCreate(Bundle saved){
        super.onCreate(saved);
        lang=UiLanguage.read(this);
        local=!getIntent().hasExtra("remote");
        if(local){
            RaceService service=RaceService.live;
            if(service==null||service.closed){finish();return;}
            session=service.panel();
            getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        }
        origin=local?LOCAL:serverOrigin(getIntent().getStringExtra("remote"));
        if(origin==null){
            notice(lang.text("Введи локальну IPv4-адресу та порт сервера","Enter a local IPv4 address and port","Введи локальный IPv4-адрес и порт сервера"));
            finish();return;
        }
        LinearLayout shell=new LinearLayout(this);
        shell.setOrientation(LinearLayout.VERTICAL);
        shell.setBackgroundColor(0xff0b0f14);
        shell.setOnApplyWindowInsetsListener((v,i)->{
            v.setPadding(i.getSystemWindowInsetLeft(),i.getSystemWindowInsetTop(),
                    i.getSystemWindowInsetRight(),i.getSystemWindowInsetBottom());return i;
        });
        ModeBar bar=new ModeBar(this,lang,true,v->{
            if(!local&&getIntent().getBooleanExtra("direct",false))
                startActivity(new Intent(this,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP));
            finish();
        },action("↻",lang.text("Оновити","Reload","Обновить"),v->connect()));
        status=bar.status;
        shell.addView(bar,-1,-2);
        if(!local)shell.addView(new RemoteShortcut(this,lang,origin,getIntent().getStringExtra("remote")),-1,-2);
        boolean reuse=local&&session.active();
        panel=local?session.attach(this):new WebView(this);
        shell.addView(panel,new LinearLayout.LayoutParams(-1,0,1));
        setContentView(shell);
        panel.setBackgroundColor(0xff0b0f14);
        WebSettings settings=panel.getSettings();
        if(!reuse && !settings.getUserAgentString().contains("ApexRadioAndroid/"))
            settings.setUserAgentString(settings.getUserAgentString()+" ApexRadioAndroid/1");
        if(!local&&!settings.getUserAgentString().contains("ApexRadioRemote/"))
            settings.setUserAgentString(settings.getUserAgentString()+" ApexRadioRemote/1");
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setMediaPlaybackRequiresUserGesture(!local);
        CookieManager.getInstance().setAcceptThirdPartyCookies(panel,false);
        panel.setWebViewClient(new Client());
        panel.setWebChromeClient(new Chrome());
        panel.setDownloadListener((url,agent,disposition,mime,size)->download(url));
        if(reuse&&origin.concat("/").equals(panel.getUrl()))showSource();
        else connect();
    }
    private void showSource(){
        status.setText(local?lang.text("Пульт · сервер на цьому телефоні","Remote · server on this phone","Пульт · сервер на этом телефоне"):lang.text("Пульт · ПК / Linux · ","Remote · PC / Linux · ","Пульт · ПК / Linux · ")+origin);
    }
    private TextView action(String text,String label,View.OnClickListener click){
        TextView v=new TextView(this);v.setTextSize(23);v.setTextColor(0xffc0fc32);
        v.setText(text);v.setContentDescription(label);v.setGravity(Gravity.CENTER);
        v.setOnClickListener(click);v.setFocusable(true);return v;
    }
    private void notice(String msg){Toast.makeText(this,msg,Toast.LENGTH_LONG).show();}
    private void connect(){
        if(panel==null)return;
        int current=++generation;
        panel.stopLoading();
        lastConnect=SystemClock.elapsedRealtime();
        status.setText(lang.text("Підключення…","Connecting…","Подключение…"));
        if(!local){panel.loadUrl(origin+"/");return;}
        String session=cookie();
        io.execute(()->{
            for(int attempt=0;attempt<60&&!Thread.currentThread().isInterrupted();attempt++){
                if(current!=generation)return;
                try{
                    if(!session.isEmpty()&&authorized(session)){
                        ui.post(()->load(current));return;
                    }
                    String pin=RaceService.newPin();
                    if(pin!=null&&pin.matches("[a-zA-Z0-9_-]{32}|[0-9]{6}")){
                        String result=pair(pin);
                        if(result!=null){
                            ui.post(()->{
                                if(current!=generation||panel==null)return;
                                CookieManager.getInstance().setCookie(origin+"/",result,ok->{
                                    if(ok)load(current);else failure(current);
                                });
                            });
                            return;
                        }
                        break;
                    }
                }catch(Exception ignored){/* Server is still coming up. */}
                try{Thread.sleep(350);}catch(InterruptedException e){return;}
            }
            ui.post(()->failure(current));
        });
    }
    private void failure(int current){
        if(current==generation&&panel!=null)
            status.setText(lang.text("Перевір локальний сервер і натисни ↻","Check the local server and tap ↻","Проверь локальный сервер и нажми ↻"));
    }
    private void load(int current){if(current==generation&&panel!=null)panel.loadUrl(origin+"/");}
    private String cookie(){
        String all=CookieManager.getInstance().getCookie(origin+"/");
        String prefix=origin.startsWith("https://")?"__Host-hc=":"hc=";
        if(all!=null)for(String c:all.split(";")){
            String item=c.trim();
            if(item.startsWith(prefix)&&item.substring(prefix.length()).matches("[a-zA-Z0-9_-]{32,64}"))return item;
        }
        return "";
    }
    private HttpURLConnection request(String url,String session) throws IOException {
        HttpURLConnection c=(HttpURLConnection)new URL(url).openConnection(Proxy.NO_PROXY);
        c.setInstanceFollowRedirects(false);c.setUseCaches(false);
        c.setConnectTimeout(3000);c.setReadTimeout(10000);
        c.setRequestProperty("Origin",origin);
        if(!session.isEmpty())c.setRequestProperty("Cookie",session);
        return c;
    }
    private boolean authorized(String session)throws IOException {
        HttpURLConnection c=request(LOCAL+"/api/v1/status",session);
        try{return c.getResponseCode()==200;}finally{c.disconnect();}
    }
    private String pair(String pin)throws IOException {
        HttpURLConnection c=request(LOCAL+"/api/v1/pair","");
        try{
            c.setDoOutput(true);c.setRequestMethod("POST");c.setFixedLengthStreamingMode(pin.length());
            c.setRequestProperty("Content-Type","text/plain;charset=UTF-8");
            try(OutputStream out=c.getOutputStream()){out.write(pin.getBytes(StandardCharsets.US_ASCII));}
            if(c.getResponseCode()!=200)return null;
            String set=c.getHeaderField("Set-Cookie");
            if(set==null||!set.matches("hc=[A-Za-z0-9_-]{32,64};.*"))return null;
            return set.split(";",2)[0]+"; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000";
        }finally{c.disconnect();}
    }

    static class RestrictedClient extends WebViewClient {
        private final String allowed;
        RestrictedClient(String allowed){this.allowed=allowed;}
        private boolean allowed(Uri url){
            return url!=null&&allowed.equals(url.getScheme()+"://"+url.getEncodedAuthority());
        }
        @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest r){
            return !allowed(r.getUrl());
        }
        @Override public WebResourceResponse shouldInterceptRequest(WebView view,WebResourceRequest r){
            Uri url=r.getUrl();
            if(allowed(url)||"blob".equals(url.getScheme())||"data".equals(url.getScheme()))return null;
            return new WebResourceResponse("text/plain","UTF-8",new ByteArrayInputStream(new byte[0]));
        }
    }
    private final class Client extends RestrictedClient {
        Client(){super(PanelActivity.this.origin);}
        @Override public void onReceivedSslError(WebView view,SslErrorHandler h,SslError error){
            h.cancel();
            status.setText(lang.text("Сертифікат не підтверджено","Certificate not trusted","Сертификат не подтверждён"));
        }
        @Override public void onReceivedError(WebView view,WebResourceRequest r,WebResourceError error){
            if(r.isForMainFrame())status.setText(lang.text("Немає зв’язку · повторити ↻","Offline · retry ↻","Нет связи · повторить ↻"));
        }
        @Override public void onReceivedHttpError(WebView view,WebResourceRequest r,WebResourceResponse response){
            if(local&&same(r.getUrl())&&"/api/v1/status".equals(r.getUrl().getPath())
                    &&response.getStatusCode()==401&&SystemClock.elapsedRealtime()-lastConnect>3000)connect();
        }
        @Override public void onPageStarted(WebView view,String url,Bitmap icon){
            if(session!=null)session.commands.disconnect();
            if(!same(Uri.parse(url)))view.stopLoading();
        }
        @Override public void onPageFinished(WebView view,String url){
            if(!same(Uri.parse(url))||!url.equals(view.getUrl()))return;
            showSource();
            String defaultLanguage=lang.code;
            view.evaluateJavascript("(()=>{"
                    +"const p=document.getElementById('uiLanguage');if(p&&!localStorage.getItem('uiLanguage')){"
                    +"p.value='"+defaultLanguage+"';p.dispatchEvent(new Event('change',{bubbles:true}));}})()",null);
            if(session!=null&&url.equals(LOCAL+"/"))session.commands.connect(view);
            if(local&&!resumed)visibility(false);
        }
    }
    private final class Chrome extends WebChromeClient {
        @Override public void onPermissionRequest(PermissionRequest req){
            if(!resumed||!same(req.getOrigin())||microphone!=null||commandRequest!=0||(!local&&!origin.startsWith("https:"))
                    ||!java.util.Arrays.asList(req.getResources()).contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)){
                req.deny();return;
            }
            microphone=req;
            if(local)allowMic();
            else new AlertDialog.Builder(PanelActivity.this)
                    .setMessage(origin+lang.text("\nДозволити доступ до мікрофона?","\nAllow microphone access?","\nРазрешить доступ к микрофону?"))
                    .setPositiveButton(android.R.string.ok,(d,w)->allowMic())
                    .setNegativeButton(android.R.string.cancel,(d,w)->finishMic(false))
                    .setOnCancelListener(d->finishMic(false)).show();
        }
        @Override public void onPermissionRequestCanceled(PermissionRequest req){if(microphone==req)microphone=null;}
        @Override public boolean onShowFileChooser(WebView view,ValueCallback<Uri[]> cb,FileChooserParams params){
            if(chooser!=null||!resumed||!same(Uri.parse(view.getUrl())))return false;
            boolean video=false;
            for(String type:params.getAcceptTypes())if(type.startsWith("video/"))video=true;
            Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(video?"video/*":"application/json").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            chooser=cb;
            try{startActivityForResult(i,OPEN);}catch(ActivityNotFoundException e){chooser=null;cb.onReceiveValue(null);}
            return true;
        }
    }
    boolean requestCommands(int id){
        if(session==null||!resumed||commandRequest!=0||microphone!=null)return false;
        commandRequest=id;
        requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},COMMANDS);
        return true;
    }
    private void grantCommands(){
        if(!commandPermission||!resumed||session==null)return;
        int id=commandRequest;
        commandPermission=false;commandRequest=0;
        session.commands.approve(id);
    }
    private void allowMic(){
        if(microphone==null)return;
        if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED)finishMic(true);
        else requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},MIC);
    }
    private void finishMic(boolean ok){
        PermissionRequest req=microphone;microphone=null;
        if(req==null)return;
        if(ok&&panel!=null&&same(req.getOrigin())&&panel.getUrl()!=null&&same(Uri.parse(panel.getUrl())))
            req.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
        else req.deny();
    }
    @Override public void onRequestPermissionsResult(int request,String[] permissions,int[] results){
        if(request==MIC)finishMic(results.length>0&&results[0]==PackageManager.PERMISSION_GRANTED);
        else if(request==COMMANDS&&session!=null){
            if(results.length>0&&results[0]==PackageManager.PERMISSION_GRANTED){
                commandPermission=true;grantCommands();
            }else{session.commands.deny(commandRequest);commandRequest=0;}
        }
        else super.onRequestPermissionsResult(request,permissions,results);
    }

    private static final class Export {
        final String name,type,url;
        byte[] bytes;
        Export(String ext,String url){
            this.url=url;
            this.name="Apex-Radio-"+System.currentTimeMillis()+"."+ext;
            this.type=ext.equals("mp3")?"audio/mpeg":ext.equals("csv")?"text/csv":ext.equals("png")?"image/png":"application/json";
        }
    }
    private void download(String url){
        if(!resumed||pending!=null||url==null)return;
        if(url.startsWith("blob:"+origin+"/")){readBlob(url);return;}
        Uri uri=Uri.parse(url);
        if(!same(uri)||uri.getEncodedPath()==null)return;
        String path=uri.getEncodedPath();
        String ext;
        if(path.matches("/api/v1/sessions/[a-zA-Z0-9_-]+/audio"))ext="mp3";
        else if(path.equals("/api/v1/analysis.csv"))ext="csv";
        else if(path.matches("/api/v1/analysis/[a-zA-Z0-9_-]+\\.json"))ext="json";
        else if(path.matches("/api/v1/sessions/[a-zA-Z0-9_-]+/export"))ext="csv".equals(uri.getQueryParameter("format"))?"csv":"json";
        else return;
        confirm(new Export(ext,url));
    }
    // Frontend settings and local comparison files use short-lived blob: URLs.
    // Transfer only their data via a one-shot, origin-scoped message port.
    private void readBlob(String url){
        if(blobPort!=null||url.length()>256)return;
        WebMessagePort[] pair=panel.createWebMessageChannel();
        blobPort=pair[0];
        blobPort.setWebMessageCallback(new WebMessagePort.WebMessageCallback(){
            @Override public void onMessage(WebMessagePort port,WebMessage msg){
                if(blobPort!=port)return;
                port.close();blobPort=null;
                String value=msg.getData();
                if(value==null||value.length()>12*1024*1024||!resumed||pending!=null){saveError();return;}
                String ext=value.startsWith("data:application/json")?"json":
                        value.startsWith("data:text/csv")?"csv":value.startsWith("data:image/png")?"png":null;
                int i=value.indexOf(";base64,");
                if(ext==null||i<0||i>120){saveError();return;}
                Export file=new Export(ext,null);
                try{file.bytes=Base64.decode(value.substring(i+8),Base64.DEFAULT);}
                catch(IllegalArgumentException bad){saveError();return;}
                confirm(file);
            }
        });
        String retrieve="window.addEventListener('message',async e=>{const p=e.ports[0];if(!p)return;"
                +"try{const b=await (await fetch("+JSONObject.quote(url)+")).blob();if(b.size>8388608)throw Error();"
                +"const r=new FileReader();r.onload=()=>p.postMessage(r.result);r.onerror=()=>p.postMessage('');"
                +"r.readAsDataURL(b)}catch{p.postMessage('')}},{once:true})";
        panel.evaluateJavascript(retrieve,r->{
            if(panel!=null&&blobPort==pair[0])panel.postWebMessage(new WebMessage("file",new WebMessagePort[]{pair[1]}),Uri.parse(origin));
        });
        ui.postDelayed(()->{if(blobPort==pair[0]){blobPort.close();blobPort=null;saveError();}},10000);
    }
    private void confirm(Export file){
        pending=file;
        if(Build.VERSION.SDK_INT<29){
            try{startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).setType(file.type)
                    .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_TITLE,file.name),SAVE);}
            catch(ActivityNotFoundException e){pending=null;saveError();}
            return;
        }
        new AlertDialog.Builder(this).setTitle(lang.text("Зберегти в «Завантаження»?","Save to Downloads?","Сохранить в «Загрузки»?"))
                .setMessage(file.name).setPositiveButton(android.R.string.ok,(d,w)->save(null))
                .setNegativeButton(android.R.string.cancel,(d,w)->pending=null)
                .setOnCancelListener(d->pending=null).show();
    }
    private void saveError(){notice(lang.text("Не вдалося зберегти файл","Could not save the file","Не удалось сохранить файл"));}
    private void save(Uri chosen){
        Export file=pending;pending=null;
        if(file==null)return;
        String session=cookie();
        Context app=getApplicationContext();
        io.execute(()->{
            HttpURLConnection conn=null;
            ContentResolver resolver=app.getContentResolver();
            Uri dest=chosen;
            try{
                if(file.url!=null){
                    conn=request(file.url,session);
                    conn.setReadTimeout(30000);
                    if(conn.getResponseCode()!=200)throw new IOException();
                }
                if(chosen==null&&Build.VERSION.SDK_INT>=29){
                    ContentValues values=new ContentValues();
                    values.put(MediaStore.MediaColumns.DISPLAY_NAME,file.name);
                    values.put(MediaStore.MediaColumns.MIME_TYPE,file.type);
                    values.put(MediaStore.MediaColumns.IS_PENDING,1);
                    dest=resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI,values);
                }
                if(dest==null)throw new IOException();
                try(InputStream in=conn==null?new ByteArrayInputStream(file.bytes):conn.getInputStream();
                    OutputStream out=resolver.openOutputStream(dest,"w")){
                    if(out==null)throw new IOException();
                    byte[] buf=new byte[65536];
                    for(int n;(n=in.read(buf))!=-1;)out.write(buf,0,n);
                }
                if(chosen==null&&Build.VERSION.SDK_INT>=29){
                    ContentValues values=new ContentValues();
                    values.put(MediaStore.MediaColumns.IS_PENDING,0);
                    resolver.update(dest,values,null,null);
                }
                ui.post(()->notice(lang.text("Файл збережено","File saved","Файл сохранён")));
            }catch(Exception failure){
                if(chosen==null&&dest!=null)try{resolver.delete(dest,null,null);}catch(Exception ignored){}
                ui.post(this::saveError);
            }finally{if(conn!=null)conn.disconnect();}
        });
    }
    @Override protected void onActivityResult(int code,int result,Intent intent){
        Uri uri=result==RESULT_OK&&intent!=null?intent.getData():null;
        if(uri!=null&&!"content".equals(uri.getScheme()))uri=null;
        if(code==SAVE){if(uri!=null)save(uri);else pending=null;}
        else if(code==OPEN&&chooser!=null){
            ValueCallback<Uri[]> cb=chooser;chooser=null;cb.onReceiveValue(uri==null?null:new Uri[]{uri});
        }else super.onActivityResult(code,result,intent);
    }
    private void visibility(boolean visible){if(session!=null)session.visibility(this,visible);}
    @Override protected void onResume(){
        super.onResume();resumed=true;
        if(panel!=null){panel.onResume();visibility(true);grantCommands();}
    }
    @Override protected void onPause(){
        resumed=false;
        if(panel!=null){
            if(local)visibility(false);else panel.onPause();
            CookieManager.getInstance().flush();
        }
        super.onPause();
    }
    private void detachLocal(){
        generation++;
        finishMic(false);
        if(commandRequest!=0)session.commands.deny(commandRequest);
        session.detach(this);
        panel=null;session=null;
    }
    void releaseLocal(){
        detachLocal();
        finish();
    }
    @Override protected void onDestroy(){
        generation++;
        finishMic(false);
        if(chooser!=null)chooser.onReceiveValue(null);
        if(blobPort!=null)blobPort.close();
        if(session!=null)detachLocal();
        if(panel!=null){
            panel.stopLoading();
            ((ViewGroup)panel.getParent()).removeView(panel);
            panel.destroy();panel=null;
        }
        io.shutdown();
        ui.removeCallbacksAndMessages(null);
        super.onDestroy();
    }
}
