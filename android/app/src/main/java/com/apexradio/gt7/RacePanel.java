package com.apexradio.gt7;

import android.content.MutableContextWrapper;
import android.os.*;
import android.util.Log;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/** One local coach and Web Audio graph per foreground race service, never per window.
 * Called on the UI thread only. A remote PC panel must never enter this holder. */
final class RacePanel {
    private final RaceService service;
    private final Handler handler=new Handler(Looper.getMainLooper());
    private WebView view;
    private MutableContextWrapper context;
    private PanelActivity owner;
    private boolean foreground;
    private long lastReport;
    private int epoch;

    final SpeechCommands commands;
    RacePanel(RaceService service){this.service=service;commands=new SpeechCommands(service,this);}
    PanelActivity visibleOwner(){return foreground?owner:null;}

    boolean active(){return view!=null;}
    WebView attach(PanelActivity activity){
        if(owner!=null&&owner!=activity)owner.releaseLocal();
        if(view==null){
            context=new MutableContextWrapper(activity);
            // The service runs the local coach even when its Activity window
            // is hidden. WebView otherwise freezes WebSocket delivery after
            // a minute. Handle actual visibility (including mic) separately.
            view=new WebView(context){
                @Override protected void onWindowVisibilityChanged(int visibility){
                    if(visibility==VISIBLE||service.closed)super.onWindowVisibilityChanged(visibility);
                }
            };
            view.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT,false);
        }
        context.setBaseContext(activity);
        owner=activity;
        service.silenceBasic();
        return view;
    }

    void visibility(PanelActivity activity,boolean visible){
        if(owner!=activity||view==null||foreground==visible)return;
        foreground=visible;
        epoch++;
        handler.removeCallbacks(tick);
        if(visible){
            view.evaluateJavascript("window.mobileInBackground=false;if(typeof resumePage==='function')resumePage()",null);
        }else{
            view.evaluateJavascript("window.mobileInBackground=true;if(typeof pilotQuestions!=='undefined')pilotQuestions.background?.();if(!window.mobileBackgroundEnabled?.()&&typeof suspendPage==='function')suspendPage()",null);
            handler.post(tick);
        }
    }
    // Hidden web pages may have throttled JS timers. Never enqueue a second
    // watchdog before the renderer has replied to the previous one.
    private final Runnable tick=new Runnable(){
        @Override public void run(){
            if(view==null||foreground||service.closed)return;
            int generation=epoch;
            view.evaluateJavascript("window.mobileBackgroundTick?.()",result->{
                if(generation!=epoch||service.closed||view==null||foreground)return;
                long now=SystemClock.elapsedRealtime();
                if(now-lastReport>=10000){
                    lastReport=now;
                    if(result!=null&&result.matches("\"[a-z]{1,16} [a-z]{1,16} [0-9]{1,12} [0-9]{1,12} [0-9]{1,12} [01](?: [0-9]{1,12}){8}\""))
                        Log.i("ApexBackground",result+" udp="+service.frames);
                }
                handler.postDelayed(this,1000);
            });
        }
    };
    void detach(PanelActivity activity){
        if(owner!=activity)return;
        visibility(activity,false);
        owner=null;
        if(view.getParent() instanceof ViewGroup)((ViewGroup)view.getParent()).removeView(view);
        view.setWebChromeClient(null);
        view.setDownloadListener(null);
        view.setWebViewClient(new PanelActivity.RestrictedClient(PanelActivity.LOCAL));
        context.setBaseContext(service.getApplicationContext());
    }
    void close(){
        commands.close();
        if(owner!=null)owner.releaseLocal();
        epoch++;
        handler.removeCallbacks(tick);
        if(view!=null){
            view.stopLoading();
            view.destroy();
            view=null;
            context=null;
        }
    }
}
