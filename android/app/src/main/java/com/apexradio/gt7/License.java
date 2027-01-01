package com.apexradio.gt7;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.Map;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

/** One local installation. UI reads snapshots even during a network check. */
public final class License {
    private static final Object CHECK_LOCK = new Object();
    private static final String ALIAS = "apexradio.license.v1";
    private static final long PERIOD = 3 * 3600L;
    private final SharedPreferences prefs;
    private final long trialEnd;

    public License(Context context) {
        prefs = context.getSharedPreferences("apex_license", Context.MODE_PRIVATE);
        long started;
        try {
            started = context.getPackageManager().getPackageInfo(context.getPackageName(), 0)
                    .firstInstallTime / 1000L;
        } catch (PackageManager.NameNotFoundException e) {
            started = 0;
        }
        trialEnd = started > 0 ? started + 30 * 86400L : 0;
    }

    private static long wall() {
        return System.currentTimeMillis() / 1000L;
    }

    private final class State {
        private final Map<String, ?> values = prefs.getAll();
        final long now = Math.max(wall(), !values.containsKey("seen")
                ? 0L : (Long) values.get("seen"));
        final boolean paid = values.containsKey("sealed");
        final long end = paid ? (Long) values.get("expiry") : trialEnd;
        final int failed = values.containsKey("failed") ? (Integer) values.get("failed") : 0;
    }

    public boolean allowed() {
        State s = new State();
        return s.now < s.end && s.failed < 3;
    }

    public String panel(String code,UiLanguage lang) throws Exception {
        boolean success=code.isEmpty()||check(code);
        State s=new State();
        String state=s.now>=s.end?"expired":s.failed>=3?"unconfirmed":s.failed>0?"warning":s.paid?"active":"trial";
        return new JSONObject().put("allowed",allowed()).put("status",state).put("expires_at",s.end)
            .put("success",success).put("failures",s.failed).put("message",success?summary(lang):
                (lang.text("Перевір код ліцензії","Check your license code","Проверь код лицензии"))).toString();
    }

    public String summary(UiLanguage lang) {
        State s = new State();
        if (s.now >= s.end) {
            if (s.paid) return lang.text("Строк ліцензії минув","License expired","Срок лицензии истёк");
            return lang.text("Пробний період завершено. Введіть код ліцензії.","Trial ended. Enter a license code.","Пробный период завершён. Введи код лицензии.");
        }
        if (s.failed >= 3) return lang.text("Три невдалі перевірки. Перевірте ліцензію.","Three checks failed. Verify your license.","Три неудачные проверки. Проверь лицензию.");
        if (s.failed > 0) return (lang.text("Не вдалося перевірити ліцензію ","License check failed ","Не удалось проверить лицензию "))
                + "(" + s.failed + "/3)";
        String text = s.paid ? (lang.text("Ліцензія до ","License until ","Лицензия до "))
                : (lang.text("Пробний період до ","Trial until ","Пробный период до "));
        return text + new SimpleDateFormat(lang==UiLanguage.EN ? "yyyy-MM-dd HH:mm" : "dd.MM.yyyy HH:mm",
                Locale.ROOT).format(new Date(s.end * 1000L));
    }

    /** Called on a worker thread. Null requests an automatic check if due. */
    public boolean check(String activation) {
        return check(activation, false);
    }

    String serial() {
        String number = prefs.getString("serial", "");
        return BetaInstall.serialValid(number) ? number : "";
    }

    /** Manual refresh is also used when returning from the survey. */
    boolean refreshRegistration() {
        return check(null, true);
    }

    private String installation() throws Exception {
        String device = prefs.getString("device", null);
        if (device != null) return device;
        byte[] id = new byte[32];
        new SecureRandom().nextBytes(id);
        StringBuilder hex = new StringBuilder(64);
        for (byte b : id) hex.append(String.format(Locale.ROOT, "%02x", b & 255));
        device = hex.toString();
        if (!prefs.edit().putString("device", device).commit()) throw new java.io.IOException();
        return device;
    }

