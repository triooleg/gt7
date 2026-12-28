// Run only in the disposable /test installation with "/demo <scratch-folder>".
using System;
using System.IO;
using System.Reflection;
using System.Windows.Forms;
using System.Diagnostics;

class Smoke {
    static Type app;
    static Form window;
    static object Get(string field){
        return app.GetField(field,BindingFlags.Instance|BindingFlags.NonPublic).GetValue(window);
    }
    [STAThread] static int Main(string[] args){
        if(args.Length!=2||args[0]!="/demo"||!Path.GetFullPath(args[1]).Contains(@"\runtime\"))return 2;
        var file=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"ApexRadio.exe");
        app=Assembly.LoadFrom(file).GetType("Apex");
        app.GetField("store",BindingFlags.Static|BindingFlags.NonPublic).SetValue(null,Path.GetFullPath(args[1]));
        foreach(var field in new[]{"show","close"})
            app.GetField(field,BindingFlags.Static|BindingFlags.NonPublic).SetValue(null,
                new System.Threading.EventWaitHandle(false,System.Threading.EventResetMode.AutoReset));
        window=(Form)Activator.CreateInstance(app,BindingFlags.Instance|BindingFlags.NonPublic,null,new object[]{true},null);
        var timeout=DateTime.Now.AddMinutes(5);
        var timer=new Timer{Interval=500};
        int result=1, stage=0;
        timer.Tick+=(s,e)=>{
            if((bool)Get("changing")&&DateTime.Now<timeout)return;
            var tray=(NotifyIcon)Get("tray");
            var power=(ToolStripMenuItem)Get("menuPower");
            var button=(Button)Get("power");
            var flag=Path.Combine(args[1],"server-stopped");
            if(stage==0 && (string)Get("state")=="running" && ((Button)Get("panel")).Enabled &&
               ((Label)Get("pin")).Text.Length==6 && tray.Visible && !(bool)Get("checking")){
                var flags=BindingFlags.Instance|BindingFlags.NonPublic;
                var refresh=app.GetMethod("UpdateState",flags);
                var pending=app.GetField("pending",flags);
                tray.Visible=false;
                pending.SetValue(window,"99.0.0");
                refresh.Invoke(window,new object[]{null});
                const string title="Обновить до v99.0.0";
                if(tray.Icon!=Get("update")||!tray.Text.Contains("99.0.0")||
                    ((ToolStripMenuItem)Get("menuUpdate")).Text!=title||
                    ((Button)Get("upgrade")).Text!=title)throw new Exception("Update badge");
                refresh.Invoke(window,new object[]{"Загрузка…"});
                if(!((Button)Get("upgrade")).Text.Contains(title)||
                   !((ToolStripMenuItem)Get("menuUpdate")).Text.Contains(title))throw new Exception("Lost update number");
                pending.SetValue(window,"");
                refresh.Invoke(window,new object[]{null});
                if(tray.Icon!=Get("normal")||((Button)Get("upgrade")).Text!="Обновить")throw new Exception("Stale update badge");
                if(!((Button)Get("licenseButton")).Enabled||!((ToolStripMenuItem)Get("menuLicense")).Enabled||
                   !File.Exists(Path.Combine(args[1],"license-start")))throw new Exception("License profile");
                power.PerformClick();
                if(Get("host")!=null||!File.Exists(flag)||((Button)Get("panel")).Enabled||
                   button.Text!="Запустить сервер"||button.Text!=power.Text)throw new Exception("Stop");
                app.GetField("seconds",flags).SetValue(window,14);
                app.GetMethod("Pulse",flags).Invoke(window,null);
                if((bool)Get("changing")||Get("host")!=null)throw new Exception("Unexpected restart");
                // A disposable loopback fixture can also exercise discovery and restart.
                if(File.Exists(Path.Combine(args[1],"loopback-fixture"))){
                    typeof(Button).GetMethod("OnClick",flags).Invoke(button,new object[]{EventArgs.Empty});
                    if(File.Exists(flag))throw new Exception("Start");
                    stage=1;
                    return;
                }
                result=0;
            }else if(stage==1 && Get("host")!=null && (string)Get("state")=="waiting" && button.Enabled){
                if(button.Text!="Остановить сервер"||power.Text!=button.Text)throw new Exception("Power state");
                power.PerformClick();
                if(Get("host")!=null||!File.Exists(flag))throw new Exception("Second stop");
                Console.WriteLine("Loopback restart and second stop OK");
                result=0;
            }else if(DateTime.Now<timeout)return;
            if(result==0)Console.WriteLine("Tray, update badge, pairing, demo, manual stop and auto-scan suppression OK");
            else Console.WriteLine("Startup failed: "+((Label)Get("status")).Text);
            timer.Stop();
            app.GetMethod("Quit",BindingFlags.Instance|BindingFlags.NonPublic).Invoke(window,new object[]{false});
        };
        timer.Start();
        Application.Run(window);
        return result;
    }
}
