import logging, math, os, time
from gt_telem import TurismoClient
from gt_telem.net.crypto import PDEncyption
from race_position import grid_pair
from gt_telem.turismo_client import SpanReader
from gt7_extended import parse_tail
from format_selector import FormatSelector, VERIFIED as AUTO_FORMATS

WHEELS = ("fl", "fr", "rl", "rr")
ADAPTER_VERSION = "gt-telem/1.2.1+homecat.3"
PACKET_BYTES = {"A": 296, "B": 316, "~": 344, "C": 368}


def _reading(t, field):
    value = getattr(t, field, None)
    return value if type(value) in (int, float) and math.isfinite(value) else None


def _wheel_kmh(t, wheel):
    # gt-telem 1.2.1 reads raw signed rad/s at 0xA4 despite the "rps" name.
    # Radius at 0xB4 is in metres. https://docs.gt7-datalogger.com/internals/telemetry-capture/
    omega = _reading(t, f"wheel_{wheel}_rps")
    radius = _reading(t, f"tire_{wheel}_radius")
    # Metres: reject missing/sentinel radii and implausible unit scales.
    if omega is None or radius is None or not .05 <= radius <= 1.5:
        return None
    speed = abs(omega) * radius * 3.6
    return round(speed, 2) if math.isfinite(speed) else None


def group_a(t):
    def vector(prefix):
        return [_reading(t, prefix + axis) for axis in "xyz"]

    def wheels(pattern):
        return [_reading(t, pattern.format(w)) for w in WHEELS]

    suggested = _reading(t, "suggested_gear")
    boost = _reading(t, "boost_pressure")
    return dict(v=1, suggestedGear=suggested if suggested in range(1, 11)
                and t.current_gear in range(1, 11) else None,
                rpmLow=_reading(t, "min_alert_rpm") or None,
                rpmHigh=_reading(t, "max_alert_rpm") or None,
                boost=boost - 1 if t.flags & 16 and boost is not None and boost > 0 else None,
                oilPressure=_reading(t, "oil_pressure"), clutch=_reading(t, "clutch_pedal"),
                engagement=_reading(t, "clutch_engagement"), transRpm=_reading(t, "trans_rpm"),
                gearRatios=[_reading(t, f"gear{i}") for i in range(1, 9)],
                velocity=vector("velocity_"), rotation=vector("rotation_"),
                orientation=_reading(t, "orientation"), angularVelocity=vector("ang_vel_"),
                bodyHeight=_reading(t, "body_height"), roadPlane=vector("road_plane_"),
                roadDistance=_reading(t, "road_plane_dist"), wheelOmega=wheels("wheel_{}_rps"),
                wheelRadius=wheels("tire_{}_radius"), suspension=wheels("tire_{}_sus_height"),
                **{name: (t.flags >> bit) & 1 for bit, name in enumerate(
                    ("turbo", "limiter", "handbrake", "lights", "highBeam", "lowBeam", "asmBit", "tcsBit"), 4)})


class Decoder(FormatSelector, TurismoClient):
    """Use the pinned library parser only. No discovery or callback pool."""

    telemetry = None

    def __init__(self, mode="A"):
        self.group_a = os.getenv("GT7_EXT") == "1" and os.getenv("GT7_GROUP_A", "1") == "1"
        self.logger = logging.getLogger("GT7")
        super().__init__(mode, PACKET_BYTES, AUTO_FORMATS)

    def _select(self, mode, probing):
        super()._select(mode, probing)
        self._crypto = PDEncyption(True, "B" if mode == "C" else mode)
        self.telemetry = None

    def _handle_data(self, data):
        if self.heartbeat_type != "C":
            return super()._handle_data(data)
        raw = self._crypto.decrypt(data)
        if len(raw) != 368 or raw[:4] != b"0S7G":
            raise ValueError("packet")
        self._parse_telemetry(SpanReader(raw[4:296], "little"))
        self.tail = parse_tail(raw[296:])

    def decode(self, packet, now=None):
        now = time.monotonic() if now is None else now
        self.tail = None
        self.tick(now)
        self.telemetry = None
        try:
            if len(packet) != PACKET_BYTES[self.heartbeat_type]:
                raise ValueError("size")
            try:
                self._handle_data(packet)
            except Exception:
                raise ValueError("packet") from None
            if self.telemetry is None:
                raise ValueError("packet")
            f = self._base(self.telemetry)
            if self.tail:
                yaw = _reading(self.telemetry, "ang_vel_y")
                if yaw is not None and abs(yaw) <= 10:
                    self.tail["yaw"] = round(yaw, 6)
                f["c"] = self.tail
            if self.group_a:
                f["ext"] = group_a(self.telemetry)
        except ValueError as exc:
            self.telemetry = None
            self.invalid(str(exc))
            raise
        self.observe(f["seq"], now)
        return f

    @staticmethod
    def _base(t):
        # Do not attach experimental fields to frames consumed by the coach.
        if not (0 <= t.speed_mps < 1500 / 3.6 and 0 <= t.engine_rpm <= 100000
                and 0 <= t.throttle <= 255 and 0 <= t.brake <= 255
                and 0 <= t.fuel_capacity <= 10000 and 0 <= t.fuel_level <= 10000
                and all(math.isfinite(x) for x in (t.position_x, t.position_y, t.position_z))):
            raise ValueError("range")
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
        if f["speed"] >= 1500:
            raise ValueError("range")
        return f


if __name__ == "__main__":
    import socket, sys

    ip = sys.argv[1]
    d = Decoder(sys.argv[2] if len(sys.argv) > 2 else "A")
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.bind(("", 33740))
        s.settimeout(3)
        s.sendto(d.heartbeat, (ip, 33739))
        start = time.monotonic()
        for i in range(120):
            packet, addr = s.recvfrom(1024)
            if addr[0] == ip:
                f = d.decode(packet)
                if i in (0, 119):
                    print(f)
        print("Hz", 120 / (time.monotonic() - start))
