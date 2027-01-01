package com.apexradio.gt7;

import android.content.Context;
import android.content.Intent;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.drawable.Icon;
import android.widget.Button;
import android.widget.Toast;

/** Android 8+. A request is not a confirmation. Always read the launcher's actual state. */
final class RemoteShortcut extends Button {
    private final ShortcutManager manager;
    private final UiLanguage lang;
    private final String id,origin,address;
    private boolean waiting;
    private final Runnable check=()->refresh(true);

    RemoteShortcut(Context context,UiLanguage language,String origin,String address){
        super(context);
        this.lang=language;this.origin=origin;this.address=address;
        manager=context.getSystemService(ShortcutManager.class);
        id="remote-"+origin;
        setAllCaps(false);setTextSize(14);
        setBackgroundColor(MainActivity.SOFT);
        setOnClickListener(v->request());
        refresh(false);
    }
    private void state(String text,boolean enabled){
        setText(text);setEnabled(enabled);
        setTextColor(enabled?MainActivity.GREEN:MainActivity.GREY);
    }
    private void denied(){
        Toast.makeText(getContext(),lang.text("Ярлик не додано. Перевір дозвіл на створення ярликів.",
            "Shortcut not added. Check your home screen permissions.",
            "Ярлык не добавлен. Проверь разрешение на создание ярлыков."),Toast.LENGTH_LONG).show();
    }
    private void refresh(boolean settled){
        try{
            if(manager!=null){
                for(ShortcutInfo item:manager.getPinnedShortcuts()){
                    if(id.equals(item.getId())&&item.isEnabled()){
                        waiting=false;
                        state(lang.text("✓ Пульт на головному екрані","✓ Remote on home screen","✓ Пульт на главном экране"),false);
                        return;
                    }
                }
                if(manager.isRequestPinShortcutSupported()){
                    if(waiting&&!settled)return;
                    if(waiting){waiting=false;denied();}
                    state(lang.text("+ Пульт на головний екран","+ Add remote to home screen","+ Пульт на главный экран"),true);
                    return;
                }
            }
        }catch(RuntimeException unavailable){/* Launcher or profile unavailable. */}
        waiting=false;
        state(lang.text("Ярлики недоступні","Shortcuts unavailable","Ярлыки недоступны"),false);
    }
    private void request(){
        if(waiting||!origin.equals(PanelActivity.serverOrigin(address)))return;
        try{
            Context context=getContext();
            // Launch a private activity with the confirmed address. Keep explicit :80/:443
            // in the extra so manual-entry defaults cannot change the requested port.
            Intent intent=new Intent(context,PanelActivity.class).setAction(Intent.ACTION_VIEW)
                .putExtra("remote",address).putExtra("direct",true);
            ShortcutInfo item=new ShortcutInfo.Builder(context,id)
                .setShortLabel(lang.text("Пульт Apex","Apex Remote","Пульт Apex"))
                .setLongLabel("Apex Radio · "+origin)
                .setIcon(Icon.createWithResource(context,context.getApplicationInfo().icon))
                .setIntent(intent).build();
            if(manager.requestPinShortcut(item,null)){
                waiting=true;
                state(lang.text("Підтвердь додавання ярлика","Confirm shortcut","Подтверди добавление ярлыка"),false);
                postDelayed(check,2500);
                return;
            }
        }catch(RuntimeException rejected){/* Unsupported launcher or policy restriction. */}
        denied();refresh(false);
    }
    @Override public void onWindowFocusChanged(boolean focus){
        super.onWindowFocusChanged(focus);
        removeCallbacks(check);
        if(focus){
            refresh(false);
            if(waiting)postDelayed(check,1200);
        }
    }
    @Override protected void onDetachedFromWindow(){
        removeCallbacks(check);super.onDetachedFromWindow();
    }
}
