"""Monotonic format negotiation shared by the native bridge and the desktop."""
import math
import os


PREFERENCE = ("C", "~", "B", "A")
VERIFIED = ("A",)  # Only allow hardware-confirmed variants in Auto.
PROBE_FRAMES = 10
PROBE_SECONDS = 2.0
MAX_STEP_SECONDS = .18
LOSS_SECONDS = .75


class FormatSelector:
    def __init__(self, mode, supported, verified=VERIFIED):
        try:
            timeout = float(os.getenv("GT7_PROBE_SECONDS", PROBE_SECONDS))
        except ValueError:
            timeout = PROBE_SECONDS
        self.probe_seconds = timeout if math.isfinite(timeout) and .5 <= timeout <= 10 else PROBE_SECONDS
        mode = mode.strip().upper()
        self.requested = "Auto" if mode == "AUTO" else mode
        self.generation = 0
        self._fallback = None
        self._remaining = []
        if self.requested == "Auto":
            candidates = [m for m in PREFERENCE if m in supported and m in verified]
            first, *self._remaining = candidates or ["A"]
            self._select(first, True)
        elif mode in supported:
            self._select(mode, mode != "A")
        else:
            self._fallback = "unsupported"
            self._select("A", False)

    def _select(self, mode, probing):
        self.heartbeat_type = mode
        self.heartbeat = mode.encode("ascii")
        self._probing = probing
        self._started = self._last = self._seq = self._error = None
        self._streak = 0
        self._lost = False

    def status(self):
        if self._lost:
            state = "lost"
        elif self._fallback and not self._probing:
            state = "unsupported" if self._fallback == "unsupported" else "fallback"
        elif self._probing:
            state = "probing"
        else:
            state = "ready" if self._last is not None else "waiting"
        return dict(requested=self.requested, selected=self.heartbeat_type,
                    actual=self.heartbeat_type if self._last is not None else None,
                    status=state, reason="lost" if self._lost else self._fallback or self._error,
                    streak=self._streak)

    def _restore(self, reason, *, try_next=False):
        self.generation += 1
        self._fallback = reason
        if try_next and self._remaining:
            mode, *self._remaining = self._remaining
            self._select(mode, mode != "A")
        else:
            self._remaining = []
            self._select("A", False)

    def tick(self, now, racing=False):
        """Use the receiver's monotonic clock, including during UDP silence."""
        if self._probing:
            if self._started is None:
                if racing:
                    self._restore("racing")
                    return
                self._started = now
            if now - self._started >= self.probe_seconds:
                self._restore(self._error or "timeout", try_next=not racing)
        elif self._last is not None and now - self._last >= LOSS_SECONDS:
            self._restore(self._fallback if self.heartbeat_type == "A" else "lost")
            self._lost = True

    def invalid(self, reason):
        self._streak = 0
        self._error = reason

    def observe(self, seq, now):
        # Maintain the format probe independently of Race.receive, which
        # owns duplicate/late packet rejection and loss statistics for all sources.
        if self._seq is not None:
            step = (seq - self._seq) & 0xffffffff
            if not step or step >= 0x80000000 or now < self._last:
                self._streak = 0
                self._error = "sequence"
                return
            if step != 1 or now - self._last > MAX_STEP_SECONDS:
                self._streak = 0
                self._error = "gap"
        self._last, self._seq = now, seq
        self._lost = False
        self._streak = min(PROBE_FRAMES, self._streak + 1)
        if self._streak == PROBE_FRAMES:
            self._probing = False
            self._error = None
        elif not self._probing:
            self._error = None
