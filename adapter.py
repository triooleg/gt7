import logging, math
from gt_telem import TurismoClient
from gt_telem.net.crypto import PDEncyption
from race_position import grid_pair

WHEELS = ("fl", "fr", "rl", "rr")


def _reading(t, field):
    value = getattr(t, field, None)
    return value if type(value) in (int, float) and math.isfinite(value) else None


def _wheel_kmh(t, wheel):
    # gt-telem 1.2.1 reads raw signed rad/s at 0xA4 despite the "rps" name.
    # Radius at 0xB4 is in metres. https://docs.gt7-datalogger.com/internals/telemetry-capture/
    omega = _reading(t, f"wheel_{wheel}_rps")
    radius = _reading(t, f"tire_{wheel}_radius")
    if omega is None or radius is None or radius <= 0:
        return None
    speed = abs(omega) * radius * 3.6
    return round(speed, 2) if math.isfinite(speed) else None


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
        # gt-telem 1.2.1 calls this channel race_start_pos. Never relabel it
        # as a live race position or confuse it with the car's XYZ coordinates.
        grid, cars = grid_pair(getattr(t, "race_start_pos", None), getattr(t, "total_cars", None))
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
            gridPosition=grid,
            totalCars=cars,
            car=t.car_code,
            # Compare temperatures to user thresholds before rounding in the UI.
            tyres=[_reading(t, f"tire_{w}_temp") for w in WHEELS],
            wheelKmh=[_wheel_kmh(t, w) for w in WHEELS],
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
            map(math.isfinite, [*f["pos"], f["fuel"], f["capacity"]])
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
