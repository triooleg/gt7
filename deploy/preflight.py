"""Validate the local Compose owner and LAN before installing or restarting."""
import ipaddress
import json
import os
from pathlib import Path
import re
import subprocess
import sys

PRIVATE = tuple(map(ipaddress.ip_network, ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")))
FOREIGN = "Знайдено іншу інсталяцію homecat80. Відкрийте початкову папку сервера."


def output(*args):
    return subprocess.check_output(args, text=True).strip()


def owner(container, root):
    labels = container["Config"]["Labels"]
    if (labels.get("com.docker.compose.service") != "engineer"
            or labels.get("com.docker.compose.project.working_dir") != str(root)
            or labels.get("com.docker.compose.oneoff", "").lower() == "true"):
        raise ValueError(FOREIGN)
    actual = {v["Destination"]: (v["Source"], v["RW"]) for v in container["Mounts"] if v["Type"] == "bind"}
    expected = {"/app": (str(root / "src"), False), "/model": (str(root / "model"), False),
                "/data": (str(root / "data"), True)}
    if actual != expected or container["HostConfig"]["NetworkMode"] != "host":
        raise ValueError(FOREIGN)
    return "running" if container["State"]["Running"] else "stopped"


def local_project():
    if any(os.getenv(k) for k in ("DOCKER_HOST", "COMPOSE_FILE", "COMPOSE_PROJECT_NAME", "COMPOSE_ENV_FILES")):
        raise ValueError("Перевірте DOCKER_HOST і змінні COMPOSE. Потрібен локальний Docker Engine.")
    if output("docker", "context", "inspect", "--format", "{{.Endpoints.docker.Host}}") != "unix:///var/run/docker.sock":
        raise ValueError("Потрібен локальний Docker Engine у цій Ubuntu.")
    version = re.match(r"^v?(\d+)\.(\d+)", output("docker", "compose", "version", "--short"))
    if not version or tuple(map(int, version.groups())) < (2, 17):
        raise ValueError("Оновіть Docker Compose до версії 2.17 або новішої.")
    for name in (".env", "src", "model", "data"):
        if Path(name).is_symlink():
            raise ValueError(f"Символічне посилання {name} може вказувати на інший сервер.")
    ids = output("docker", "ps", "-aq", "--filter", "label=com.docker.compose.project=homecat80").split()
    if not ids:
        return "new"
    if len(ids) != 1 or not Path(".env").is_file() or not Path("src/server.py").is_file():
        raise ValueError(FOREIGN)
    return owner(json.loads(output("docker", "inspect", ids[0]))[0], Path.cwd())


def network(address, port):
    try:
        target = ipaddress.IPv4Address(address)
    except ipaddress.AddressValueError:
        raise ValueError("Введіть IPv4 консолі без пробілів.")
    if not any(target in block for block in PRIVATE):
        raise ValueError("Потрібна домашня IPv4-адреса PS5.")
    if not port.isdecimal() or not 1024 <= int(port) < 65535:
        raise ValueError("Виберіть порт від 1024 до 65534.")
    route = json.loads(output("ip", "-j", "-4", "route", "get", address))[0]
    if route.get("type", "unicast") == "unicast" and not route.get("gateway"):
        for card in json.loads(output("ip", "-j", "-4", "addr", "show", "dev", route["dev"])):
            for item in card["addr_info"]:
                if item["local"] != route.get("prefsrc"):
                    continue
                iface = ipaddress.IPv4Interface(f'{item["local"]}/{item["prefixlen"]}')
                subnet = iface.network
                if (target in subnet and target not in (iface.ip, subnet.network_address, subnet.broadcast_address)
                        and any(subnet.subnet_of(block) for block in PRIVATE)):
                    return str(iface.ip), str(subnet)
    raise ValueError("Перевірте IP консолі. PS5 має бути в тій самій підмережі, що й сервер.")


def check_ports(port):
    for line in output("ss", "-lntuH").splitlines():
        fields = line.split()
        protocol = fields[0]
        number = int(fields[4].rsplit(":", 1)[1])
        if (protocol == "udp" and number == 33740) or (protocol == "tcp" and number in (port, port + 1)):
            raise ValueError(f"Порт {protocol.upper()} {number} уже зайнято. Перевірте інші сервери.")


def main(args):
    status = local_project()
    if not args:
        print(status)
    elif args == ["start"]:
        if status == "new":
            raise ValueError("Спочатку встановіть сервер.")
        if status == "stopped":
            check_ports(int(next(line.split("=")[1] for line in Path(".env").read_text().splitlines()
                                 if line.startswith("HTTP_PORT="))))
    else:
        address, port = args
        bind, subnet = network(address, port)
        if status != "running":
            check_ports(int(port))
        print(bind, subnet)


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except (ValueError, OSError, IndexError, KeyError, StopIteration, subprocess.CalledProcessError) as error:
        sys.exit(str(error) if type(error) is ValueError else
                 "Перевірте Docker, права доступу, конфігурацію і мережу сервера.")
