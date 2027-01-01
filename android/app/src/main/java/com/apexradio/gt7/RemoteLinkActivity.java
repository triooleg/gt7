package com.apexradio.gt7;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.os.Bundle;
import android.widget.Toast;

/** Untrusted browser entry point. Never forward intent extras or launch the local GT7 receiver. */
public final class RemoteLinkActivity extends Activity {
    @Override protected void onCreate(Bundle saved){
        super.onCreate(saved);
        UiLanguage lang=UiLanguage.read(this);
        Intent intent=getIntent();
        String url=Intent.ACTION_VIEW.equals(intent.getAction())?RemoteLink.parse(intent.getDataString()):null;
        if(url==null||PanelActivity.serverOrigin(url)==null){
            Toast.makeText(this,lang.text("Невірне посилання на локальний пульт","Invalid local remote link",
                "Неверная ссылка на локальный пульт"),Toast.LENGTH_LONG).show();
            finish();return;
        }
        AlertDialog dialog=new AlertDialog.Builder(this)
            .setTitle(lang.text("Відкрити пульт Apex Radio?","Open the Apex Radio remote?","Открыть пульт Apex Radio?"))
            .setMessage(url+"\n\n"+lang.text("Звір адресу з вікном свого сервера перед підключенням.",
                "Check this address against your server window before connecting.",
                "Перед подключением сверь адрес с окном своего сервера."))
            .setNegativeButton(android.R.string.cancel,(d,w)->finish())
            .setOnCancelListener(d->finish())
            .setPositiveButton(lang.text("Підключити","Connect","Подключить"),(d,w)->{
                getSharedPreferences("radio",MODE_PRIVATE).edit().putString("remote",url).apply();
                startActivity(new Intent(this,PanelActivity.class).putExtra("remote",url).putExtra("direct",true));
                finish();
            }).show();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setFilterTouchesWhenObscured(true);
    }
}
