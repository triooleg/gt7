package com.apexradio.gt7;

import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.bouncycastle.crypto.engines.Salsa20Engine;
import org.bouncycastle.crypto.params.KeyParameter;
import org.bouncycastle.crypto.params.ParametersWithIV;

/** Protocol fixtures and loopback only. No discovery or telemetry sent to a console. */
public final class TelemetryTest {
    private static void check(boolean ok) {
        if (!ok) throw new AssertionError();
    }

    private static byte[] packet(int seq, int flags, int lap, float speed) {
        return packet(seq, flags, lap, speed, 296);
    }

    private static byte[] packet(int seq, int flags, int lap, float speed, int size) {
        ByteBuffer data = ByteBuffer.allocate(size).order(ByteOrder.LITTLE_ENDIAN);
        data.put("0S7G".getBytes(StandardCharsets.US_ASCII));
        data.putFloat(4, 111.5f).putFloat(12, -12f);
        data.putFloat(68, 27.5f).putFloat(72, 65).putFloat(76, speed);
        data.putInt(112, seq).putShort(116, (short) lap).putShort(118, (short) 5);
        data.putInt(120, 90001).putInt(124, -1);
        data.putShort(132, (short) 4).putShort(134, (short) 12);
        data.putShort(142, (short) flags).put(144, (byte) 0x74);
        data.put(145, (byte) 255).put(146, (byte) 102).putInt(292, 12345);
        if (size == 368) data.putInt(0x15C, 23456).putFloat(0x128, .75f).putFloat(0x30,-.125f);
        int seed = 0x10203040 + seq;
        byte[] nonce = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN)
                .putInt(seed ^ (size == 368 ? 0xDEADBEEF : 0xDEADBEAF)).putInt(seed).array();
        Salsa20Engine c = new Salsa20Engine();
        byte[] protocol = "Simulator Interface Packet GT7 ver 0.0".getBytes(StandardCharsets.US_ASCII);
        c.init(true, new ParametersWithIV(new KeyParameter(protocol, 0, 32), nonce));
        c.processBytes(data.array(), 0, size, data.array(), 0);
        data.putInt(64, seed);
        return data.array();
    }

    private static void extended() {
        Telemetry.Probe probe = new Telemetry.Probe();
        probe.start("Auto", 0);
        check(probe.ping == 'C' && !probe.fallback(1999, false));
        check(probe.fallback(2000, false) && probe.ping == 'A');
        probe.start("C", 3000);
        probe.accepted(368);
        check(!probe.fallback(6000, false));
        check(probe.fallback(7000, true) && probe.ping == 'A');
        probe.start("A", 8000);
        check(probe.ping == 'A');
        Telemetry.Decoder d = new Telemetry.Decoder();
        byte[] c = packet(12, 1, 3, 20, 368);
        check(d.decode(Arrays.copyOf(c, 367), 20) == null);
        check(d.decode(Arrays.copyOf(c, 369), 30) == null);
        Telemetry.Frame f = d.decode(c, 40);
        check(f != null && f.driving && f.tail.length == 72 && f.carId == 12345 && f.yaw == -.125f);
        check(d.decode(c, 50) == null);
        Telemetry.Frame a = d.decode(packet(13, 3, 3, 0), 60);
        check(a.paused && a.gap == 0 && a.tail == null);
        check(ByteBuffer.wrap(f.tail).order(ByteOrder.LITTLE_ENDIAN).getInt(52) == 23456);
    }

    private static void decode() {
        Telemetry.Decoder d = new Telemetry.Decoder();
        check(d.decode(new byte[296], 0) == null);
        Telemetry.Frame f = d.decode(packet(-1, 1, 3, 25), 10);
        check(f.gap == -1 && f.seq == -1 && f.driving && !f.paused);
        check(f.carId == 12345 && f.lap == 3 && f.totalLaps == 5 && f.position == 4);
        check(f.gear == 4 && f.bestLapMs == 90001 && f.lastLapMs == 0);
        check(f.x == 111.5f && f.z == -12 && f.speedKmh == 90);
        check(f.fuel == 27.5f && f.capacity == 65 && f.throttle == 1 && f.brake == .4f);
        check(d.decode(packet(0, 1, 3, 25), 27).gap == 0);
        check(d.decode(packet(0, 1, 3, 25), 28) == null);
        check(d.decode(packet(-2, 1, 3, 25), 29) == null);
        check(d.decode(packet(1, 1, 3, Float.NaN), 44) == null);
        check(d.decode(packet(2, 1, 3, 25), 61).gap == 1);
        f = d.decode(packet(3, 3, 3, 0), 78);
        check(f.paused && !f.driving);
        check(!d.decode(packet(4, 5, 3, 0), 95).driving);
        check(!d.decode(packet(5, 1, 6, 0), 112).driving);
        f = d.decode(packet(1, 1, 1, 15), 1000);
        check(f.driving && f.gap == -1 && f.lap == 1);
    }

    private static void discovery() throws IOException {
        String ready = "HTTP/1.1 200 OK\r\nhost-type:PS5\r\nhost-id:01:23:45:67:89:AB\r\n"
                + "device-discovery-protocol-version:00030010\r\n\0";
        check(Telemetry.ready(ready));
        check(!Telemetry.ready(ready.replace("200", "620")));
        check(!Telemetry.ready(ready.replace("PS5", "PS4")));
        check(!Telemetry.ready(ready.replace("00030010", "00010010")));
        check(Telemetry.privateAddress("10.0.0.2").isSiteLocalAddress());
        for (String invalid : new String[]{"localhost","203.0.113.2","10.0.999.2","127.0.0.1"}) {
            try { Telemetry.privateAddress(invalid); throw new AssertionError(); }
            catch (IOException expected) { /* expected */ }
        }
    }

    private static void loopback() throws Exception {
        InetAddress local = InetAddress.getByName("127.0.0.1");
        LinkedBlockingQueue<String> events = new LinkedBlockingQueue<>();
        Telemetry telemetry = new Telemetry(new Telemetry.Listener() {
            public void onStatus(String state, String ip) { events.add(state); }
            public void onFrame(Telemetry.Frame f) { events.add("frame:" + f.seq); }
        });
        AtomicReference<Exception> error = new AtomicReference<>();
        try (DatagramSocket emulator = new DatagramSocket(33739, local);
             DatagramSocket receiver = new DatagramSocket(0, local)) {
            emulator.setSoTimeout(3000);
            Thread worker = new Thread(() -> {
                try { telemetry.listen(receiver, local, false); }
                catch (Exception e) { error.set(e); }
            });
            worker.start();
            try {
                DatagramPacket beat = new DatagramPacket(new byte[32], 32);
                emulator.receive(beat);
                check(beat.getLength() == 1 && beat.getData()[0] == 'C');
                byte[] a = packet(1, 1, 1, 20);
                for (byte[] bytes : new byte[][]{Arrays.copyOf(a, 316), new byte[16], a, a}) {
                    emulator.send(new DatagramPacket(bytes, bytes.length, local, receiver.getLocalPort()));
                }
                for (String expected : new String[]{"waiting","receiving","frame:1","stale"}) {
                    check(expected.equals(events.poll(2, TimeUnit.SECONDS)));
                }
                emulator.receive(beat);
                check(beat.getData()[0] == 'A');
                byte[] b = packet(2, 1, 1, 20);
                emulator.send(new DatagramPacket(b, b.length, local, receiver.getLocalPort()));
                check("receiving".equals(events.poll(2, TimeUnit.SECONDS)));
                check("frame:2".equals(events.poll(2, TimeUnit.SECONDS)));
            } finally {
                telemetry.close();
                worker.join(1500);
            }
            check(!worker.isAlive() && error.get() == null);
        }
    }

    public static void main(String[] args) throws Exception {
        discovery();
        decode();
        extended();
        loopback();
        System.out.println("PS5 discovery parser, GT7 C/A fallback, gaps, state and UDP loopback OK");
    }
}
