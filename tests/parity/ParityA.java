package com.apexradio.gt7;

import java.lang.reflect.Method;
import java.util.Base64;
import org.json.*;

/** JVM harness. The runner inserts the exact Android payload methods before compilation. */
public final class ParityA {
    private final ParityA service = this;
    // No Android finish detector in a JVM. GT7 lap transitions still reach both engines.
    private boolean nativeFinish(Telemetry.Frame f) { return false; }

    // INSERT_MOBILE_SERIALIZER

    public static void main(String[] args) throws Exception {
        Method packet = TelemetryTest.class.getDeclaredMethod("packet",
                int.class, int.class, int.class, float.class);
        packet.setAccessible(true);
        Telemetry.Decoder decoder = new Telemetry.Decoder();
        ParityA bridge = new ParityA();
        for (int i = 0; i < 100; ++i) {
            int seq = i - 5;
            if (i == 40) seq--;  // duplicate
            if (i == 41) seq -= 3;  // reordered
            if (i > 56) seq += 2;  // loss
            int flags = (i >= 46 && i < 49) ? 3 : 1;
            int lap = i < 60 ? 1 : (i < 70 ? 2 : (i < 80 ? 5 : (i < 90 ? 6 : 1)));
            float speed = i < 35 ? 0f : 25 + i * .125f;
            byte[] raw = (byte[]) packet.invoke(null, seq, flags, lap, speed);
            long ms = 100000 + Math.round(i * 1000.0 / 60) + (i >= 90 ? 1500 : 0);
            Telemetry.Frame f = decoder.decode(raw, ms);
            System.out.println(ms + "\t" + Base64.getEncoder().encodeToString(raw) + "\t"
                    + (f == null ? "-" : bridge.payload(f)));
        }
    }
}
