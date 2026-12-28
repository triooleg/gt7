"""Local PS5 DDP discovery. Only SRCH, never wakeup, pairing or GT7 traffic."""

from contextlib import ExitStack
import ctypes
import hashlib
import ipaddress
import re
import select
import socket
import struct
import time


_PRIVATE = tuple(map(ipaddress.IPv4Network, ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")))
_REQUEST = b"SRCH * HTTP/1.1\ndevice-discovery-protocol-version:00030010\n\0"
_PORT = 9302
# MIB_IPADDRROW_XP. IPv4 fields are already in network byte order.
_ROW = struct.Struct("<4sI4sIIHH")


def _parse_table(table):
    count, = struct.unpack_from("<I", table)
    result = []
    for i in range(count):
        address, _, mask, _, _, _, flags = _ROW.unpack_from(table, 4 + _ROW.size * i)
        if flags & (0x08 | 0x40 | 0x80):  # disconnected, deleted or transient
            continue
        try:
            iface = ipaddress.IPv4Interface((address, socket.inet_ntoa(mask)))
        except ValueError:
            continue
        net = iface.network
        if (net.prefixlen < 31 and any(net.subnet_of(p) for p in _PRIVATE)
                and iface.ip not in (net.network_address, net.broadcast_address)):
            result.append(iface)
    return sorted(set(result), key=lambda item: (-item.network.prefixlen, int(item.ip)))


def _interfaces():
    # Read IPv4 masks directly from Windows. No subprocess, WMI or admin required.
    get_table = ctypes.WinDLL("iphlpapi.dll", winmode=0x800).GetIpAddrTable
    size = ctypes.c_ulong(0)
    table = None
    for _ in range(3):  # size can change when an adapter connects between calls
        code = get_table(table, ctypes.byref(size), False)
        if code == 0:
            return _parse_table(table.raw)
        if code != 122:  # ERROR_INSUFFICIENT_BUFFER
            break
        table = ctypes.create_string_buffer(size.value)
    raise ctypes.WinError(code)


def _valid(ip, iface, local):
    net = iface.network
    return ip not in local and ip in net and ip not in (net.network_address, net.broadcast_address)


def _device(ip, iface, name="PS5", identity=""):
    return dict(ip=str(ip), bind=str(iface.ip), lan=str(iface.network), name=name, id=identity)


def manual(ip):
    """Check an on-link console address. This cannot prove the console is online."""
    try:
        target = ipaddress.IPv4Address(ip.strip())
    except (AttributeError, ValueError):
        raise ValueError("Введіть IPv4-адресу PS5.") from None
    interfaces = _interfaces()
    local = {iface.ip for iface in interfaces}
    candidates = [iface for iface in interfaces if target in iface.network]
    if candidates and _valid(target, candidates[0], local):
        # UDP connect asks Windows for its preferred local address without sending.
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.connect((str(target), _PORT))
            source = sock.getsockname()[0]
        for iface in candidates:
            if str(iface.ip) == source and _valid(target, iface, local):
                return _device(target, iface)
    raise ValueError("Потрібна адреса PS5 у тій самій домашній підмережі, що й ПК.")


def _response(packet, peer, iface, local):
    ip = ipaddress.IPv4Address(peer)
    if not _valid(ip, iface, local) or len(packet) > 4096:
        return None
    lines = packet.rstrip(b"\0").decode("utf-8", "replace").splitlines()
    if not lines or lines[0].split()[:2] != ["HTTP/1.1", "200"]:
        return None  # includes standby (620)
    fields = {}
    for line in lines[1:]:
        key, sep, value = line.partition(":")
        if sep:
            fields[key.strip().lower()] = value.strip()
    if fields.get("host-type", "").upper() != "PS5":
        return None
    if fields.get("device-discovery-protocol-version") != "00030010":
        return None
    host = fields.get("host-id", "").replace(":", "").lower()
    if not re.fullmatch("[0-9a-f]{12}", host):
        return None
    # Stable across DHCP changes. A selection hint only, never authentication.
    identity = hashlib.sha256(host.encode("ascii")).hexdigest()
    name = "".join(c for c in fields.get("host-name", "") if c.isprintable())
    return _device(ip, iface, name[:64] or "PS5", identity)


def discover():
    """Return ready consoles on local IPv4 subnets. Call off the GUI thread."""
    interfaces = _interfaces()
    local = {iface.ip for iface in interfaces}
    listeners, found = {}, {}
    with ExitStack() as stack:
        for iface in interfaces:
            sock = stack.enter_context(socket.socket(socket.AF_INET, socket.SOCK_DGRAM))
            try:
                sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
                sock.setsockopt(socket.IPPROTO_IP, socket.IP_TTL, 1)
                for port in range(9303, 9320):
                    try:
                        sock.bind((str(iface.ip), port))
                        break
                    except OSError:
                        continue
                else:
                    sock.bind((str(iface.ip), 0))
                sock.setblocking(False)
                listeners[sock] = iface
            except OSError:
                continue  # adapter removed, try others
        if not listeners:
            return []
        for _ in range(2):
            for sock, iface in listeners.items():
                try:
                    sock.sendto(_REQUEST, (str(iface.network.broadcast_address), _PORT))
                except OSError:
                    continue
            end = time.monotonic() + 0.8
            while (remaining := end - time.monotonic()) > 0:
                ready, _, _ = select.select(list(listeners), [], [], remaining)
                if not ready:
                    break
                for sock in ready:
                    try:
                        packet, (peer, _) = sock.recvfrom(4097)
                    except OSError:
                        continue
                    item = _response(packet, peer, listeners[sock], local)
                    if item:
                        found[item["id"]] = item
    return sorted(found.values(), key=lambda item: (item["name"], item["id"]))
