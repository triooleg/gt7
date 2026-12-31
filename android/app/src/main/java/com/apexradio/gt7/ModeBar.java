package com.apexradio.gt7;

import android.content.Context;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

/** Shared fixed navigation, separate from server power and WebView history. */
final class ModeBar extends LinearLayout {
    final TextView status;
    private final LinearLayout row;
    private boolean compact;
    private int dp(int n){return Math.round(n*getResources().getDisplayMetrics().density);}
    ModeBar(Context c,UiLanguage lang,boolean panel,OnClickListener switchMode,View extra){
        super(c);
        setOrientation(VERTICAL);
        setBackgroundColor(MainActivity.BG);
        row=new LinearLayout(c);
        row.setGravity(Gravity.CENTER_VERTICAL);
        addView(row,-1,-2);
        ImageView logo=new ImageView(c);
        logo.setImageDrawable(c.getApplicationInfo().loadIcon(c.getPackageManager()));
        LayoutParams logoParams=new LayoutParams(dp(33),dp(33));
        logoParams.rightMargin=dp(9);
        row.addView(logo,logoParams);
        String[] names={lang.text("Пульт","Remote","Пульт"),lang.text("Сервер","Server","Сервер")};
        for(int i=0;i<2;i++){
            boolean current=(i==0)==panel;
            Button tab=new Button(c);
            tab.setAllCaps(false);
            tab.setMinWidth(0);
            tab.setMinimumHeight(dp(48));
            tab.setMinHeight(dp(48));
            tab.setPadding(dp(3),dp(4),dp(3),dp(4));
            tab.setTypeface(Typeface.DEFAULT_BOLD);
            tab.setTextSize(15);
            tab.setText(names[i]);
            tab.setSelected(current);
            tab.setContentDescription(names[i]+(current?(lang.text(", поточний екран",", current screen",", текущий экран")):""));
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
        status.setTextColor(MainActivity.GREY);
        arrange(getResources().getConfiguration());
    }
    @Override protected void onConfigurationChanged(android.content.res.Configuration config){
        super.onConfigurationChanged(config);
        arrange(config);
    }
    private void arrange(android.content.res.Configuration config){
        boolean narrow=config.screenHeightDp<480&&config.screenWidthDp>=480;
        if(status.getParent()!=null){
            if(narrow==compact)return;
            ((android.view.ViewGroup)status.getParent()).removeView(status);
        }
        compact=narrow;
        setPadding(dp(12),dp(compact?1:5),dp(12),dp(compact?1:3));
        status.setGravity(Gravity.CENTER);
        status.setTextSize(12);
        status.setMaxLines(3);
        status.setPadding(0,dp(3),0,0);
        if(compact) {
            status.setGravity(Gravity.CENTER_VERTICAL);
            status.setTextSize(11);
            status.setMaxLines(2);
            status.setPadding(dp(8),0,0,0);
            row.addView(status,new LayoutParams(0,-2,1.5f));
        } else addView(status,-1,-2);
    }
}
