package com.apexradio.gt7;

import android.content.Context;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/** Shared fixed navigation, separate from server power and WebView history. */
final class ModeBar extends LinearLayout {
    final TextView status;
    private int dp(int n){return Math.round(n*getResources().getDisplayMetrics().density);}
    ModeBar(Context c,boolean en,boolean panel,OnClickListener switchMode,View extra){
        super(c);
        setOrientation(VERTICAL);
        setBackgroundColor(MainActivity.BG);
        setPadding(dp(12),dp(5),dp(12),dp(3));
        LinearLayout row=new LinearLayout(c);
        row.setGravity(Gravity.CENTER_VERTICAL);
        addView(row,-1,-2);
        String[] names=en?new String[]{"Server","Remote"}:new String[]{"Сервер","Пульт"};
        for(int i=0;i<2;i++){
            boolean current=(i==1)==panel;
            Button tab=new Button(c);
            tab.setAllCaps(false);
            tab.setMinWidth(0);
            tab.setMinHeight(dp(48));
            tab.setPadding(dp(3),dp(4),dp(3),dp(4));
            tab.setTypeface(Typeface.DEFAULT_BOLD);
            tab.setTextSize(15);
            tab.setText((current?"✓  ":"")+names[i]);
            tab.setSelected(current);
            tab.setContentDescription(names[i]+(current?(en?", current screen":", поточний екран"):""));
            tab.setTextColor(current?MainActivity.BG:MainActivity.WHITE);
            GradientDrawable shape=new GradientDrawable();
            shape.setColor(current?MainActivity.GREEN:MainActivity.SOFT);
            shape.setCornerRadius(dp(13));
            tab.setBackground(shape);
            if(current)tab.setClickable(false);
            else tab.setOnClickListener(switchMode);
            LayoutParams lp=new LayoutParams(0,-2,1);
            if(i>0)lp.leftMargin=dp(7);
            row.addView(tab,lp);
        }
        if(extra!=null)row.addView(extra,dp(48),dp(48));
        status=new TextView(c);
        status.setTextSize(12);
        status.setTextColor(MainActivity.GREY);
        status.setGravity(Gravity.CENTER);
        status.setPadding(0,dp(3),0,0);
        addView(status,-1,-2);
    }
}
