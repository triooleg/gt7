package com.apexradio.gt7;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.Locale;

/** Android shell only. Keep spoken language and a saved web remote language independent. */
enum UiLanguage {
    UK("uk","UA"), EN("en","EN"), RU("ru","RU");
    final String code, label;
    UiLanguage(String code,String label){this.code=code;this.label=label;}
    String text(String uk,String en,String ru){return this==RU?ru:this==EN?en:uk;}
    static UiLanguage read(Context context){
        SharedPreferences prefs=context.getSharedPreferences("radio",0);
        String selected=prefs.getString("shellLanguage","");
        for(UiLanguage item:values())if(item.code.equals(selected))return item;
        if(prefs.contains("en"))return prefs.getBoolean("en",true)?EN:UK;
        String device=Locale.getDefault().getLanguage();
        return "ru".equals(device)?RU:"uk".equals(device)?UK:EN;
    }
}
