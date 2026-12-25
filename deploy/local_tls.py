"""Create an optional LAN certificate for the single GT7 host. Run on the host."""
import datetime, ipaddress, os
from pathlib import Path
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization as ser
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID, ExtendedKeyUsageOID

os.umask(0o077)
cfg = dict(line.split("=", 1) for line in Path(".env").read_text().splitlines() if "=" in line)
ip = ipaddress.IPv4Address(cfg["HTTP_BIND"])
if not ip.is_private:
    raise ValueError("LAN IP required")
directory = Path("data/tls")
directory.mkdir(exist_ok=False)
now = datetime.datetime.now(datetime.timezone.utc)
root = ec.generate_private_key(ec.SECP256R1())
leaf = ec.generate_private_key(ec.SECP256R1())
issuer = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, f"Homecat 80 LAN {ip}")])

def certificate(public_key, name, ca):
    return (x509.CertificateBuilder().subject_name(name).issuer_name(issuer)
        .public_key(public_key).serial_number(x509.random_serial_number())
        .not_valid_before(now-datetime.timedelta(days=1))
        .not_valid_after(now+datetime.timedelta(days=365 if ca else 364))
        .add_extension(x509.BasicConstraints(ca, 0 if ca else None), critical=True)
        .add_extension(x509.SubjectKeyIdentifier.from_public_key(public_key), False)
        .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(root.public_key()), False)
        .add_extension(x509.KeyUsage(not ca, False, False, False, False, ca, ca, False, False), True))

ca = (certificate(root.public_key(), issuer, True)
    .add_extension(x509.NameConstraints([x509.IPAddress(ipaddress.ip_network(str(ip)+"/32"))], None), True)
    .sign(root, hashes.SHA256()))
server = (certificate(leaf.public_key(), x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, str(ip))]), False)
    .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ip)]), False)
    .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), False)
    .sign(root, hashes.SHA256()))
# Only the endpoint key is persisted. No signing key is exported.
(directory/"Homecat80.crt").write_bytes(ca.public_bytes(ser.Encoding.DER))
(directory/"server.key").write_bytes(leaf.private_bytes(ser.Encoding.PEM, ser.PrivateFormat.PKCS8, ser.NoEncryption()))
(directory/"server.pem").write_bytes(server.public_bytes(ser.Encoding.PEM))
print("Cert SHA256",ca.fingerprint(hashes.SHA256()).hex())
