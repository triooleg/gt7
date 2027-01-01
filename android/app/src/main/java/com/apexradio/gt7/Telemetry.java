package com.apexradio.gt7;

import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.SocketTimeoutException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Locale;
import java.util.function.Supplier;

import org.bouncycastle.crypto.engines.Salsa20Engine;
import org.bouncycastle.crypto.params.KeyParameter;
import org.bouncycastle.crypto.params.ParametersWithIV;

/** One blocking receiver per service run. All callbacks run on the receiver thread. */
public final class Telemetry implements AutoCloseable {
    public interface Listener {
        void onFrame(Frame frame);
        void onStatus(String status, String ip);
    }

    public static final class Frame {
        public long receivedNanos; // Monotonic arrival, before decode and bridge scheduling.
        public int carId, lap, lastLapMs, bestLapMs, gear, position, totalLaps;
        public int flags,grid,totalCars;
        public float rpm,y;
        public final float[] tyres=new float[4],wheels=new float[4];
        // A only. Preserve the old allocation cost when the lab is off.
        ByteBuffer groupA;
        public float x, z, speedKmh, throttle, brake, fuel, capacity;
        public boolean driving, paused;
        public int seq, gap; // Unsigned sequence bits; gap=-1 when continuity is unknown.
    }

    private static final long STALE_MS = 750;
    private static final byte[] SEARCH = ("SRCH * HTTP/1.1\n" +
            "device-discovery-protocol-version:00030010\n\0").getBytes(StandardCharsets.US_ASCII);
    private static final byte[] HEARTBEAT = {'A'};
    private static final int SIZE = 296;
    // Public GT7 type A protocol parameters as used by gt-telem 1.2.1.
    private static final KeyParameter PROTOCOL = new KeyParameter(Arrays.copyOf(
            "Simulator Interface Packet GT7 ver 0.0".getBytes(StandardCharsets.US_ASCII), 32));
    private final Listener listener;
    private volatile boolean closed;
    private volatile DatagramSocket active;
    private final Decoder decoder = new Decoder();
    private InetAddress source;
    private int retryMs = 250;

    public Telemetry(Listener listener) { this.listener = listener; }

    @Override public void close() {
        synchronized (this) {
            closed = true;
            notifyAll();
        }
        DatagramSocket socket = active;
        if (socket != null) socket.close();
    }

    private static long now() { return System.nanoTime() / 1_000_000L; }

    static InetAddress privateAddress(String ip) throws IOException {
        String[] parts = ip.split("\\.", -1);
        if (parts.length != 4) throw new IOException("IPv4");
        byte[] bytes = new byte[4];
        for (int i = 0; i < 4; i++) {
            if (!parts[i].matches("0|[1-9][0-9]{0,2}") || Integer.parseInt(parts[i]) > 255)
                throw new IOException("IPv4");
            bytes[i] = (byte) Integer.parseInt(parts[i]);
        }
        InetAddress address = InetAddress.getByAddress(bytes);
        if (!address.isSiteLocalAddress()) throw new IOException("LAN");
        return address;
    }

    public void run(String ip, String broadcast) {
        runOnWifi(ip, () -> broadcast);
    }

    void runOnWifi(String ip, Supplier<String> broadcast) {
        runNetwork(ip, broadcast, () -> new DatagramSocket(33740));
    }

    interface ReceiverSocket { DatagramSocket open() throws IOException; }

    private synchronized boolean retry() {
        if (closed) return false;
        try { wait(retryMs); }
        catch (InterruptedException stop) {
            Thread.currentThread().interrupt();
            return false;
        }
        retryMs = Math.min(4000, retryMs * 2);
        return !closed;
    }

    void runNetwork(String ip, Supplier<String> broadcast, ReceiverSocket factory) {
        ip = ip == null ? "" : ip.trim();
        boolean auto = ip.isEmpty();
        try {
            InetAddress target = auto ? null : privateAddress(ip);
            while (!closed) {
                try {
                    if (auto) {
                        listener.onStatus("searching", "");
                        target = discover(broadcast);
                        if (target == null || closed) return;
                    }
                    try (DatagramSocket socket = factory.open()) {
                        active = socket;
                        if (closed) return;
                        listen(socket, target, auto);
                    }
                } catch (IOException temporary) {
                    // Wi-Fi can disappear between two heartbeats. Keep the same
                    // service, race and database alive, but silence stale cues.
                    if (closed) return;
                    listener.onStatus(temporary instanceof java.net.BindException ? "error" : "stale", ip);
                    if (!retry()) return;
                }
            }
        } catch (IOException | SecurityException failure) {
            if (!closed) listener.onStatus("error", ip);
        } finally {
            active = null;
        }
    }

