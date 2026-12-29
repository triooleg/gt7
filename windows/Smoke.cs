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
    static void CheckLabels(){
        foreach(Control c in window.Controls){
            if(!(c is Button||c is Label)||c.Text.Length==0)continue;
            var size=TextRenderer.MeasureText(c.Text,c.Font,c.ClientSize,TextFormatFlags.WordBreak);
            if(size.Height>c.ClientSize.Height||size.Width>c.ClientSize.Width)
                throw new Exception("Clipped control: "+c.GetType().Name);
        }
    }
    static void CheckLink(bool online){
        var link=(LinkLabel)Get("address");
        if(link.Enabled!=online||((Button)Get("copyAddress")).Enabled!=online||
           (online?link.Text!=(string)Get("url"):link.Text.Contains("http")))
            throw new Exception("Panel address state");
        if(online&&TextRenderer.MeasureText("http://192.168.100.200:8787/",link.Font).Width>link.Width)
            throw new Exception("Panel address clipped");
    }
    static void CheckLanguages(string profile){
        var language=(ComboBox)Get("language");
        var tray=(NotifyIcon)Get("tray");
        var before=Get("host");
        var code=((Label)Get("pin")).Text;
        var path=Path.Combine(profile,"ui-language");
        language.SelectedIndex=1;
        if(File.ReadAllText(path)!="en"||((Button)Get("power")).Text!="Stop demo"||
           ((Button)Get("upgrade")).Text!="Update"||((ToolStripMenuItem)Get("menuUpdate")).Text!="Update to v99.0.0"||
           ((Button)Get("licenseButton")).Text!="License"||!((Label)Get("status")).Text.Contains("simulated"))
            throw new Exception("English labels or language storage");
        foreach(Control c in window.Controls)
            if(System.Text.RegularExpressions.Regex.IsMatch(c.Text,"[\\u0400-\\u04ff]"))
                throw new Exception("Untranslated server control");
        foreach(ToolStripItem item in tray.ContextMenuStrip.Items)
            if(System.Text.RegularExpressions.Regex.IsMatch(item.Text,"[\\u0400-\\u04ff]"))
                throw new Exception("Untranslated tray item");
        CheckLabels();
        language.SelectedIndex=0;
        if(File.ReadAllText(path)!="uk"||((Button)Get("power")).Text!="Зупинити демо"||
           before!=Get("host")||((Label)Get("pin")).Text!=code)
            throw new Exception("Language switch changed the server session");
        Console.WriteLine("Live English/Ukrainian switch, tray, server session and saved language OK");
    }
    // Exercise transitions on the disposable demo host without touching the
    // clipboard, inviting any real device, or changing its authorisations.
    static void CheckBindings(){
        const BindingFlags flags=BindingFlags.Instance|BindingFlags.NonPublic;
        var render=app.GetMethod("ShowStatus",flags);
        var unlink=(Button)Get("unpairButton");
        var title=(Label)Get("addressTitle");
        var demo=app.GetField("demo",flags);
        var url=app.GetField("url",flags);
        var old=url.GetValue(window);
        if(!title.Text.Contains("ПК")||!title.Text.Contains("Демо")||unlink.Enabled)
            throw new Exception("Demo address");
        CheckLink(true);
        demo.SetValue(window,false);
        url.SetValue(window,"http://192.0.2.10:8787/");
        var pinPath=Path.Combine((string)Get("data"),"pin");
        var issued=File.GetLastWriteTimeUtc(pinPath);
        render.Invoke(window,new object[]{"{\"state\":\"offline\",\"has_pin\":false}"});
        if(((Label)Get("pin")).Text.Length!=6)throw new Exception("Stale status hid fresh PIN");
        try{
            File.SetLastWriteTimeUtc(pinPath,DateTime.UtcNow.AddMinutes(-16));
            render.Invoke(window,new object[]{"{\"state\":\"offline\",\"paired\":2,\"has_pin\":false}"});
        }finally{File.SetLastWriteTimeUtc(pinPath,issued);}
        CheckLink(true);
        if(!title.Text.Contains("2")||!unlink.Enabled||((Label)Get("pin")).Text.Length==6)
            throw new Exception("Consumed PIN or unpair state");
        render.Invoke(window,new object[]{"{\"state\":\"running\",\"paired\":2}"});
        if(unlink.Enabled)throw new Exception("Unpair during race");
        demo.SetValue(window,true);
        url.SetValue(window,old);
        render.Invoke(window,new object[]{"{\"state\":\"running\",\"paired\":0}"});
        Console.WriteLine("Demo URL, offline pairing count, PIN hiding, race guard OK");
    }
    static void PairLoopback(){
        const string url="http://127.0.0.1:8787/";
        if((string)Get("url")!=url)throw new Exception("Expected disposable loopback server");
        using(var client=new System.Net.WebClient()){
            client.Proxy=null;
            client.Headers["Origin"]=url.TrimEnd('/');
            client.UploadString(url+"api/v1/pair",((Label)Get("pin")).Text);
        }
    }
    static void CheckReveal(NotifyIcon tray){
        var click=typeof(NotifyIcon).GetMethod("OnMouseClick",BindingFlags.Instance|BindingFlags.NonPublic);
        window.Hide();
        click.Invoke(tray,new object[]{new MouseEventArgs(MouseButtons.Right,1,0,0,0)});
        if(window.Visible)throw new Exception("Right click exposed window");
        window.Left=-32000;
        click.Invoke(tray,new object[]{new MouseEventArgs(MouseButtons.Left,1,0,0,0)});
        if(!window.Visible||!Screen.FromControl(window).WorkingArea.IntersectsWith(window.Bounds))
            throw new Exception("Tray reveal outside screen");
        window.WindowState=FormWindowState.Minimized;
        var tick=(Timer)Get("tick");
        tick.Stop();
        var signal=(System.Threading.EventWaitHandle)app.GetField("show",BindingFlags.Static|BindingFlags.NonPublic).GetValue(null);
        signal.Set();
        var watch=Stopwatch.StartNew();
        while((!window.Visible||window.WindowState!=FormWindowState.Normal)&&watch.ElapsedMilliseconds<2000){
            Application.DoEvents();System.Threading.Thread.Sleep(5);
        }
        if(!window.Visible||window.WindowState!=FormWindowState.Normal)throw new Exception("Shortcut reveal");
        window.Hide();tick.Start();
        Console.WriteLine("Tray, offscreen and shortcut restore without polling OK: "+watch.ElapsedMilliseconds+" ms");
    }
    [STAThread] static int Main(string[] args){
        if(args.Length!=2||args[0]!="/demo"||!Path.GetFullPath(args[1]).Contains(@"\runtime\"))return 2;
        Application.ThreadException+=(s,e)=>{
            Console.Error.WriteLine(e.Exception);
            Environment.Exit(1);
        };
        var file=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"ApexRadio.exe");
        app=Assembly.LoadFrom(file).GetType("Apex");
        app.GetField("store",BindingFlags.Static|BindingFlags.NonPublic).SetValue(null,Path.GetFullPath(args[1]));
        foreach(var field in new[]{"show","close"})
            app.GetField(field,BindingFlags.Static|BindingFlags.NonPublic).SetValue(null,
                new System.Threading.EventWaitHandle(false,System.Threading.EventResetMode.AutoReset));
        Directory.CreateDirectory(args[1]);
        File.WriteAllText(Path.Combine(args[1],"ui-language"),"uk");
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
                timer.Stop();
                CheckReveal(tray);
                timer.Start();
                CheckLabels();
                CheckBindings();
                var remaining=(DateTime)Get("nextUpdateCheck")-DateTime.UtcNow;
                if(remaining.TotalMinutes<174||remaining.TotalMinutes>180)throw new Exception("Update interval");
                var badge=(Label)Get("updateBadge");
                var upgrade=(Button)Get("upgrade");
                var refresh=app.GetMethod("UpdateState",flags);
                var pending=app.GetField("pending",flags);
                tray.Visible=false;
                pending.SetValue(window,"99.0.0");
                refresh.Invoke(window,new object[]{null});
                CheckLanguages(args[1]);
                const string title="Оновити до v99.0.0";
                if(tray.Icon!=Get("update")||!tray.Text.Contains("99.0.0")||
                    ((ToolStripMenuItem)Get("menuUpdate")).Text!=title||
                    upgrade.AccessibleName!=title||badge.Text!="v99.0.0"||
                    badge.BackColor.R<180||badge.BackColor.G>60||!upgrade.Bounds.Contains(badge.Bounds)||
                    TextRenderer.MeasureText(badge.Text,badge.Font).Width>badge.Width)throw new Exception("Update badge");
                refresh.Invoke(window,new object[]{"Завантаження…"});
                CheckLabels();
                if(!upgrade.AccessibleName.Contains(title)||badge.Text!="v99.0.0"||
                   !((ToolStripMenuItem)Get("menuUpdate")).Text.Contains(title))throw new Exception("Lost update number");
                pending.SetValue(window,"");
                refresh.Invoke(window,new object[]{null});
                if(badge.Visible||badge.Text!=""||upgrade.Padding.Right!=0||tray.Icon!=Get("normal")||((Button)Get("upgrade")).Text!="Оновити")throw new Exception("Stale update badge");
                if(!((Button)Get("licenseButton")).Enabled||!((ToolStripMenuItem)Get("menuLicense")).Enabled||
                   !File.Exists(Path.Combine(args[1],"license-start")))throw new Exception("License profile");
                power.PerformClick();
                CheckLink(false);
                if(Get("host")!=null||!File.Exists(flag)||((Button)Get("panel")).Enabled||
                   button.Text!="Запустити сервер"||button.Text!=power.Text)throw new Exception("Stop");
                app.GetField("nextUpdateCheck",flags).SetValue(window,DateTime.UtcNow.AddSeconds(-1));
                app.GetMethod("Pulse",flags).Invoke(window,null);
                if((DateTime)Get("nextUpdateCheck")<DateTime.UtcNow.AddMinutes(179))
                    throw new Exception("Missed scheduled update after sleep");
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
            }else if(stage==1 && Get("host")!=null && (string)Get("state")=="waiting" && button.Enabled&&
                     ((Label)Get("pin")).Text.Length==6){
                if(button.Text!="Зупинити сервер"||power.Text!=button.Text)throw new Exception("Power state");
                PairLoopback();stage=2;return;
            }else if(stage==2 && ((Button)Get("unpairButton")).Enabled){
                CheckLink(true);
                if((int)Get("paired")!=1||((Label)Get("pin")).Text.Length==6)
                    throw new Exception("Expected a single paired browser and hidden PIN");
                app.GetMethod("RequestUnpair",BindingFlags.Instance|BindingFlags.NonPublic).Invoke(window,null);
                if(((Button)Get("unpairButton")).Enabled)throw new Exception("Duplicate unpair enabled");
                stage=3;return;
            }else if(stage==3 && (int)Get("paired")==0 && ((Label)Get("pin")).Text.Length==6){
                PairLoopback();stage=4;return;
            }else if(stage==4 && ((Button)Get("unpairButton")).Enabled){
                Console.WriteLine("Loopback pairing, unpair acknowledgement and new code OK");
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
