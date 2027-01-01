package com.apexradio.gt7;

/** Public installation numbers and activation keys must never be interchangeable. */
final class BetaInstall {
    static final long SURVEY_CLOSE = 1803938400L; // 2 March 2027 00:00 Kyiv
    static final long POLL_END = 1806624000L; // 2 April 2027 00:00 UTC
    private BetaInstall() {}

    static boolean serialValid(String serial) {
        return serial != null && serial.matches("AR(-[0-9A-F]{4}){5}");
    }

    static long trialUntil(boolean paid, long end, long now) {
        return !paid && end > now ? end : 0;
    }

    // The registration endpoint is advisory. Only /v1/check can change entitlements.
    static boolean needsCheck(boolean paid, long current, long remote, long now, String code) {
        if (remote <= Math.max(current, now) || remote >= 253402300800L) return false;
        return paid || (code != null && code.replace("-", "").matches("AR[A-Z2-7]{30}"));
    }
}