    // Registration failures do not count as license failures or block a valid trial.
    private boolean register(State s) {
        prefs.edit().putLong("registrationDue", s.now + 900).apply();
        try {
            JSONObject request = new JSONObject().put("platform", "android").put("device", installation())
                    .put("trial_end", BetaInstall.trialUntil(s.paid, s.end, s.now)).put("paid", s.paid);
            JSONObject reply = post("beta-install", request);
            String number = reply.optString("serial", "");
            if (!BetaInstall.serialValid(number)) return false;
            prefs.edit().putString("serial", number).apply();
            String code = reply.optString("code", "");
            if (BetaInstall.needsCheck(s.paid, s.end, reply.optLong("expires_at", 0), s.now, code)) {
                // Never replace an existing paid key with one from registration.
                if (!verifyAndSave(s.paid ? decrypt(prefs.getString("sealed", "")) : code, s)) return false;
            }
            prefs.edit().putLong("registrationDue", s.now + PERIOD).apply();
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    private boolean check(String activation, boolean refresh) {
        synchronized (CHECK_LOCK) {
            State s = new State();
            long seen = prefs.getLong("seen", 0);
            if (s.now - seen >= 60 || (s.now >= s.end && seen < s.end))
                prefs.edit().putLong("seen", s.now).apply();
            if (activation == null) {
                if (s.paid && s.now >= prefs.getLong("due", 0)) {
                    boolean valid = verifyAndSave(null, s);
                    if (!refresh) return valid;
                    s = new State();
                }
                if (refresh) return register(s);
                if (!s.paid && s.now < BetaInstall.POLL_END && s.now >= prefs.getLong("registrationDue", 0)) register(s);
                return allowed();
            }
            return verifyAndSave(activation, s);
        }
    }

    private boolean verifyAndSave(String activation, State s) {
            try {
                String code = activation == null ? decrypt(prefs.getString("sealed", ""))
                        : activation.replaceAll("[\\s-]", "").toUpperCase(Locale.ROOT);
                if (!code.matches("AR[A-Z2-7]{30}")) {
                    if (activation != null) return false;
                    throw new IllegalStateException();
                }
                String device = installation();
                // Ensure Keystore is operational before binding a new code remotely.
                String sealed = encrypt(code);
                JSONObject answer = post("check", new JSONObject().put("device", device).put("code", code));
                long now = Math.max(s.now, wall());
                long expiry = answer.optLong("expires_at", 0);
                if (Boolean.TRUE.equals(answer.opt("valid")) && "ok".equals(answer.optString("reason"))
                        && expiry > now && expiry < 253402300800L) {
                    return prefs.edit().putString("sealed", sealed).putLong("expiry", expiry)
                            .putInt("failed", 0).putLong("seen", now).putLong("due", now + PERIOD).commit();
                }
            } catch (Exception ignored) {
                // Never log the submitted key, the server response or the device identifier.
            }
            if (activation == null) {
                long now = Math.max(s.now, wall());
                prefs.edit().putInt("failed", Math.min(3, s.failed + 1))
                        .putLong("seen", now).putLong("due", now + PERIOD).commit();
            }
            return false;
    }

    private static JSONObject post(String endpoint, JSONObject request) throws Exception {
        HttpsURLConnection conn = (HttpsURLConnection) new URL(
                "https://ap-radio.yoleotard.com/v1/" + endpoint).openConnection();
        try {
            conn.setInstanceFollowRedirects(false);
            conn.setUseCaches(false);
            conn.setConnectTimeout(5000);
            conn.setReadTimeout(5000);
            conn.setRequestMethod("POST");
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json");
            byte[] bytes = request.toString().getBytes(StandardCharsets.UTF_8);
            conn.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream stream = conn.getOutputStream()) {
                stream.write(bytes);
            }
            if (conn.getResponseCode() != 200) throw new java.io.IOException();
            try (InputStream in = conn.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[1024];
                int n;
                while ((n = in.read(buf)) >= 0) {
                    if (out.size() + n > 4096) throw new java.io.IOException();
                    out.write(buf, 0, n);
                }
                return new JSONObject(out.toString("UTF-8"));
            }
        } finally {
            conn.disconnect();
        }
    }

    private static SecretKey key(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(ALIAS)) return (SecretKey) store.getKey(ALIAS, null);
        if (!create) throw new IllegalStateException();
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build());
        return gen.generateKey();
    }

    static String encrypt(String code) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key(true));
        return Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP) + ":"
                + Base64.encodeToString(cipher.doFinal(code.getBytes(StandardCharsets.US_ASCII)), Base64.NO_WRAP);
    }

    static String decrypt(String value) throws Exception {
        String[] parts = value.split(":", 2);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(false),
                new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
        return new String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.US_ASCII);
    }
}
