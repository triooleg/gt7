import logging, math
from gt_telem import TurismoClient
from gt_telem.net.crypto import PDEncyption


class Decoder(TurismoClient):
    """Use the pinned library parser only. No discovery or callback pool."""

    telemetry = None

    def __init__(self):
        self.logger = logging.getLogger("GT7")
        self.heartbeat_type = "A"
        self._crypto = PDEncyption(True, "A")

    def decode(self, packet):
        if len(packet) != 296:
            raise ValueError("size")
        self.telemetry = None
        self._handle_data(packet)
        t = self.telemetry
        if t is None:
            raise ValueError("packet")
        gear = t.current_gear
        f = dict(
            flags=t.flags,
            seq=t.packet_id & 0xFFFFFFFF,
            lap=t.current_lap,
            total=max(0, t.total_laps),
            speed=round(t.speed_mps * 3.6, 2),
            rpm=round(t.engine_rpm),
            gear={0: "R", 15: "N"}.get(gear, str(gear) if gear <= 10 else "—"),
            gas=round(t.throttle * 100 / 255, 1),
            brake=round(t.brake * 100 / 255, 1),
            fuel=round(t.fuel_level, 3),
            capacity=t.fuel_capacity,
            pos=[t.position_x, t.position_y, t.position_z],
            car=t.car_code,
            tyres=[
                round(x, 1)
                for x in (
                    t.tire_fl_temp,
                    t.tire_fr_temp,
                    t.tire_rl_temp,
                    t.tire_rr_temp,
                )
            ],
            last=max(0, t.last_lap_time_ms),
            best=max(0, t.best_lap_time_ms),
            state=(
                "pause"
                if t.is_paused
                else (
                    "running"
                    if t.cars_on_track and t.current_lap >= 0 and not t.is_loading
                    else (
                        "unconfirmed"
                        if t.current_lap > 0 and not t.is_loading
                        else "menu"
                    )
                )
            ),
        )
        if not 0 <= f["speed"] < 1500 or not all(
            map(math.isfinite, [*f["pos"], *f["tyres"], f["fuel"], f["capacity"]])
        ):
            raise ValueError("range")
        return f


if __name__ == "__main__":
    import socket, time, sys

    ip = sys.argv[1]
    d = Decoder()
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.bind(("", 33740))
        s.settimeout(3)
        s.sendto(b"A", (ip, 33739))
        start = time.monotonic()
        for i in range(120):
            packet, addr = s.recvfrom(1024)
            if addr[0] == ip:
                f = d.decode(packet)
                if i in (0, 119):
                    print(f)
        print("Hz", 120 / (time.monotonic() - start))