    static boolean ready(String text) {
        String[] lines = text.replace("\0", "").split("\r?\n");
        if (lines.length < 4 || !lines[0].matches("HTTP/1\\.1 +200( .*|)")) return false;
        boolean ps5 = false, version = false, id = false;
        for (String line : lines) {
            int colon = line.indexOf(':');
            if (colon < 0) continue;
            String value = line.substring(colon + 1).trim();
            switch (line.substring(0, colon).trim().toLowerCase(Locale.ROOT)) {
                case "host-type": ps5 = value.equalsIgnoreCase("PS5"); break;
                case "device-discovery-protocol-version": version = value.equals("00030010"); break;
                case "host-id": id = value.replace(":", "").matches("[a-fA-F0-9]{12}"); break;
            }
        }
        return ps5 && version && id;
    }

    private InetAddress discover(Supplier<String> network) throws IOException {
        try (DatagramSocket socket = new DatagramSocket(null)) {
            active = socket;
            if (closed) return null;
            socket.setBroadcast(true);
            try { socket.bind(new InetSocketAddress(9303)); }
            catch (java.net.BindException busy) { socket.bind(new InetSocketAddress(0)); }
            socket.setSoTimeout(500);
            byte[] buf = new byte[4097];
            DatagramPacket reply = new DatagramPacket(buf, buf.length);
            long next = now();
            while (!closed) {
                if (now() >= next) {
                    String broadcast = network.get();
                    InetAddress address = broadcast == null || broadcast.isEmpty() || broadcast.equals("255.255.255.255")
                            ? InetAddress.getByAddress(new byte[]{-1,-1,-1,-1}) : privateAddress(broadcast);
                    socket.send(new DatagramPacket(SEARCH, SEARCH.length, address, 9302));
                    next = now() + 2000;
                }
                reply.setLength(buf.length);
                try { socket.receive(reply); }
                catch (SocketTimeoutException retry) { continue; }
                if (reply.getLength() <= 4096 && reply.getAddress().isSiteLocalAddress()
                        && reply.getAddress().getAddress().length == 4
                        && ready(new String(buf, 0, reply.getLength(), StandardCharsets.UTF_8)))
                    return reply.getAddress();
            }
        }
        return null;
    }

    void listen(DatagramSocket socket, InetAddress target, boolean auto) throws IOException {
        try {
            if (socket.getReceiveBufferSize() < 256 * 1024) socket.setReceiveBufferSize(256 * 1024);
        } catch (java.net.SocketException | SecurityException ignored) {
            // Keep the platform default if the device refuses the larger receive buffer.
        }
        socket.setSoTimeout(100);
        String ip = target.getHostAddress();
        listener.onStatus("waiting", ip);
        DatagramPacket ping = new DatagramPacket(HEARTBEAT, 1, target, 33739);
        byte[] buf = new byte[SIZE + 1]; // Detect truncation of larger, incompatible formats.
        DatagramPacket packet = new DatagramPacket(buf, buf.length);
        // A quick socket reopen must not accept a replayed packet.
        if (!target.equals(source)) {
            decoder.started = false;
            source = target;
        }
        long last = now(), nextPing = last;
        boolean receiving = false;
        while (!closed) {
            long time = now();
            if (receiving && time - last >= STALE_MS) {
                receiving = false;
                listener.onStatus("stale", ip);
                nextPing = time;
            }
            if (auto && time - last >= 12000) return; // Rediscover after DHCP or console changes.
            if (time >= nextPing) {
                socket.send(ping);
                nextPing = time + 1500;
            }
            packet.setLength(buf.length);
            try { socket.receive(packet); }
            catch (SocketTimeoutException retry) { continue; }
            long receivedNanos = System.nanoTime();
            if (!target.equals(packet.getAddress()) || packet.getLength() != SIZE) continue;
            time = receivedNanos / 1_000_000L;
            Frame frame = decoder.decode(buf, time);
            if (frame == null || closed) continue;
            frame.receivedNanos = receivedNanos;
            retryMs = 250;
            if (!receiving) listener.onStatus("receiving", ip);
            receiving = true;
            last = time;
            listener.onFrame(frame);
        }
    }

