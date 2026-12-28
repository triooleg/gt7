"""PS5 discovery regression tests, without any network traffic."""

from ipaddress import IPv4Interface
from socket import inet_aton
import struct
import unittest
from unittest.mock import MagicMock, patch

from windows import discovery as ddp


IFACE = IPv4Interface("192.168.1.6/24")
PEER = "192.168.1.73"
REPLY = (b"HTTP/1.1 200 OK\nHost-Type:PS5\nhost-name:Test Console\n"
         b"device-discovery-protocol-version:00030010\nhost-id:112233445566\n\0")


class DiscoveryTests(unittest.TestCase):
    def test_windows_interfaces(self):
        rows = [(IFACE, 1), (IFACE, 4), (IPv4Interface("10.1.2.3/16"), 8),
                (IPv4Interface("127.0.0.1/8"), 1), (IPv4Interface("172.20.4.2/24"), 64),
                (IPv4Interface("172.20.4.3/24"), 128), (IPv4Interface("172.20.4.4/31"), 1),
                (IPv4Interface("8.8.8.8/24"), 1), (IPv4Interface("192.168.1.8/8"), 1)]
        table = struct.pack("<I", len(rows))
        for index, (address, flags) in enumerate(rows):
            table += struct.pack("<4sI4sIIHH", inet_aton(str(address.ip)), index,
                                 inet_aton(str(address.netmask)), 0, 0, 0, flags)
        self.assertEqual(ddp._parse_table(table), [IFACE])

    @patch.object(ddp, "_interfaces", return_value=[IFACE])
    @patch.object(ddp.socket, "socket")
    def test_manual(self, factory, _):
        for address in ("", None, "localhost", "8.8.8.8", "::1", "192.168.1.6", "192.168.1.255",
                        "192.168.1.0", "192.168.2.7", "192.168.1.1/24", "192.168.1.01"):
            with self.subTest(address=address), self.assertRaises(ValueError):
                ddp.manual(address)
        factory.assert_not_called()
        sock = factory.return_value.__enter__.return_value
        sock.getsockname.return_value = (str(IFACE.ip), 50000)
        self.assertEqual(ddp.manual(PEER), dict(ip=PEER, bind=str(IFACE.ip),
                                              lan=str(IFACE.network), name="PS5", id=""))
        sock.sendto.assert_not_called()
        sock.getsockname.return_value = ("10.0.0.1", 50000)
        with self.assertRaises(ValueError):
            ddp.manual(PEER)

    def test_identity_preserved_when_dhcp_changes(self):
        first = ddp._response(REPLY, PEER, IFACE, {IFACE.ip})
        changed = REPLY.replace(b"Test Console", b"PS5").replace(b"112233445566", b"11:22:33:44:55:66")
        second = ddp._response(changed.replace(b"\n", b"\r\n"), "192.168.1.75", IFACE, {IFACE.ip})
        self.assertEqual(first["id"], second["id"])
        self.assertNotEqual(first["id"], "112233445566")
        self.assertNotEqual(first["ip"], second["ip"])
        self.assertNotEqual(first["name"], second["name"])

    def test_no_standby_or_foreign_packets(self):
        for packet in (b"", b"\0", REPLY.replace(b"200", b"620"), REPLY.replace(b"PS5", b"PS4"),
                       REPLY.replace(b"00030010", b"00020020"), REPLY.replace(b"host-id", b"other"),
                       REPLY.replace(b"112233445566", b"bad"), REPLY * 100):
            self.assertIsNone(ddp._response(packet, PEER, IFACE, {IFACE.ip}))
        for peer in ("192.168.1.0", "192.168.1.255", "192.168.1.6", "192.168.2.73", "8.8.8.8"):
            self.assertIsNone(ddp._response(REPLY, peer, IFACE, {IFACE.ip}))

    @patch.object(ddp, "_interfaces", return_value=[IFACE])
    @patch.object(ddp.socket, "socket")
    @patch.object(ddp.select, "select")
    def test_only_ddp_broadcast_and_duplicate_filtering(self, wait, factory, _):
        sock = MagicMock()
        factory.return_value.__enter__.return_value = sock
        sock.bind.side_effect = [OSError(), None]
        ready, idle = ([sock], [], []), ([], [], [])
        wait.side_effect = [ready, ready, idle, ready, idle]
        sock.recvfrom.side_effect = [(REPLY, (PEER, 9302)),
                                    (REPLY.replace(b"112233445566", b"FFEEDDCCBBAA"), ("192.168.1.74", 9302)),
                                    (REPLY, (PEER, 9302))]
        result = ddp.discover()
        self.assertEqual({item["ip"] for item in result}, {PEER, "192.168.1.74"})
        self.assertEqual(sock.sendto.call_count, 2)
        for call in sock.sendto.call_args_list:
            data, target = call.args
            self.assertEqual(data, b"SRCH * HTTP/1.1\ndevice-discovery-protocol-version:00030010\n\0")
            self.assertEqual(target, ("192.168.1.255", 9302))
        self.assertEqual(sock.bind.call_args.args, ((str(IFACE.ip), 9304),))


if __name__ == "__main__":
    unittest.main()
