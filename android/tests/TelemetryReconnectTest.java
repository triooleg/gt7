package com.apexradio.gt7;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.SocketException;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/** Simulate Wi-Fi disappearing at heartbeat time. No network packets are sent. */
public final class TelemetryReconnectTest {
    private static final class Fixture implements Telemetry.Listener {
        final LinkedBlockingQueue<String> events = new LinkedBlockingQueue<>();
        final Telemetry receiver = new Telemetry(this);
        final AtomicInteger attempts = new AtomicInteger();

        public void onFrame(Telemetry.Frame f) { throw new AssertionError("unexpected frame"); }
        public void onStatus(String state, String ip) { events.add(state); }
        void expect(String state) throws Exception {
            String actual = events.poll(3, TimeUnit.SECONDS);
            if (!state.equals(actual)) throw new AssertionError(state + " vs " + actual);
        }
        DatagramSocket open() throws SocketException {
            attempts.incrementAndGet();
            return new DatagramSocket((java.net.SocketAddress) null) {
                @Override public void send(DatagramPacket ping) throws SocketException {
                    throw new SocketException("offline");
                }
            };
        }
        void listen(String ip) {
            receiver.runNetwork(ip, () -> { throw new AssertionError("manual IP"); }, this::open);
        }
    }

    public static void main(String[] args) throws Exception {
        Fixture invalid = new Fixture();
        invalid.listen("invalid");
        invalid.expect("error");
        if (invalid.attempts.get() != 0) throw new AssertionError("invalid IP retried");
        Fixture run = new Fixture();
        Thread worker = new Thread(() -> run.listen("192.168.1.2"));
        worker.start();
        try {
            run.expect("waiting");
            run.expect("stale");
            run.expect("waiting");
            run.expect("stale");
        } finally {
            run.receiver.close();
            worker.join(1000);
        }
        if (worker.isAlive() || run.attempts.get() != 2 || !run.events.isEmpty())
            throw new AssertionError("retry after shutdown");
        System.out.println("Telemetry reconnect, cancellation, invalid IP OK");
    }
}
