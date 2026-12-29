using System;
using System.IO;

// Per-user preference, shared by setup and the tray app, independent of voices and the remote.
internal static class UiLanguage
{
    const string FileName = "ui-language";
    public static bool English { get; set; }

    public static string T(string uk, string en)
    {
        return English ? en : uk;
    }

    public static bool Read(string home)
    {
        bool fallback = System.Globalization.CultureInfo.CurrentUICulture.TwoLetterISOLanguageName != "ru";
        try
        {
            string saved = File.ReadAllText(Path.Combine(home, FileName)).Trim();
            return saved == "en" || (saved != "uk" && fallback);
        }
        catch (IOException) { return fallback; }
        catch (UnauthorizedAccessException) { return fallback; }
    }

    public static void Save(string home, bool english)
    {
        Directory.CreateDirectory(home);
        string path = Path.Combine(home, FileName);
        string tmp = path + "." + Guid.NewGuid().ToString("N");
        try
        {
            File.WriteAllText(tmp, english ? "en" : "uk");
            if (File.Exists(path)) File.Replace(tmp, path, null);
            else File.Move(tmp, path);
        }
        finally { if (File.Exists(tmp)) File.Delete(tmp); }
    }
}