    static final class Decoder {
        private final boolean groupA = ("1".equals(System.getenv("GT7_EXT")) ||
                Boolean.getBoolean("gt7.ext")) && !"0".equals(System.getenv("GT7_GROUP_A"));
        private final Salsa20Engine cipher = new Salsa20Engine();
        private final ByteBuffer nonce = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN);
        private final ByteBuffer data = ByteBuffer.allocate(SIZE).order(ByteOrder.LITTLE_ENDIAN);
        private int previous;
        private long last;
        private boolean started;

        Frame decode(byte[] packet, long time) {
            int seed = ByteBuffer.wrap(packet).order(ByteOrder.LITTLE_ENDIAN).getInt(0x40);
            nonce.putInt(0, seed ^ 0xDEADBEAF).putInt(4, seed);
            cipher.init(false, new ParametersWithIV(PROTOCOL, nonce.array()));
            cipher.processBytes(packet, 0, SIZE, data.array(), 0);
            if (data.getInt(0) != 0x47375330) return null; // "0S7G"
            int seq = data.getInt(0x70);
            int advance = seq - previous; // Signed modular difference handles uint32 rollover.
            boolean contiguous = started && time - last < STALE_MS;
            if (started && (advance == 0 || (contiguous && advance < 0))) return null;
            Frame f = new Frame();
            f.x = data.getFloat(4);
            f.z = data.getFloat(12);
            float rpm = data.getFloat(0x3c);
            f.fuel = data.getFloat(0x44);
            f.capacity = data.getFloat(0x48);
            f.speedKmh = data.getFloat(0x4c) * 3.6f;
            if (!(Math.abs(f.x) <= Float.MAX_VALUE && Math.abs(f.z) <= Float.MAX_VALUE
                    && Math.abs(data.getFloat(8)) <= Float.MAX_VALUE && rpm >= 0 && rpm <= 100000
                    && f.speedKmh >= 0 && f.speedKmh < 1500 && f.fuel >= 0 && f.fuel <= 10000
                    && f.capacity >= 0 && f.capacity <= 10000)) return null;
            f.lap = data.getShort(0x74);
            f.totalLaps = Math.max(0, data.getShort(0x76));
            f.bestLapMs = Math.max(0, data.getInt(0x78));
            f.lastLapMs = Math.max(0, data.getInt(0x7c));
            int grid = data.getShort(0x84), cars = data.getShort(0x86);
            // This field can remain the starting grid slot, not a live rank.
            f.position = grid > 0 && grid <= cars && cars <= 64 ? grid : 0;
            int flags = data.getShort(0x8e);
            f.flags=flags;f.grid=grid;f.totalCars=cars;f.rpm=rpm;f.y=data.getFloat(8);
            for(int i=0;i<4;i++){
                f.tyres[i]=data.getFloat(0x60+4*i);
                float radius=data.getFloat(0xb4+4*i);
                f.wheels[i]=radius>=.05f&&radius<=1.5f?Math.abs(data.getFloat(0xa4+4*i))*radius*3.6f:Float.NaN;
            }
            f.paused = (flags & 2) != 0;
            f.driving = (flags & 7) == 1 && f.lap >= 0 && (f.totalLaps == 0 || f.lap <= f.totalLaps);
            f.gear = data.get(0x90) & 15;
            f.throttle = (data.get(0x91) & 255) / 255f;
            f.brake = (data.get(0x92) & 255) / 255f;
            f.carId = data.getInt(0x124);
            if (groupA) f.groupA = ByteBuffer.wrap(data.array().clone()).order(ByteOrder.LITTLE_ENDIAN);
            f.gap = contiguous ? advance - 1 : -1;
            f.seq = previous = seq;
            last = time;
            started = true;
            return f;
        }
    }
}
