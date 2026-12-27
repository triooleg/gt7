"""Provision this project's isolated Discord relay before starting engineer."""
import argparse
import ipaddress
import os
from pathlib import Path
import re
import secrets

def private(path, value):
    tmp = path.with_name('.setup-' + secrets.token_hex(8))
    try:
        tmp.write_bytes(value)
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)

def key(path):
    if not path.exists():
        private(path, secrets.token_hex(32).encode())
    value = path.read_bytes().strip()
    if not re.fullmatch(b'[0-9a-f]{64}', value):
        raise ValueError('Invalid existing relay key')
    return value

def setup(root, channel):
    if not re.fullmatch(r'[0-9]{15,22}', channel):
        raise ValueError('Voice channel ID required')
    os.umask(0o077)
    data = root / 'data'
    env = dict(line.split('=', 1) for line in (root / '.env').read_text().splitlines()
               if '=' in line and not line.startswith('#'))
    host = ipaddress.IPv4Address(env['HTTP_BIND'])
    if not host.is_private or host.is_unspecified:
        raise ValueError('Use the LAN address of engineer')
    port = int(env.get('HTTP_PORT', '8787')) + 1
    bot = root / 'discord-bot'
    relay = bot / 'relay'
    files = bot / 'secrets'
    for folder in (relay, files):
        folder.mkdir(exist_ok=True, mode=0o700)
    for name in ('root.pem', 'server.pem'):
        private(relay / name, (data / 'tls' / name).read_bytes())
    private(relay / 'engineer', key(data / 'discord-relay.key'))
    private(relay / 'relay', key(files / 'relay'))
    private(relay / 'origin', f'https://{host}:{port}'.encode())
    private(files / 'channel', channel.encode())

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('channel')
    setup(Path(__file__).resolve().parents[1], parser.parse_args().channel)
