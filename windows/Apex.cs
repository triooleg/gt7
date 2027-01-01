using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Diagnostics;
using System.Windows.Forms;
using System.Drawing;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

#pragma warning disable 0649 // JSON fields populated by JavaScriptSerializer
class Device {
    public string name, id, ip, bind, lan;
    public override string ToString(){return name+"    "+ip;}
}
class Result {
    public Device[] found;
    public Device selected;
    public string code, qr, version, file, state, serial;
    public int clients, voices, paired;
    public bool has_pin, assigned;
    public string unpaired;
}
class Entitlement {
    public bool allowed, success;
    public string status, message;
    public long? expires_at;
    public int failures;
}

#pragma warning restore 0649
class Apex : Form {
    static string T(string uk,string en){return UiLanguage.T(uk,en);}
    ComboBox language;
    // Retain display formatters, not translated text, for a live language switch.
    static void Bind(Control c,Func<string> text){c.Tag=text;c.Text=text();}
    static void Bind(ToolStripItem c,Func<string> text){c.Tag=text;c.Text=text();}
    void SwitchLanguage(){
        bool english=language.SelectedIndex==1;
        if(english==UiLanguage.English)return;
        try{UiLanguage.Save(store,english);}
        catch(Exception e){
            if(!(e is IOException||e is UnauthorizedAccessException))throw;
            language.SelectedIndex=UiLanguage.English?1:0;
            Warn(T("Не вдалося зберегти мову.","Could not save the language setting."));
            return;
        }
        UiLanguage.English=english;
        foreach(Control c in Controls)if(c.Tag is Func<string>)c.Text=((Func<string>)c.Tag)();
        foreach(ToolStripItem item in tray.ContextMenuStrip.Items)
            if(item.Tag is Func<string>)item.Text=((Func<string>)item.Tag)();
        address.AccessibleName=T("Адреса пульта","Remote address");
        licenseText.Text=LicenseSummary();
        UpdateState();
    }
    static string LicenseMessage(Entitlement value){
        if(!UiLanguage.English)return value.message;
        if(value.status=="warning"&&value.success)
            return "Check failed ("+value.failures+" of 3). Retrying in 3 hours.";
        string message=value.message??"";
        const string failed="Три невдалі перевірки. Перевірте ліцензію. ";
        string prefix="";
        if(message.StartsWith(failed)){
            prefix="Three checks failed. Check your license. ";
            message=message.Substring(failed.Length);
        }
        switch(message){
            case "Сервер ліцензій недоступний. Перевірте з’єднання й повторіть спробу.":return prefix+"License server unavailable. Check the connection and try again.";
            case "Строк дії ліцензії минув.":return prefix+"License expired.";
            case "Ліцензію відкликано.":return prefix+"License revoked.";
            case "Неправильний код ліцензії.":return prefix+"Invalid license code.";
            case "Код уже прив’язано до іншої інсталяції.":return prefix+"Code already used on another installation.";
            case "Пробний період закінчився. Введіть код ліцензії.":return "Trial ended. Enter a license code.";
            case "Ліцензію підтверджено.":return "License verified.";
            case "Пробний період — 30 днів.":return "Free trial for 30 days.";
            case "Перевірте доступ до папки ліцензії.":return "Check access to the license folder.";
            default:return prefix+"Check your license and try again.";
        }
    }
    static string root=AppDomain.CurrentDomain.BaseDirectory;
    static string store=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"ApexRadio");
    static string current=File.ReadAllText(Path.Combine(root,"VERSION")).Trim();
    string data=Path.Combine(store,"data"), url="", pending="", state="";
    Device active;
    Process host,relay,preparing,pairOwner;
    bool changing, quitting, checking, demo, installing;
    NotifyIcon tray=new NotifyIcon();
    Icon normal=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
    Icon update=new Icon(Path.Combine(root,"available.ico"));
    Label status,details,pin,addressTitle,licenseText;
    LinkLabel address;
    Button copyAddress,unpairButton;
    DateTime copiedUntil,unpairDeadline;
    string unpairId="";
    int paired;
    Entitlement license;
    bool licensing;
    DateTime licenseCheck, nextUpdateCheck;
    Label updateBadge;
    int storageErrors;
    PictureBox qr;
    ComboBox ip;
    Button panel,upgrade,power,connectButton,scanButton,codeButton,demoButton,licenseButton;
    ToolStripMenuItem menuLicense;
    ToolStripMenuItem menuPower,menuPanel,menuSound,menuAI;
    bool stopped;
    string StopFlag { get { return Path.Combine(store,"server-stopped"); } }
    ToolStripMenuItem menuUpdate;
    System.Windows.Forms.Timer tick=new System.Windows.Forms.Timer{Interval=1000};
    int seconds;
    bool reporting;
    string lastReport="";
    DateTime nextReport;
    Task<Result> serialRequest;
    DateTime nextSerialCheck;
    static readonly DateTime SerialPollEnd=new DateTime(2027,4,2,0,0,0,DateTimeKind.Utc);
    readonly bool reportInstalled=String.Equals(Application.ExecutablePath,
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                     "Programs","ApexRadio","ApexRadio.exe"),StringComparison.OrdinalIgnoreCase)
        && !Environment.GetCommandLineArgs().Contains("/demo");
    DateTime retry=DateTime.MinValue;
    Color lime=Color.FromArgb(192,252,50);
    static EventWaitHandle close,show;
    RegisteredWaitHandle showListener;
    bool restoring;
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern bool IsIconic(IntPtr target);
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern bool ShowWindow(IntPtr target,int command);
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern bool AllowSetForegroundWindow(int pid);
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern IntPtr GetLastActivePopup(IntPtr owner);
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern bool SetForegroundWindow(IntPtr target);
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern bool IsWindowVisible(IntPtr target);

    [STAThread] static void Main(string[] args){
        bool first;
        show=new EventWaitHandle(false,EventResetMode.AutoReset,@"Local\ApexRadio.Show");
        using(var mutex=new Mutex(true,@"Local\ApexRadio.Desktop",out first)){
            if(!first){
                // Pass the shortcut's foreground permission only to this installation.
                using(var self=Process.GetCurrentProcess())
                foreach(var p in Process.GetProcessesByName(self.ProcessName))using(p){
                    try{
                        if(p.Id!=self.Id && p.SessionId==self.SessionId &&
                           String.Equals(p.MainModule.FileName,Application.ExecutablePath,StringComparison.OrdinalIgnoreCase))
                            AllowSetForegroundWindow(p.Id);
                    }catch(System.ComponentModel.Win32Exception){}
                    catch(InvalidOperationException){}
                }
                show.Set();return;
            }
            close=new EventWaitHandle(false,EventResetMode.AutoReset,@"Local\ApexRadio.Exit");
            Directory.SetCurrentDirectory(root);
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new Apex(args.Contains("/tray")));
            GC.KeepAlive(mutex);
        }
    }
    Label TextAt(Func<string> text,int x,int y,int w,int h,float size,Color color){
        var l=new Label{Bounds=new Rectangle(x,y,w,h),Font=new Font("Segoe UI",size,FontStyle.Bold),ForeColor=color,AutoEllipsis=true};
        Bind(l,text);Controls.Add(l);return l;
    }
    Button Btn(Func<string> name,int x,int y,int w,Action click,bool main=false){
        var b=new Button{Bounds=new Rectangle(x,y,w,42),FlatStyle=FlatStyle.Flat,BackColor=main?lime:Color.FromArgb(41,49,58),ForeColor=main?Color.Black:Color.White,Cursor=Cursors.Hand};
        Bind(b,name);b.FlatAppearance.BorderSize=0;b.Click+=(s,e)=>click();Controls.Add(b);return b;
    }
    Apex(bool hidden){
        UiLanguage.English=UiLanguage.Read(store);
        Text="Apex Radio   •   "+current;Icon=normal;
        AutoScaleMode=AutoScaleMode.Dpi;AutoScaleDimensions=new SizeF(96,96);
        ClientSize=new Size(516,568);FormBorderStyle=FormBorderStyle.FixedSingle;
        MaximizeBox=false;StartPosition=FormStartPosition.CenterScreen;
        Font=new Font("Segoe UI",10);BackColor=Color.FromArgb(15,19,25);
        TextAt(()=>"APEX RADIO",24,17,184,44,20,lime);
        language=new ComboBox{Bounds=new Rectangle(209,24,61,30),
            AccessibleName="Мова / Language",DropDownStyle=ComboBoxStyle.DropDownList};
        language.Items.AddRange(new object[]{"UA","EN"});
        language.SelectedIndex=UiLanguage.English?1:0;
        language.SelectedIndexChanged+=(s,e)=>SwitchLanguage();
        Controls.Add(language);
        power=Btn(()=>T("Зупинити сервер","Stop server"),279,17,212,ToggleServer);
        status=TextAt(()=>T("Перевірка ліцензії…","Checking license…"),24,68,469,28,14,Color.White);
        details=TextAt(()=>T("Увімкни консоль у домашній мережі","Turn on the console on your home network"),25,97,470,39,10,Color.Silver);
        licenseText=TextAt(()=>"",25,140,285,25,10,lime);
        licenseButton=Btn(()=>T("Ліцензія","License"),319,135,172,LicenseDialog);
        licenseButton.Height=32;
        ip=new ComboBox{Bounds=new Rectangle(25,180,282,36),Font=new Font("Segoe UI",12),MaxLength=15};
        Controls.Add(ip);
        connectButton=Btn(()=>T("Підключити PS5","Connect PS5"),319,173,172,Connect);
        panel=Btn(()=>T("Відкрити пульт","Open remote"),25,234,282,()=>Open(),true);panel.Enabled=false;
        scanButton=Btn(()=>T("Знайти знову","Search again"),319,234,172,()=>Scan("scan",true));
        addressTitle=TextAt(()=>T("Пульт на ПК і телефоні","PC and phone remote"),25,291,292,28,13,Color.White);
        address=new LinkLabel{Bounds=new Rectangle(25,323,291,27),Font=new Font("Segoe UI",10,FontStyle.Bold),
            AccessibleName=T("Адреса пульта","Remote address"),TabStop=true,LinkColor=Color.LightSkyBlue,
            ActiveLinkColor=lime,VisitedLinkColor=Color.LightSkyBlue,DisabledLinkColor=Color.Silver};
        address.LinkClicked+=(s,e)=>Open();
        Controls.Add(address);
        copyAddress=Btn(()=>T("Копіювати посилання","Copy link"),25,354,282,CopyAddress);
        copyAddress.Height=32;
        pin=TextAt(()=>"—",25,390,292,47,22,lime);
        codeButton=Btn(()=>T("Новий код","New code"),25,441,132,()=>Pair(true));
        demoButton=Btn(()=>T("Демо","Demo"),168,441,139,async ()=>await Start(null,true));
        qr=new PictureBox{Bounds=new Rectangle(332,286,146,146),SizeMode=PictureBoxSizeMode.Zoom};
        Controls.Add(qr);
        unpairButton=Btn(()=>T("Відв’язати всі пульти","Unpair all remotes"),319,441,172,Unpair);
        Btn(()=>"Discord",25,503,132,()=>Discord(false));
        upgrade=Btn(()=>T("Оновити","Update"),168,503,323,UpdateClick);
        updateBadge=new Label{Visible=false,TextAlign=ContentAlignment.MiddleCenter,
            BackColor=Color.FromArgb(193,29,51),ForeColor=Color.White,
            Font=new Font(Font,FontStyle.Bold),Cursor=Cursors.Hand};
        updateBadge.Click+=(s,e)=>upgrade.PerformClick();
        Controls.Add(updateBadge);
        updateBadge.BringToFront();
        var menu=new ContextMenuStrip();
        Bind(menu.Items.Add("",null,(s,e)=>Reveal()),()=>T("Відкрити Apex Radio","Open Apex Radio"));
        menuPower=new ToolStripMenuItem("",null,(s,e)=>ToggleServer());Bind(menuPower,()=>T("Зупинити сервер","Stop server"));
        menuPanel=new ToolStripMenuItem("",null,(s,e)=>Open());Bind(menuPanel,()=>T("Пульт","Remote"));
        menuSound=new ToolStripMenuItem("",null,(s,e)=>Sound());Bind(menuSound,()=>T("Перевірити звук","Test sound"));
        menu.Items.AddRange(new ToolStripItem[]{menuPower,menuPanel,menuSound});
        menuAI=new ToolStripMenuItem("",null,(s,e)=>Open(true));
        Bind(menuAI,()=>T("Пульт із локальним ШІ","Local AI remote"));
        menu.Items.Add(menuAI);
        menuLicense=new ToolStripMenuItem("",null,(s,e)=>LicenseDialog());Bind(menuLicense,()=>T("Ліцензія","License"));
        menu.Items.Add(menuLicense);
        menuUpdate=new ToolStripMenuItem("",null,(s,e)=>UpdateClick());Bind(menuUpdate,()=>T("Оновити","Update"));menu.Items.Add(menuUpdate);
        Bind(menu.Items.Add("",null,(s,e)=>Discord(true)),()=>T("Відключити Discord","Disconnect Discord"));
        Bind(menu.Items.Add("",null,(s,e)=>Quit(false)),()=>T("Вийти","Exit"));
        tray.ContextMenuStrip=menu;tray.Text="Apex Radio "+current;tray.Icon=normal;tray.Visible=true;
        tray.MouseClick+=(s,e)=>{if(e.Button==MouseButtons.Left)Reveal();};
        tray.BalloonTipClicked+=(s,e)=>Reveal();
        FormClosing+=(s,e)=>{if(!quitting&&e.CloseReason==CloseReason.UserClosing){e.Cancel=true;Hide();}
            else{quitting=true;if(showListener!=null)showListener.Unregister(null);
                tick.Stop();Stop();tray.Visible=false;tray.Dispose();}};
        Resize+=(s,e)=>{if(!restoring&&WindowState==FormWindowState.Minimized)Hide();};
        RefreshPower();
        Shown+=async (s,e)=>{if(hidden)Hide();stopped=File.Exists(StopFlag);
            showListener=ThreadPool.RegisterWaitForSingleObject(show,(state,timedOut)=>{
                try{BeginInvoke((Action)Reveal);}
                catch(InvalidOperationException){} // Form has already closed.
            },null,Timeout.Infinite,false);
            tick.Tick+=(a,b)=>Pulse();tick.Start();Check(false);await CheckLicense(null);};
    }
    bool Licensed {get{return license!=null&&license.allowed;}}
    static readonly DateTime Epoch=new DateTime(1970,1,1,0,0,0,DateTimeKind.Utc);
    string LicenseSummary(){
        if(license==null)return T("Перевірка ліцензії…","Checking license…");
        if(license.status=="storage_error")return T("Немає доступу до профілю ліцензії","Cannot access the license profile");
        if(!license.allowed)return license.status=="expired"?T("Термін дії минув","Expired"):T("Потрібно перевірити ліцензію","Check your license");
        if(license.failures>0)return T("Перевірка не пройшла • ","Check failed • ")+license.failures+T(" із 3"," of 3");
        string kind=license.status=="trial"?T("Пробний період","Trial"):T("Ліцензія","License");
        return license.expires_at.HasValue?kind+T(" до "," until ")+Epoch.AddSeconds(license.expires_at.Value)
            .ToLocalTime().ToString("dd.MM.yyyy HH:mm"):kind+T(" активна"," active");
    }
    void ShowLicenseBlock(){
        Bind(status,()=>T("Для запуску потрібна ліцензія","License required"));
        Bind(details,()=>T("Відкрий «Ліцензія» та введи код. Заїзди й налаштування збережено.","Open License and enter your code. Your races and settings are safe."));
    }
    void ApplyLicense(Entitlement result){
        bool notify=!result.allowed&&(license==null||Licensed||license.status!=result.status);
        license=result;
        licenseText.Text=LicenseSummary();
        licenseText.ForeColor=Licensed&&license.failures==0?lime:Color.Orange;
        licenseCheck=DateTime.UtcNow.AddMinutes(1);
        if(Licensed&&license.expires_at.HasValue){
            var end=Epoch.AddSeconds(license.expires_at.Value);
            if(end<licenseCheck)licenseCheck=end;
        }
        if(!Licensed){
            if(host!=null||relay!=null)Stop();
            ShowLicenseBlock();
            if(notify)tray.ShowBalloonTip(10000,T("Apex Radio • ліцензія","Apex Radio • License"),
                license.failures>=3?T("Три невдалі перевірки. Перевір ліцензію.","Three checks failed. Check your license."):
                licenseText.Text+T(". Відкрий «Ліцензія» в меню сервера.",". Open License in the server menu."),ToolTipIcon.Warning);
        }
        RefreshPower();
    }
    async Task<Entitlement> CheckLicense(string code){
        if(licensing||quitting)return null;
        bool resume=!Licensed;
        licensing=true;RefreshPower();
        Entitlement result=null;
        try{
            using(var p=Child(code==null?"apex_license.py status":"apex_license.py activate")){
                // Do not expose an activation code in process arguments or the environment.
                if(code!=null){
                    byte[] bytes=Encoding.UTF8.GetBytes(code+"\n");
                    await p.StandardInput.BaseStream.WriteAsync(bytes,0,bytes.Length);
                }
                p.StandardInput.Close();
                Task<string> output=p.StandardOutput.ReadToEndAsync();
                if(!await Task.Run(()=>p.WaitForExit(30000))){p.Kill();throw new IOException();}
                if(p.ExitCode!=0)throw new IOException();
                result=new JavaScriptSerializer().Deserialize<Entitlement>(await output);
                if(result==null||String.IsNullOrEmpty(result.status))throw new IOException();
            }
            if(result.status=="storage_error")throw new IOException();
            storageErrors=0;
            if(!quitting)ApplyLicense(result);
        }catch{
            result=null;
            if(!quitting){
                licenseCheck=DateTime.UtcNow.AddSeconds(15);
                if(code==null){
                    // A local read error is not a rejected licence. Never extend the known expiry.
                    if(!Licensed||!license.expires_at.HasValue||Epoch.AddSeconds(license.expires_at.Value)<=DateTime.UtcNow||++storageErrors>=3){
                        ApplyLicense(new Entitlement{status="storage_error"});
                        licenseCheck=DateTime.UtcNow.AddSeconds(15);
                    }else{
                        var expiry=Epoch.AddSeconds(license.expires_at.Value);
                        if(expiry<licenseCheck)licenseCheck=expiry;
                        licenseText.Text=T("Повторне читання профілю ліцензії…","Reading the license profile again…");
                    }
                }
            }
        }finally{licensing=false;RefreshPower();}
        if(!quitting&&resume&&Licensed){
            if(Environment.GetCommandLineArgs().Contains("/demo"))await Start(null,true);
            else if(stopped)ShowStopped();else Scan("scan",true);
        }
        return result;
    }
    async void PollLicense(){await CheckLicense(null);}
    Task<Result> ReadSerial(bool background){
        if(!reportInstalled||demo||quitting||installing)return Task.FromResult<Result>(null);
        if(serialRequest==null||serialRequest.IsCompleted)serialRequest=FetchSerial(background);
        return serialRequest;
    }
    async Task<Result> FetchSerial(bool background){
        nextSerialCheck=DateTime.UtcNow.AddHours(3);
        try{
            var reply=await Helper(background?"beta-install background":"beta-install");
            if(reply!=null&&reply.assigned&&!quitting&&!installing){
                licenseCheck=DateTime.MinValue;
                if(!licensing)await CheckLicense(null);
            }
            return reply;
        }catch{return null;}
    }
    async void PollSerial(){
        if(!reportInstalled||demo||quitting||installing||licensing||license==null||
            (license.status!="trial"&&license.status!="expired")||DateTime.UtcNow<nextSerialCheck||
            DateTime.UtcNow>=SerialPollEnd)return;
        await ReadSerial(true);
    }
    void LicenseDialog(){
        if(licensing||installing||quitting)return;
        using(var f=new Form{Text=T("Apex Radio • Ліцензія","Apex Radio • License"),Icon=Icon,Font=Font,BackColor=BackColor,
            ClientSize=new Size(465,402),StartPosition=FormStartPosition.CenterScreen,
            AutoScaleMode=AutoScaleMode.Dpi,FormBorderStyle=FormBorderStyle.FixedDialog,
            MaximizeBox=false,MinimizeBox=false}){
            var summary=new Label{Bounds=new Rectangle(20,18,425,33),Text=LicenseSummary(),
                ForeColor=licenseText.ForeColor,Font=new Font("Segoe UI",12,FontStyle.Bold)};
            var note=new Label{Bounds=new Rectangle(20,55,425,68),ForeColor=Color.Silver,
                Text=T("Пробний період — 30 днів. Перевірка коду на ap-radio.yoleotard.com кожні 3 години. Три невдалі перевірки поспіль призупиняють роботу сервера.","Free trial for 30 days. Apex Radio checks your code at ap-radio.yoleotard.com every 3 hours. The server pauses after three failed checks in a row.")};
            var caption=new Label{Bounds=new Rectangle(20,125,425,24),ForeColor=Color.White,Text=T("Код ліцензії","License code")};
            var field=new TextBox{Bounds=new Rectangle(20,150,425,28),MaxLength=160,UseSystemPasswordChar=true};
            var feedback=new Label{Bounds=new Rectangle(20,184,425,44),ForeColor=Color.Orange,
                Text=!Licensed&&license!=null?LicenseMessage(license):""};
            var activate=new Button{Bounds=new Rectangle(20,233,262,38),Text=T("Активувати","Activate"),
                BackColor=lime,ForeColor=Color.Black,FlatStyle=FlatStyle.Flat,Enabled=false};
            var done=new Button{Bounds=new Rectangle(292,233,153,38),Text=T("Закрити","Close"),ForeColor=Color.White,
                BackColor=Color.FromArgb(41,49,58),FlatStyle=FlatStyle.Flat,DialogResult=DialogResult.Cancel};
            var serialLabel=new Label{Bounds=new Rectangle(20,289,425,24),ForeColor=Color.White,
                Text=T("Серійний номер сервера","Server serial number")};
            var serial=new TextBox{Bounds=new Rectangle(20,316,275,30),Font=new Font("Consolas",11),
                ReadOnly=true,AccessibleName=serialLabel.Text,BackColor=Color.FromArgb(41,49,58),ForeColor=Color.White,
                Text=T("Завантаження…","Loading…")};
            var copy=new Button{Bounds=new Rectangle(302,311,143,36),Text=T("Копіювати","Copy"),
                ForeColor=lime,BackColor=Color.FromArgb(41,49,58),FlatStyle=FlatStyle.Flat,Enabled=false};
            var survey=new LinkLabel{Enabled=false,Bounds=new Rectangle(20,358,425,28),LinkColor=lime,ActiveLinkColor=Color.White,
                Text=T("Залишити відгук про бета-версію ↗","Give feedback on the beta ↗")};
            f.Controls.AddRange(new Control[]{summary,note,caption,field,feedback,activate,done,serialLabel,serial,copy,survey});
            f.Shown+=async (s,e)=>{
                var result=await ReadSerial(false);
                if(f.IsDisposed||quitting)return;
                summary.Text=LicenseSummary();summary.ForeColor=licenseText.ForeColor;
                if(result==null||String.IsNullOrEmpty(result.serial)){
                    serial.Text=demo?T("Вийди з деморежиму","Exit demo mode"):
                        T("Немає зв’язку. Спробуй знову","Offline. Reopen to retry");
                    return;
                }
                serial.Text=result.serial;copy.Enabled=true;survey.Enabled=true;
                if(result.assigned&&Licensed)feedback.Text="";
            };
            copy.Click+=(s,e)=>{
                try{
                    Clipboard.SetText(serial.Text);
                    copy.Text=T("Скопійовано","Copied");
                }catch(System.Runtime.InteropServices.ExternalException){
                    serial.Focus();serial.SelectAll();
                    copy.Text=T("Натисни Ctrl+C","Press Ctrl+C");
                }
            };
            survey.LinkClicked+=(s,e)=>{
                try{
                    Process.Start(new ProcessStartInfo("https://ap-radio.yoleotard.com/beta?lang="+
                        (UiLanguage.English?"en":"uk")+"#serial="+Uri.EscapeDataString(serial.Text)){UseShellExecute=true});
                }catch{Warn(T("Не вдалося відкрити сайт.","Could not open the website."));}
            };
            f.AcceptButton=activate;f.CancelButton=done;
            field.TextChanged+=(s,e)=>activate.Enabled=field.Text.Trim().Length>0;
            activate.Click+=async (s,e)=>{
                if(licensing){feedback.Text=T("Дочекайся завершення перевірки та спробуй ще раз.","Wait for the check to finish and try again.");return;}
                string code=field.Text.Trim();
                field.Clear();field.Enabled=false;
                feedback.Text=T("Перевірка коду…","Checking code…");
                var result=await CheckLicense(code);
                if(f.IsDisposed||quitting)return;
                summary.Text=LicenseSummary();summary.ForeColor=licenseText.ForeColor;
                feedback.ForeColor=result!=null&&result.success?lime:Color.Orange;
                feedback.Text=result==null?T("Не вдалося перевірити код. Спробуй ще раз.","Could not verify your code. Try again."):LicenseMessage(result);
                field.Enabled=true;
            };
            f.ShowDialog(this);
        }
    }
    void RefreshPower(){
        if(quitting)return;
        bool idle=stopped&&host==null;
        power.Text=menuPower.Text=idle?T("Запустити сервер","Start server"):demo&&host!=null?T("Зупинити демо","Stop demo"):T("Зупинити сервер","Stop server");
        power.BackColor=idle?lime:Color.FromArgb(41,49,58);
        power.ForeColor=idle?Color.Black:Color.White;
        language.Enabled=!installing;
        licenseButton.Enabled=menuLicense.Enabled=!licensing&&!installing;
        power.Enabled=menuPower.Enabled=demoButton.Enabled=Licensed&&!changing&&!installing&&preparing==null;
        ip.Enabled=connectButton.Enabled=scanButton.Enabled=Licensed&&!stopped&&!changing&&!installing;
        bool online=Licensed&&host!=null&&url!=""&&!host.HasExited;
        menuAI.Enabled=menuSound.Enabled=menuPanel.Enabled=panel.Enabled=online&&!changing&&!installing;
        codeButton.Enabled=panel.Enabled&&pairOwner==null&&unpairId=="";
        unpairButton.Enabled=codeButton.Enabled&&paired>0&&!Racing();
        unpairButton.Text=unpairId==""?T("Відв’язати всі пульти","Unpair all remotes"):T("Відв’язування…","Unpairing…");
        address.Enabled=copyAddress.Enabled=online&&!installing;
        addressTitle.Text=online&&demo?T("Демо лише на цьому ПК","Demo on this PC only"):
            online&&paired>0?T("Прив’язано пультів: ","Paired remotes: ")+paired:T("Пульт на ПК і телефоні","PC and phone remote");
        address.Text=online?url:(stopped||license!=null&&!Licensed)?T("Пульт вимкнено","Remote offline"):T("Адреса з’явиться після запуску","The address will appear at startup");
        copyAddress.Text=online&&DateTime.UtcNow<copiedUntil?T("Посилання скопійовано","Link copied"):T("Копіювати посилання","Copy link");
    }
    void ShowStopped(){
        Bind(status,()=>T("Сервер зупинено","Server stopped"));
        Bind(details,()=>T("Пошук PS5 і голос вимкнено. Натисни «Запустити сервер».","PS5 discovery and voice are off. Select Start server to resume."));
        RefreshPower();
    }
    void ToggleServer(){
        if(!Licensed||!CanChange()||preparing!=null)return;
        bool start=stopped&&host==null;
        try{
            if(start)File.Delete(StopFlag);
            else{
                Directory.CreateDirectory(store);
                File.WriteAllText(StopFlag,"1");
            }
        }catch(IOException){Warn(T("Не вдалося зберегти режим сервера.","Could not save the server state."));return;}
         catch(UnauthorizedAccessException){Warn(T("Немає доступу до папки налаштувань.","Cannot access the settings folder."));return;}
        if(start){
            stopped=false;retry=DateTime.MinValue;
            Scan("scan",true);
        }else{
            stopped=true;Stop();demo=false;active=null;
            data=Path.Combine(store,"data");
            ShowStopped();
        }
    }
    void Reveal(){
        if(quitting||IsDisposed)return;
        // A hidden WinForms window can report Normal while its HWND is still iconic.
        restoring=true;
        try{
            if(!Visible)Show();
            if(WindowState==FormWindowState.Minimized||IsIconic(Handle)){
                ShowWindow(Handle,9); // SW_RESTORE
                WindowState=FormWindowState.Normal;
            }
        }finally{restoring=false;}
        var area=Screen.FromControl(this).WorkingArea;
        var title=Rectangle.Intersect(area,new Rectangle(Left,Top,Width,SystemInformation.CaptionHeight));
        if(title.Width<80||title.Height<10)
            Location=new Point(area.Left+Math.Max(0,(area.Width-Width)/2),area.Top+Math.Max(0,(area.Height-Height)/2));
        var popup=GetLastActivePopup(Handle);
        if(popup!=Handle && IsWindowVisible(popup)){
            var dialog=Control.FromHandle(popup) as Form;
            if(dialog!=null && dialog.WindowState==FormWindowState.Minimized)dialog.WindowState=FormWindowState.Normal;
            SetForegroundWindow(popup);return;
        }
        BringToFront();Activate();SetForegroundWindow(Handle);
    }
    void Warn(string msg){MessageBox.Show(this,msg,"Apex Radio",MessageBoxButtons.OK,MessageBoxIcon.Information);}
    bool Confirm(string message,string action){
        using(var f=new Form{Text=T("Apex Radio • Підтвердження","Apex Radio • Confirm"),Icon=Icon,Font=Font,BackColor=BackColor,
            ClientSize=new Size(456,180),StartPosition=FormStartPosition.CenterParent,AutoScaleMode=AutoScaleMode.Dpi,
            FormBorderStyle=FormBorderStyle.FixedDialog,MaximizeBox=false,MinimizeBox=false}){
            var note=new Label{Bounds=new Rectangle(20,16,416,96),ForeColor=Color.White,Text=message};
            var cancel=new Button{Bounds=new Rectangle(20,123,152,38),Text=T("Скасувати","Cancel"),ForeColor=Color.White,
                BackColor=Color.FromArgb(41,49,58),FlatStyle=FlatStyle.Flat,DialogResult=DialogResult.Cancel};
            var confirm=new Button{Bounds=new Rectangle(184,123,252,38),Text=action,ForeColor=Color.Black,
                BackColor=lime,FlatStyle=FlatStyle.Flat,DialogResult=DialogResult.Yes};
            f.Controls.AddRange(new Control[]{note,cancel,confirm});
            f.AcceptButton=cancel;f.CancelButton=cancel;f.ActiveControl=cancel;
            return f.ShowDialog(this)==DialogResult.Yes;
        }
    }
    bool Racing(){return !demo&&(state=="running"||state=="pause"||state=="stale");}
    bool CanChange(){if(changing||installing||quitting||unpairId!="")return false;
        if(Racing()){Warn(T("Спершу заверши заїзд. Сервер продовжує працювати.","Finish the race first. The server is still running."));return false;}return true;}
    void Quit(bool system){if(!system&&Racing()&&!Confirm(T("Зупинити підказки й вийти?","Stop voice cues and exit?"),T("Вийти","Exit")))return;
        if(system&&Racing())return;quitting=true;Close();}
    Process Child(string args){
        string path=args.StartsWith("apex_license.py ")?args:"windows/"+args;
        var info=new ProcessStartInfo(Path.Combine(root,@"py\python.exe"),"-B -X utf8 -u "+path){
            WorkingDirectory=root,UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,
            RedirectStandardOutput=true,RedirectStandardError=true,StandardErrorEncoding=Encoding.UTF8,StandardOutputEncoding=Encoding.UTF8};
        var env=info.EnvironmentVariables;
        env["APEX_LICENSE_HOME"]=store;
        env["APEX_UI_LANGUAGE"]=UiLanguage.English?"en":"uk";
        env["MODEL"]=Path.Combine(store,"model");env["DATA"]=data;
        if(args.StartsWith("desktop.py scan")||args.StartsWith("desktop.py select")||args.StartsWith("desktop.py manual"))
            env["DATA"]=Path.Combine(store,"data");
        env["SOURCE"]=demo?"demo":"live";env["HTTP_PORT"]=demo?"18787":"8787";
        env["APEX_DESKTOP_AI"]="1";
        env["HTTP_BIND"]=demo||active==null?"127.0.0.1":active.bind;
        env["LAN"]=demo||active==null?"127.0.0.0/8":active.lan;
        env["GT7_PS5_IP"]=active==null?"":active.ip;env["OMP_NUM_THREADS"]="2";
        var p=Process.Start(info);p.ErrorDataReceived+=(s,e)=>{};p.BeginErrorReadLine();return p;
    }
    async Task<Result> Helper(string cmd){
        using(var p=Child("desktop.py "+cmd)){
            string text=await p.StandardOutput.ReadToEndAsync();await Task.Run(()=>p.WaitForExit());
            if(p.ExitCode!=0)throw new IOException();
            return new JavaScriptSerializer().Deserialize<Result>(text);
        }
    }
    async Task<int> Run(string args){
        using(var p=Child(args)){
            preparing=p;
            try{
                string line;
                while((line=await p.StandardOutput.ReadLineAsync())!=null)
                    if(args=="voices.py"){
                        var progress=line;
                        Bind(details,()=>T("Підготовка голосів    ","Preparing voices    ")+progress);
                    }
                await Task.Run(()=>p.WaitForExit());return p.ExitCode;
            }finally{preparing=null;}
        }
    }
    async void ReportInstallation(){
        if(!reportInstalled||reporting||license==null||demo||quitting||installing)return;
        bool running=Licensed&&host!=null&&url!=""&&!host.HasExited;
        var snapshot=license.status+" "+(license.expires_at.HasValue?
            license.expires_at.Value.ToString(System.Globalization.CultureInfo.InvariantCulture):"-")+
            (running?" 1":" 0");
        if(snapshot==lastReport&&DateTime.UtcNow<nextReport)return;
        reporting=true;lastReport=snapshot;nextReport=DateTime.UtcNow.AddMinutes(1);
        try{
            var reply=await Helper("report "+snapshot);
            if(reply.assigned&&!quitting&&!installing)licenseCheck=DateTime.MinValue;
        }
        catch{/* Statistics never gate startup, licensing, or live audio. */}
        finally{reporting=false;}
    }
    void Pulse(){
        if(close.WaitOne(0)){Quit(true);return;}
        seconds++;
        if(DateTime.UtcNow>=nextUpdateCheck)Check(false);
        if(!licensing&&DateTime.UtcNow>=licenseCheck)PollLicense();
        ReportInstallation();
        PollSerial();
        if(unpairId!=""&&DateTime.UtcNow>=unpairDeadline){
            CancelUnpair();
            Warn(T("Сервер не підтвердив відв’язування. Перевір кількість пультів і повтори спробу.","The server did not confirm unpairing. Check the number of remotes and try again."));
        }
        RefreshPower();
        if(!Licensed||changing||quitting||installing||(stopped&&host==null))return;
        if(host!=null&&host.HasExited){
            Stop();Bind(status,()=>T("Сервер зупинено","Server stopped"));Bind(details,()=>T("Перевір порти та з’єднання. Наступна спроба через 30 с.","Check the ports and connection. Retrying in 30 seconds."));
            retry=DateTime.Now.AddSeconds(30);
        }
        if(relay!=null&&relay.HasExited){relay.Dispose();relay=null;Bind(details,()=>T("Discord відключено. Перевір налаштування.","Discord disconnected. Check your settings."));}
        if(!demo&&unpairId==""&&!ip.DroppedDown&&seconds%15==0&&DateTime.Now>=retry&&(host==null||state=="offline"||state=="waiting"))Scan("scan",false);
    }
    void Connect(){
        var target=ip.SelectedItem as Device;
        if(target!=null&&target.id!=""){Scan("select "+target.id,true);return;}
        System.Net.IPAddress v;
        if(!System.Net.IPAddress.TryParse(ip.Text.Trim(),out v)||v.AddressFamily!=System.Net.Sockets.AddressFamily.InterNetwork||v.ToString()!=ip.Text.Trim()){
            Warn(T("Вибери консоль або введи її IPv4-адресу в полі ліворуч.","Select a console or enter its IPv4 address on the left."));return;}
        Scan("manual "+v,true);
    }
    async void Scan(string cmd,bool explicitAction){
        if(!Licensed||stopped||changing||quitting||installing||Racing())return;
        changing=true;RefreshPower();
        try{
            if(host==null)Bind(status,()=>T("Пошук PlayStation 5…","Searching for PlayStation 5…"));
            var r=await Helper(cmd);if(quitting||!Licensed)return;
            if(explicitAction||ip.Items.Count!=r.found.Length){
                var old=ip.Text;ip.Items.Clear();ip.Items.AddRange(r.found);
                if(!explicitAction)ip.Text=old;
            }
            var d=r.selected;
            if(d==null){
                if(host==null){
                    Bind(status,()=>r.found.Length==0?T("Очікування ввімкнення PS5","Waiting for PS5 to turn on"):T("Вибери свою PS5","Select your PS5"));
                    Bind(details,()=>T("Пошук кожні 15 с. Можна ввести IPv4 вручну або відкрити демо.","Searching every 15 seconds. Enter an IPv4 address or open the demo."));
                }
                return;
            }
            if(host!=null&&!demo&&active.ip==d.ip&&active.bind==d.bind)return;
            changing=false;await Start(d,false);
        }catch{if(host==null)Bind(status,()=>T("Перевір адресу PS5 і локальну мережу","Check the PS5 address and local network"));}
        finally{changing=false;RefreshPower();}
    }
    void Stop(){
        CancelUnpair();
        if(preparing!=null&&!preparing.HasExited)preparing.Kill();
        if(relay!=null){if(!relay.HasExited)relay.Kill();relay.Dispose();relay=null;}
        if(host!=null){
            try{host.StandardInput.Close();if(!host.WaitForExit(8000))host.Kill();}catch{}
            host.Dispose();host=null;
        }
        url="";state="";paired=0;pairOwner=null;copiedUntil=DateTime.MinValue;Bind(pin,()=>"—");
        var old=qr.Image;qr.Image=null;if(old!=null)old.Dispose();
        RefreshPower();
    }
    class StartupError : Exception {
        public readonly Func<string> Describe;
        public StartupError(Func<string> describe){Describe=describe;}
    }
    // Verify all expected names rather than counting files in an older voice pack.
    bool ModelsPresent(){
        string folder=Path.Combine(store,"model");
        foreach(var row in File.ReadLines(Path.Combine(root,"deploy","checksums"))){
            if(String.IsNullOrWhiteSpace(row))continue;
            var file=new FileInfo(Path.Combine(folder,Path.GetFileName(row.Trim())));
            if(!file.Exists||file.Length==0)return false;
        }
        return true;
    }
    async Task Start(Device d,bool simulate){
        if(!Licensed||!CanChange()||(!simulate&&stopped))return;
        changing=true;RefreshPower();
        try{
            Stop();active=d;demo=simulate;
            data=Path.Combine(store,demo?"demo":"data");Directory.CreateDirectory(data);
            if(!demo){ip.SelectedIndex=-1;ip.Text=d.ip;}
            Bind(status,()=>T("Підготовка голосів…","Preparing voices…"));
            Bind(details,()=>T("Голоси Piper із Hugging Face · близько 330 МіБ","Piper voices from Hugging Face · about 330 MiB"));
            string stamp=Path.Combine(data,"voices-version");
            if(!File.Exists(Path.Combine(data,"sugo107376","cue-brake.wav"))||!File.Exists(stamp)||File.ReadAllText(stamp)!=current||!ModelsPresent()){
                if(await Run("voices.py")!=0)throw new StartupError(()=>T("Не вдалося підготувати голоси. Перевір інтернет і місце на диску.","Could not prepare voices. Check your internet connection and free disk space."));
                File.WriteAllText(stamp,current);
            }
            if(quitting||!Licensed)return;
            bool bot=!demo&&File.Exists(Path.Combine(data,"discord-win.dpapi"));
            if(bot&&await Run("relay.py --prepare")!=0){bot=false;Warn(T("Discord недоступний. Запускаю звичайний режим.","Discord is unavailable. Starting without Discord."));}
            if(quitting||!Licensed)return;
            Bind(status,()=>T("Запуск сервера…","Starting server…"));
            var proc=host=Child("host.py");
            string line=await proc.StandardOutput.ReadLineAsync();
            if(line==null)throw new StartupError(()=>T("Сервер не запустився. Перевір порти й доступ до папки даних.","Server failed to start. Check the ports and access to the data folder."));
            if(quitting||!Licensed||host!=proc)return;
            url=demo?"http://127.0.0.1:18787/":"http://"+d.bind+":8787/";
            ShowStatus(line);
            if(bot)relay=Child("relay.py");
            if(paired==0)Pair(false);
            Monitor(proc);
        }catch(Exception e){
            if(!quitting){Stop();retry=DateTime.Now.AddSeconds(60);Bind(status,()=>T("Помилка запуску","Startup failed"));
                if(e is StartupError)Bind(details,((StartupError)e).Describe);
                else Bind(details,()=>T("Перевір папку даних, вільне місце та порти. Повтор через хвилину.","Check the data folder, free disk space and ports. Retrying in a minute."));}
        }finally{changing=false;if(!Licensed&&!quitting)ShowLicenseBlock();RefreshPower();}
    }
    void ShowStatus(string line){
        var s=new JavaScriptSerializer().Deserialize<Result>(line);state=s.state;
        paired=s.paired;
        if(unpairId!=""&&s.unpaired==unpairId){
            unpairId="";
            Pair(true);
        }else if(pairOwner==null&&!s.has_pin&&!CurrentPin(pin.Text)){
            HidePin();
        }
        RefreshPower();
        Bind(status,()=>demo?T("Демо • тестова телеметрія","Demo • simulated telemetry"):state=="running"?T("GT7 • заїзд","GT7 • racing"):state=="pause"?T("GT7 • пауза","GT7 • paused"):
            state=="waiting"?T("PS5 • очікування GT7","PS5 • waiting for GT7"):state=="offline"?T("GT7 • немає сигналу","GT7 • no signal"):
            state=="menu"?T("GT7 • меню","GT7 • menu"):state=="stale"?T("GT7 • затримка даних","GT7 • delayed telemetry"):T("GT7 • очікування даних","GT7 • waiting for telemetry"));
        Bind(details,()=>T("Сервер працює   /   Голоси ","Server running   /   Voices ")+s.voices+T("   /   Клієнти ","   /   Clients ")+s.clients+(relay!=null?T("   /   Discord: перевір у пульті","   /   Discord: check remote"):""));
    }
    async void Monitor(Process proc){
        try{while(host==proc&&!quitting){
            string line=await proc.StandardOutput.ReadLineAsync();if(line==null||host!=proc)return;ShowStatus(line);
        }}catch(ObjectDisposedException){}catch(IOException){}
    }
    // An older status sample may still be queued when the helper finishes.
    bool CurrentPin(string value){
        if(value==null||value.Length!=6)return false;
        string path=Path.Combine(data,"pin");
        try{
            return File.Exists(path)&&DateTime.UtcNow-File.GetLastWriteTimeUtc(path)<TimeSpan.FromMinutes(15)&&
                   File.ReadAllText(path).Trim()==value;
        }catch(IOException){return false;}
        catch(UnauthorizedAccessException){return false;}
    }
    void HidePin(){
        Bind(pin,()=>paired>0?T("Прив’язано","Connected"):pin.Text=="—"?"—":T("Код не діє","Code expired"));
        var old=qr.Image;qr.Image=null;if(old!=null)old.Dispose();
    }
    async void Pair(bool renew){
        if(url==""||pairOwner!=null||host==null)return;
        var owner=pairOwner=host;
        Bind(pin,()=>"…");RefreshPower();
        try{
            string start=url;
            var r=await Helper("pair "+url+(renew?" new":""));
            if(url!=start||host==null||host!=owner)return;
            if(!CurrentPin(r.code)){HidePin();return;}
            var code=r.code;Bind(pin,()=>code);
            using(var stream=new MemoryStream(Convert.FromBase64String(r.qr)))
            using(var img=Image.FromStream(stream)){var old=qr.Image;qr.Image=demo?null:new Bitmap(img);if(old!=null)old.Dispose();}
        }catch{if(host==owner)Bind(pin,()=>T("Спробуй ще","Try again"));}finally{if(pairOwner==owner)pairOwner=null;RefreshPower();}
    }
    string UnpairPath{get{return Path.Combine(data,"unpair-request");}}
    void CancelUnpair(){
        if(unpairId=="")return;
        try{
            if(File.Exists(UnpairPath)&&File.ReadAllText(UnpairPath)==unpairId)File.Delete(UnpairPath);
        }catch(IOException){}catch(UnauthorizedAccessException){}
        unpairId="";
    }
    void Unpair(){
        if(!unpairButton.Enabled||!CanChange())return;
        var owner=host;
        if(!Confirm(T("Відв’язати всі пульти на телефонах і в браузерах? Для повторного входу знадобиться новий код. Історія заїздів збережеться, Discord залишиться підключеним.","Unpair all phones and browsers? You will need a new code to reconnect. Your race history will be preserved and Discord will stay connected."),
            T("Відв’язати всі пульти","Unpair all remotes")))return;
        if(host!=owner||!unpairButton.Enabled||!CanChange())return;
        RequestUnpair();
    }
    void RequestUnpair(){
        string id=Guid.NewGuid().ToString("N");
        string tmp=UnpairPath+"."+id;
        try{
            File.WriteAllText(tmp,id);
            File.Move(tmp,UnpairPath);
            unpairId=id;unpairDeadline=DateTime.UtcNow.AddSeconds(10);
            RefreshPower();
        }catch(IOException){Warn(T("Не вдалося передати запит серверу.","Could not send the request to the server."));}
        catch(UnauthorizedAccessException){Warn(T("Немає доступу до папки даних.","Cannot access the data folder."));}
        finally{try{File.Delete(tmp);}catch(IOException){}catch(UnauthorizedAccessException){}}
    }
    void CopyAddress(){
        if(!copyAddress.Enabled||url==""||host==null||host.HasExited)return;
        try{
            Clipboard.SetText(url);
            copiedUntil=DateTime.UtcNow.AddSeconds(3);
            RefreshPower();
        }catch(System.Runtime.InteropServices.ExternalException){Warn(T("Буфер обміну зайнято. Спробуй ще раз.","Clipboard busy. Try again."));}
    }
    void Open(bool localAI=false){
        if(!address.Enabled||url==""||host==null||host.HasExited){Reveal();return;}
        var target=localAI?"http://127.0.0.1:"+new Uri(url).Port+"/":url;
        try{Process.Start(new ProcessStartInfo(target+"?race=1"){UseShellExecute=true});}
        catch(System.ComponentModel.Win32Exception){Warn(T("Не вдалося відкрити браузер. Скопіюй посилання та відкрий його вручну.","Could not open the browser. Copy and open the link manually."));}
    }
    async void Discord(bool disable){
        if(!CanChange())return;
        if(demo){Warn(T("Спершу підключи PS5.","Connect your PS5 first."));return;}
        if(disable&&!Confirm(T("Видалити підключення Discord на цьому ПК?","Remove the Discord connection from this PC?"),T("Відключити Discord","Disconnect Discord")))return;
        changing=true;RefreshPower();
        try{
            bool running=host!=null;
            if(disable)Stop();
            Directory.CreateDirectory(data);
            int code=await Run("relay.py "+(disable?"--disable":"--setup"));
            if(code==2)return;if(code!=0)throw new IOException();
            changing=false;if(running)await Start(active,false);else Warn(T("Налаштування збережено.","Settings saved."));
        }catch{Warn(T("Не вдалося зберегти налаштування Discord.","Could not save Discord settings."));}
        finally{changing=false;RefreshPower();}
    }
    async void Sound(){
        if(host==null||Racing()||changing||installing||preparing!=null)return;
        try{if(await Run("listen.py")!=0)Warn(T("Не вдалося відтворити голос.","Could not play voice audio."));}catch{Warn(T("Перевір звуковий пристрій.","Check your audio device."));}
    }
    void UpdateState(string progress=null){
        if(quitting)return;
        RefreshPower();
        upgrade.Enabled=menuUpdate.Enabled=progress==null;
        string title=pending==""?T("Оновити","Update"):T("Оновити до v","Update to v")+pending;
        string caption=progress==null?title:pending==""?progress:title+" • "+progress;
        bool available=pending!="";
        updateBadge.Text=available?"v"+pending:"";
        int gap=upgrade.Height/6;
        int width=TextRenderer.MeasureText(updateBadge.Text,updateBadge.Font).Width+2*gap;
        updateBadge.SetBounds(upgrade.Right-width-gap,upgrade.Top+gap,width,upgrade.Height-2*gap);
        updateBadge.Visible=available;
        upgrade.Padding=new Padding(0,0,available?width+gap:0,0);
        upgrade.Text=progress??T("Оновити","Update");
        upgrade.AccessibleName=caption;
        menuUpdate.Text=caption;
        menuUpdate.ForeColor=available?updateBadge.BackColor:SystemColors.MenuText;
        tray.Icon=pending==""?normal:update;
        tray.Text=progress!=null?"Apex Radio • "+progress:
            pending==""?"Apex Radio "+current:T("Apex Radio • доступне оновлення ","Apex Radio • update available ")+pending;
    }
    void UpdateClick(){
        if(checking||installing||quitting)return;
        if(changing||preparing!=null){Warn(T("Дочекайся завершення поточної операції та знову натисни «Оновити».","Wait for the current operation to finish, then select Update again."));return;}
        if(CanChange())Check(true);
    }
    async void Check(bool manual){
        if(checking||installing||quitting)return;
        checking=true;
        nextUpdateCheck=DateTime.UtcNow.AddHours(3);
        // Automatic checks only announce a release. A click owns the entire
        // transaction, including a lookup when no release was cached.
        installing=manual;
        bool downloaded=false;
        try{
            if(!manual||pending==""){
                if(manual)UpdateState(T("Перевірка на GitHub…","Checking GitHub…"));
                var release=await Helper("check");
                if(quitting)return;
                bool notify=pending!=release.version;
                pending=release.version??"";
                if(!manual){
                    if(notify&&pending!="")tray.ShowBalloonTip(9000,"Apex Radio "+pending,
                        T("Натисни «Оновити» в меню значка. Після встановлення сервер перезапуститься.","Select Update in the tray menu. The server will restart after installation."),ToolTipIcon.Info);
                    return;
                }
            }
            if(pending==""){Warn(T("Установлено актуальну версію ","You already have the latest version, ")+current+".");return;}
            if(Racing()){Warn(T("Заїзд розпочався. Повтори оновлення після фінішу.","A race has started. Update after the finish."));return;}
            UpdateState(T("Завантаження…","Downloading…"));
            var r=await Helper("download "+pending);
            if(quitting)return;
            downloaded=true;
            if(Racing()){Warn(T("Заїзд розпочався. Повтори оновлення після фінішу.","A race has started. Update after the finish."));return;}
            string file=Path.GetFullPath(r.file),folder=Path.Combine(store,"updates");
            if(!String.Equals(Path.GetDirectoryName(file),folder,StringComparison.OrdinalIgnoreCase)||
               !String.Equals(Path.GetExtension(file),".exe",StringComparison.OrdinalIgnoreCase)||!File.Exists(file))
                throw new IOException();
            UpdateState(T("Встановлення…","Installing…"));
            // The installer requests a graceful exit via Pulse after staging.
            // Keep processing telemetry and Exit while preventing another click.
            using(var installer=Process.Start(new ProcessStartInfo(file,"/update"){
                WorkingDirectory=folder,UseShellExecute=false})){
                await Task.Run(()=>installer.WaitForExit());
            }
        }catch{
            if(!manual||quitting)return;
            if(downloaded)Warn(T("Не вдалося запустити оновлення. Спробуй ще раз.","Could not start the update. Try again."));
            else if(pending=="")Warn(T("Не вдалося перевірити версію на GitHub. Спробуй пізніше.","Could not check GitHub for updates. Try again later."));
            else{
                nextUpdateCheck=DateTime.UtcNow.AddMinutes(5);
                Warn(T("Не вдалося завантажити або перевірити оновлення. Спробуй пізніше.","Could not download or verify the update. Try again later."));
            }
        }finally{checking=false;installing=false;UpdateState();}
    }
}
