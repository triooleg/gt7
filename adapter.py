import logging, math, os, time
from gt_telem import TurismoClient
from gt_telem.net.crypto import PDEncyption
from race_position import grid_pair

WHEELS = ("fl", "fr", "rl", "rr")
ADAPTER_VERSION = "gt-telem/1.2.1+homecat.2"
PACKET_BYTES = {"A": 296, "B": 316, "~": 344}
AUTO_FORMATS = ("A",)  # Manual capture of B and ~ does not validate extra channels.
PROBE_FRAMES = 10
PROBE_SECONDS = 3.0
MAX_STEP_SECONDS = .18
LOSS_SECONDS = .75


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


class Decoder(TurismoClient):
    """Use the pinned library parser only. No discovery or callback pool."""

    telemetry = None

    def __init__(self, mode="A"):
        self.group_a = os.getenv("GT7_EXT") == "1" and os.getenv("GT7_GROUP_A", "1") == "1"
        self.logger = logging.getLogger("GT7")
        mode = mode.strip().upper()
        self.requested = "Auto" if mode == "AUTO" else mode
        self.generation = 0
        self._fallback = None
        if self.requested == "Auto":
            self._select(AUTO_FORMATS[0], True)
        elif mode in PACKET_BYTES:
            self._select(mode, mode != "A")
        else:
            self._fallback = "unsupported"
            self._select("A", False)

    def _select(self, mode, probing):
        self.heartbeat_type = mode
        self.heartbeat = mode.encode("ascii")
        self._crypto = PDEncyption(True, mode)
        self._probing = probing
        self._started = self._last = self._seq = self._error = None
        self._streak = 0
        self._lost = False
        self.telemetry = None

    def status(self):
        if self._lost:
            state = "lost"
        elif self._fallback:
            state = "unsupported" if self._fallback == "unsupported" else "fallback"
        elif self._probing:
            state = "probing"
        else:
            state = "ready" if self._last is not None else "waiting"
        return dict(requested=self.requested, selected=self.heartbeat_type,
                    actual=self.heartbeat_type if self._last is not None else None,
                    status=state, reason="lost" if self._lost else self._fallback or self._error,
                    streak=self._streak)

    def _restore(self, reason):
        self.generation += 1
        self._fallback = reason
        self._select("A", False)

    def tick(self, now, racing=False):
        """Use the receiver's monotonic clock, including during UDP silence."""
        if self._probing:
            if self._started is None:
                if racing:
                    self._restore("racing")
                    return
                self._started = now
            if now - self._started >= PROBE_SECONDS:
                self._restore(self._error or "timeout")
        elif self._last is not None and now - self._last >= LOSS_SECONDS:
            self._restore(self._fallback if self.heartbeat_type == "A" else "lost")
            self._lost = True

    def decode(self, packet, now=None):
        now = time.monotonic() if now is None else now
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
            if self.group_a:
                f["ext"] = group_a(self.telemetry)
        except ValueError as exc:
            self.telemetry = None
            self._streak = 0
            self._error = str(exc)
            raise
        # Maintain the format probe independently of Race.receive, which
        # owns duplicate/late packet rejection and loss statistics for all sources.
        if self._seq is not None:
            step = (f["seq"] - self._seq) & 0xffffffff
            if not step or step >= 0x80000000 or now < self._last:
                self._streak = 0
                self._error = "sequence"
                return f
            if step != 1 or now - self._last > MAX_STEP_SECONDS:
                self._streak = 0
                self._error = "gap"
        self._last, self._seq = now, f["seq"]
        self._lost = False
        self._streak = min(PROBE_FRAMES, self._streak + 1)
        if self._streak == PROBE_FRAMES:
            self._probing = False
            self._error = None
        elif not self._probing:
            self._error = None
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
