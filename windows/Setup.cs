// csc /target:winexe /codepage:65001 /r:System.IO.Compression.dll /r:System.Windows.Forms.dll
// Build without resources for Uninstall.exe, then embed the app ZIP as payload.zip.
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class Setup
{
    const string Run = @"Software\Microsoft\Windows\CurrentVersion\Run";
    const string Apps = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\ApexRadio";
    const string Marker = ".apex-install";
    const string Product = "Apex Radio";
    const string Program = "ApexRadio.exe";
    const string Remover = "Uninstall.exe";
    const string Signature = "ApexRadio.Desktop.2";
    static readonly string UserRoot = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    static string target = Path.Combine(UserRoot, "Programs", "ApexRadio");
    static bool quiet, uninstall, noLaunch, isolated, autoStart, update;
    static int result = 1;

    static bool Same(string a, string b)
    {
        return String.Equals(a, b, StringComparison.OrdinalIgnoreCase);
    }

    static void Require(bool valid, string reason)
    {
        if (!valid) throw new InvalidOperationException(reason);
    }

    static void Parse(string[] args)
    {
        foreach (string arg in args)
        {
            if (Same(arg, "/silent")) quiet = true;
            else if (Same(arg, "/nolaunch")) noLaunch = true;
            else if (Same(arg, "/uninstall")) uninstall = true;
            else if (Same(arg, "/autostart")) autoStart = true;
            else if (Same(arg, "/update")) update = true;
            else if (arg.StartsWith("/test=", StringComparison.OrdinalIgnoreCase))
            {
                string path = arg.Substring(6);
                Require(path.Length > 3 && path.Substring(1, 2) == @":\", "Укажіть повний шлях для тесту.");
                target = Path.GetFullPath(path).TrimEnd('\\');
                Require(target.IndexOf(@"\runtime\", StringComparison.OrdinalIgnoreCase) > 0 &&
                        !(target + "\\").StartsWith(Path.Combine(UserRoot, "ApexRadio") + "\\",
                            StringComparison.OrdinalIgnoreCase) &&
                        !(target + "\\").StartsWith(Path.Combine(UserRoot, "Programs", "ApexRadio") + "\\",
                            StringComparison.OrdinalIgnoreCase), "Тест дозволено лише в каталозі runtime.");
                isolated = true;
                noLaunch = true;
            }
            else throw new ArgumentException("Невідомий параметр встановлення.");
        }
        if (Same(Application.ExecutablePath, Path.Combine(target, Remover))) uninstall = true;
        Require(!(uninstall && update), "Виберіть оновлення або видалення.");
        Require(UserRoot.Length > 0 && Path.IsPathRooted(target), "Немає доступу до профілю Windows.");
        if (!isolated) autoStart = autoStart || HasStartup();
    }

    static void NoLink(string path)
    {
        Require((File.GetAttributes(path) & FileAttributes.ReparsePoint) == 0,
                "Знайдено посилання або точку підключення. Файли не видалено.");
    }

    static void ValidateTree(string dir)
    {
        NoLink(dir);
        foreach (string path in Directory.EnumerateFileSystemEntries(dir))
        {
            NoLink(path);
            if (Directory.Exists(path)) ValidateTree(path);
        }
    }

    static void ValidateOwner()
    {
        for (var dir = new DirectoryInfo(target); dir != null; dir = dir.Parent)
        {
            if (dir.Exists) NoLink(dir.FullName);
            if (!isolated && Same(dir.FullName, UserRoot)) break;
        }
        if (!Directory.Exists(target))
        {
            Require(!update && !uninstall, "Встановленої версії Apex Radio не знайдено.");
            return;
        }
        string marker = Path.Combine(target, Marker);
        Require(File.Exists(marker) && File.Exists(Path.Combine(target, Program)) &&
                File.Exists(Path.Combine(target, Remover)), "Цю папку використовує інша програма.");
        NoLink(marker);
        Require(File.ReadAllText(marker) == Signature, "Не вдалося підтвердити власника папки.");
        ValidateTree(target);
    }

    static void RemoveTree(string dir)
    {
        // Only unique, installer-owned siblings of the fixed application directory.
        string prefix = target + ".tmp-";
        Guid id;
        Require(Path.GetFullPath(dir).StartsWith(prefix, StringComparison.OrdinalIgnoreCase) &&
                Guid.TryParseExact(dir.Substring(prefix.Length), "N", out id), "Невідома папка.");
        ValidateTree(dir);
        Directory.Delete(dir, true);
    }

    static void Unpack(string dir)
    {
        Directory.CreateDirectory(dir);
        using (var payload = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
        {
            Require(payload != null, "Архів інсталятора відсутній.");
            using (var zip = new ZipArchive(payload, ZipArchiveMode.Read))
            {
                foreach (var item in zip.Entries)
                {
                    string name = item.FullName.Replace('/', '\\');
                    bool folder = name.EndsWith("\\");
                    name = name.TrimEnd('\\');
                    foreach (string part in name.Split('\\'))
                        Require(part.Length > 0 && !part.EndsWith(".") && !part.EndsWith(" ") &&
                                part.IndexOfAny(Path.GetInvalidFileNameChars()) < 0,
                                "Неприпустиме ім’я в архіві.");
                    string path = Path.GetFullPath(Path.Combine(dir, name));
                    Require(path.StartsWith(dir + "\\", StringComparison.OrdinalIgnoreCase),
                            "Шлях за межами папки інсталяції.");
                    Directory.CreateDirectory(folder ? path : Path.GetDirectoryName(path));
                    if (folder) continue;
                    using (var stream = item.Open())
                    using (var file = new FileStream(path, FileMode.CreateNew, FileAccess.Write))
                    {
                        stream.CopyTo(file);
                        Require(file.Length == item.Length, "Архів інсталятора пошкоджено.");
                    }
                }
            }
        }
#if COMPACT
        // Trust only the file list embedded in this release. Verify the staged
        // copies before running the probe or requesting the old server to exit.
        using (var sha = SHA256.Create())
        foreach (var row in File.ReadLines(Path.Combine(dir, @"windows\runtime.sha256")))
        {
            string rel = row.Substring(65).Replace('/', '\\');
            string src = Path.GetFullPath(Path.Combine(target, rel));
            string dst = Path.GetFullPath(Path.Combine(dir, rel));
            Require(src.StartsWith(target + "\\", StringComparison.OrdinalIgnoreCase) &&
                    dst.StartsWith(dir + "\\", StringComparison.OrdinalIgnoreCase),
                    "Неприпустимий шлях до компонента.");
            Directory.CreateDirectory(Path.GetDirectoryName(dst));
            File.Copy(src, dst);
            using (var file = File.OpenRead(dst))
                Require(Same(BitConverter.ToString(sha.ComputeHash(file)).Replace("-", ""), row.Substring(0,64)),
                        "Компонент програми змінено. Повторіть оновлення з меню в треї.");
        }
#endif
        foreach (var name in new[] { Program, Remover, "apex_license.py" })
        {
            var file = new FileInfo(Path.Combine(dir, name));
            Require(file.Exists && file.Length > 0, "В архіві немає " + name);
        }
        // Validate dependencies before stopping the previous installation.
        var probe = new ProcessStartInfo(Path.Combine(dir, @"py\python.exe"),
            "-B -X utf8 -c \"import server,piper_tts,onnxruntime,qrcode,cryptography,apex_license\"") {
            WorkingDirectory = dir, CreateNoWindow = true, UseShellExecute = false
        };
        using (var child = Process.Start(probe)) {
            if (!child.WaitForExit(60000)) {
                child.Kill();
                throw new IOException("Перевірка синтезатора мовлення тривала понад хвилину.");
            }
            if (child.ExitCode != 0) {
                if (!quiet && !File.Exists(Path.Combine(Environment.SystemDirectory, "msvcp140.dll")) &&
                    MessageBox.Show("Для голосів потрібен Microsoft Visual C++ x64. Відкрити сторінку Microsoft? Після встановлення повторіть запуск.",
                        Product, MessageBoxButtons.YesNo) == DialogResult.Yes)
                    Process.Start(new ProcessStartInfo("https://learn.microsoft.com/cpp/windows/latest-supported-vc-redist") { UseShellExecute = true });
                throw new IOException("Не вдалося завантажити модулі сервера. Перевірте Microsoft Visual C++ x64 і повторіть встановлення.");
            }
        }
        File.WriteAllText(Path.Combine(dir, Marker), Signature);
    }

    static void Stop()
    {
        if (isolated) return;
        var timer = Stopwatch.StartNew();
        bool requested = false;
        while (timer.ElapsedMilliseconds < 30000)
        {
            Mutex mutex;
            if (!Mutex.TryOpenExisting(@"Local\ApexRadio.Desktop", out mutex)) return;
            mutex.Dispose();
            EventWaitHandle close;
            if (!requested && EventWaitHandle.TryOpenExisting(@"Local\ApexRadio.Exit", out close))
            {
                using (close) requested = close.Set();
            }
            Thread.Sleep(180);
        }
        throw new IOException("Закрийте Apex Radio через значок у треї та повторіть спробу.");
    }

    static bool HasStartup()
    {
        using (var key = Registry.CurrentUser.OpenSubKey(Run))
            return key != null && key.GetValue("ApexRadio") != null;
    }

    static void Shortcut(string path, bool remove)
    {
        if (remove && !File.Exists(path)) return;
        const BindingFlags call = BindingFlags.InvokeMethod;
        const BindingFlags set = BindingFlags.SetProperty;
        var shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
        var link = shell.GetType().InvokeMember("CreateShortcut", call, null, shell, new object[] { path });
        string exe = Path.Combine(target, Program);
        if (File.Exists(path))
        {
            NoLink(path);
            string old = (string)link.GetType().InvokeMember("TargetPath", BindingFlags.GetProperty, null, link, null);
            if (!Same(old, exe)) return; // another program's similarly named shortcut
            if (remove) File.Delete(path);
            return;
        }
        link.GetType().InvokeMember("TargetPath", set, null, link, new object[] { exe });
        link.GetType().InvokeMember("WorkingDirectory", set, null, link, new object[] { target });
        link.GetType().InvokeMember("Save", call, null, link, null);
    }

    static void Register(bool remove, bool startup)
    {
        if (isolated) return;
        string exe = Path.Combine(target, Program);
        foreach (var folder in new[] { Environment.SpecialFolder.Programs, Environment.SpecialFolder.DesktopDirectory })
        {
            string parent = Environment.GetFolderPath(folder, Environment.SpecialFolderOption.Create);
            if (!String.IsNullOrEmpty(parent)) Shortcut(Path.Combine(parent, Product + ".lnk"), remove);
        }
        using (var key = Registry.CurrentUser.CreateSubKey(Run))
        {
            if (!remove && startup) key.SetValue("ApexRadio", "\"" + exe + "\" /tray");
            else key.DeleteValue("ApexRadio", false);
        }
        if (remove) Registry.CurrentUser.DeleteSubKey(Apps, false);
        else using (var key = Registry.CurrentUser.CreateSubKey(Apps))
        {
            key.SetValue("DisplayName", Product);
            key.SetValue("Publisher", Product);
            key.SetValue("DisplayIcon", exe);
            key.SetValue("DisplayVersion", FileVersionInfo.GetVersionInfo(exe).ProductVersion ?? "2.0.0");
            key.SetValue("InstallLocation", target);
            string command = "\"" + Path.Combine(target, Remover) + "\" /uninstall";
            key.SetValue("UninstallString", command);
            key.SetValue("QuietUninstallString", command + " /silent");
            key.SetValue("NoModify", 1);
            key.SetValue("NoRepair", 1);
        }
    }

    static void StartTrial()
    {
        // The per-user data directory survives updates and uninstallation.
        if (isolated) return;
        string home = Path.Combine(UserRoot, "ApexRadio");
        Directory.CreateDirectory(home);
        NoLink(home);
        string marker = Path.Combine(home, "license-start");
        if (File.Exists(marker)) { NoLink(marker); return; }
        string temp = marker + "." + Guid.NewGuid().ToString("N");
        try
        {
            long seconds = (DateTime.UtcNow.Ticks - new DateTime(1970, 1, 1).Ticks) / TimeSpan.TicksPerSecond;
            File.WriteAllText(temp, seconds.ToString(System.Globalization.CultureInfo.InvariantCulture));
            File.Move(temp, marker);
        }
        finally { if (File.Exists(temp)) File.Delete(temp); }
    }

    static void Apply()
    {
        bool existing = Directory.Exists(target);
        bool startup = !isolated && HasStartup();
        string backup = target + ".tmp-" + Guid.NewGuid().ToString("N");
        string stage = target + ".tmp-" + Guid.NewGuid().ToString("N");
        try
        {
            if (!uninstall) Unpack(stage);
            ValidateOwner();
            Stop();
            if (existing)
            {
                for (int attempt = 0; ; ++attempt)
                {
                    try { Directory.Move(target, backup); break; }
                    catch (IOException) { if (attempt >= 20) throw; Thread.Sleep(200); }
                }
            }
            bool moved = false;
            try
            {
                if (!uninstall) { Directory.Move(stage, target); moved = true; }
                Register(uninstall, autoStart);
                if (!uninstall) StartTrial();
            }
            catch
            {
                if (moved) Directory.Move(target, stage);
                if (existing) Directory.Move(backup, target);
                Register(!existing, startup);
                throw;
            }
            if (existing) RemoveTree(backup);
        }
        finally
        {
            if (Directory.Exists(stage)) RemoveTree(stage);
        }
        if (!uninstall && !noLaunch)
            Process.Start(new ProcessStartInfo(Path.Combine(target, Program)) { WorkingDirectory = target });
    }

    static void Error(Exception e)
    {
        if (!quiet) MessageBox.Show(e.Message, Product, MessageBoxButtons.OK, MessageBoxIcon.Error);
    }

    static void Dialog()
    {
        using (var form = new Form { Text = Product, Width = 500, Height = 235,
                StartPosition = FormStartPosition.CenterScreen, MaximizeBox = false,
                MinimizeBox = false, FormBorderStyle = FormBorderStyle.FixedDialog })
        {
            var label = new Label { Left = 22, Top = 22, Width = 440, Height = 65,
                Text = uninstall ? "Видалити Apex Radio? Заїзди, налаштування та голоси збережуться."
                    : "Голосовий тренер для Gran Turismo 7\nПробний період — 1 місяць із першого встановлення.\n" + target };
            var startup = new CheckBox { Left = 22, Top = 90, Width = 440, Checked = autoStart,
                Text = "Запускати під час входу у Windows", Visible = !uninstall };
            var action = new Button { Left = 310, Top = 140, Width = 150, Height = 32,
                Text = uninstall ? "Видалити" : Directory.Exists(target) ? "Оновити" : "Встановити" };
            var progress = new ProgressBar { Left = 22, Top = 90, Width = 438,
                Style = ProgressBarStyle.Marquee, Visible = false };
            form.Controls.AddRange(new Control[] { label, startup, action, progress });
            form.AcceptButton = action;
            form.FormClosing += (s, e) => { if (!action.Enabled) e.Cancel = true; };
            action.Click += (s, e) =>
            {
                action.Enabled = false;
                autoStart = startup.Checked;
                startup.Visible = false;
                progress.Visible = true;
                label.Text = uninstall ? "Видалення програми…" : "Підготовка Apex Radio…";
                var worker = new Thread(() =>
                {
                    Exception problem = null;
                    try { Apply(); result = 0; } catch (Exception ex) { problem = ex; }
                    form.BeginInvoke((Action)(() =>
                    {
                        action.Enabled = true;
                        if (problem != null) Error(problem);
                        else if (uninstall || noLaunch) MessageBox.Show("Готово.", Product);
                        form.Close();
                    }));
                });
                worker.SetApartmentState(ApartmentState.STA);
                worker.Start();
            };
            if (update) form.Shown += (s,e) => action.PerformClick();
            Application.Run(form);
        }
    }

    [STAThread]
    static int Main(string[] args)
    {
        try
        {
            Parse(args);
#if COMPACT
            Require(update, "Запустіть оновлення з меню сервера Apex Radio. Для нового встановлення використовуйте ApexRadioSetup.exe.");
#endif
            ValidateOwner();
            if (uninstall && Same(Path.GetDirectoryName(Application.ExecutablePath), target))
            {
                // A running Windows executable cannot remove its own directory.
                string tmp = Path.Combine(Path.GetTempPath(), "ApexRemove-" + Guid.NewGuid().ToString("N") + ".exe");
                File.Copy(Application.ExecutablePath, tmp);
                string flags = "/uninstall" + (quiet ? " /silent" : "") + (isolated ? " /test=\"" + target + "\"" : "");
                Process.Start(new ProcessStartInfo(tmp, flags) { WorkingDirectory = Path.GetTempPath() });
                return 0;
            }
            bool acquired;
            using (var gate = new Mutex(true, isolated ? @"Local\ApexRadio.TestSetup" : @"Local\ApexRadio.Setup", out acquired))
            {
                Require(acquired, "Інсталятор Apex Radio вже запущено.");
                if (quiet) { Apply(); return 0; }
                Application.EnableVisualStyles();
                Dialog();
                return result;
            }
        }
        catch (Exception ex) { Error(ex); return 1; }
    }
}
