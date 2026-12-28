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
        int result=1;
        timer.Tick+=(s,e)=>{
            if((bool)Get("changing")&&DateTime.Now<timeout)return;
            if((string)Get("state")=="running"&&((Button)Get("panel")).Enabled&&
                ((Label)Get("pin")).Text.Length==6&&((NotifyIcon)Get("tray")).Visible){
                var tray=(NotifyIcon)Get("tray");
                var indicate=app.GetMethod("Indicate",BindingFlags.Instance|BindingFlags.NonPublic);
                tray.Visible=false; // do not notify the desktop about a synthetic version
                indicate.Invoke(window,new object[]{"2.1.0",false});
                if(tray.Icon!=Get("update")||!tray.Text.Contains("2.1.0")||
                    !((ToolStripMenuItem)Get("menuUpdate")).Text.Contains("2.1.0"))throw new Exception("Update badge");
                indicate.Invoke(window,new object[]{"",false});
                if(tray.Icon!=Get("normal"))throw new Exception("Stale update badge");
                result=0;Console.WriteLine("Tray, update badge, pairing code, dashboard and demo stream OK");
            }else if(DateTime.Now<timeout && (string)Get("state")=="running")return;
            else Console.WriteLine("Startup failed: "+((Label)Get("status")).Text);
            timer.Stop();
            app.GetMethod("Quit",BindingFlags.Instance|BindingFlags.NonPublic).Invoke(window,new object[]{false});
        };
        timer.Start();
        Application.Run(window);
        return result;
    }
}
