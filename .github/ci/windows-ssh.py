"""CI only. Native Windows GUI, Linux workspace and a loopback-only SSH server."""
import hashlib
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
import uuid

from ssh_client import run, test

IMAGE = 'https://cdimage.ubuntu.com/ubuntu-base/releases/24.04/release/ubuntu-base-24.04.5-base-amd64.tar.gz'
SHA256 = 'e77b6f10c2590cef872b33ee9f635a0e3fd1f57fb074c0e52b5c7f56147a0c86'
HOST = 'ktn-loopback'


def setup_guest(root, distro, port):
    image = root / 'ubuntu.tar.gz'
    run(['curl.exe', '-fsSL', '--retry', '2', '-o', image, IMAGE])
    if hashlib.sha256(image.read_bytes()).hexdigest() != SHA256:
        raise RuntimeError('Ubuntu image checksum mismatch')
    # A runner without nested virtualization can still use the WSL1 subsystem.
    for version in ('2', '1'):
        try:
            run(['wsl.exe', '--import', distro, root / ('guest' + version), image, '--version', version])
            break
        except subprocess.CalledProcessError:
            if version == '1':
                raise
    print('Ubuntu guest on WSL' + version)
    guest = ['wsl.exe', '-d', distro, '-u', 'root', '--cd', '/', '--']
    run([*guest, 'bash', '-ec', """
        export DEBIAN_FRONTEND=noninteractive
        printf '#!/bin/sh\nexit 101\n' >/usr/sbin/policy-rc.d
        chmod 755 /usr/sbin/policy-rc.d
        apt-get -qq -o Acquire::Retries=3 update
        apt-get -qq install -y --no-install-recommends openssh-server ca-certificates curl wget tar gzip libstdc++6 procps libatomic1 libgssapi-krb5-2 iproute2
        mkdir -p /run/sshd
        ssh-keygen -A
        useradd -m -s /bin/bash -p '*' ktn
        install -d -m 700 -o ktn -g ktn /home/ktn/.ssh /home/ktn/project
    """], timeout=300)
    key = root / 'test-key'
    run(['ssh-keygen.exe', '-q', '-t', 'ed25519', '-N', '', '-f', key])
    run([*guest, 'bash', '-ec', 'cat >/home/ktn/.ssh/authorized_keys; chown ktn /home/ktn/.ssh/authorized_keys'],
        input=key.with_suffix('.pub').read_bytes())
    hostkey = run([*guest, 'cat', '/etc/ssh/ssh_host_ed25519_key.pub'], stdout=subprocess.PIPE).stdout
    (root / 'known').write_bytes(f'[127.0.0.1]:{port} '.encode() + hostkey)
    (root / 'ssh.conf').write_text(f"""Host {HOST}
    HostName 127.0.0.1
    User ktn
    Port {port}
    IdentityFile "{key.as_posix()}"
    IdentitiesOnly yes
    UserKnownHostsFile "{(root / 'known').as_posix()}"
    StrictHostKeyChecking yes
""")
    return guest


def connect(root, guest, port, editor):
    daemon = subprocess.Popen([*guest, '/usr/sbin/sshd', '-D', '-e', '-f', '/dev/null', '-p', str(port),
                               '-o', 'ListenAddress=127.0.0.1', '-o', 'AllowUsers=ktn',
                               '-o', 'AuthenticationMethods=publickey', '-o', 'PasswordAuthentication=no',
                               '-o', 'AllowAgentForwarding=no', '-o', 'AllowTcpForwarding=local',
                               '-o', 'Subsystem=sftp internal-sftp'])
    try:
        config = root / 'ssh.conf'
        for _ in range(10):
            time.sleep(1)
            if daemon.poll() is not None:
                raise RuntimeError('Guest sshd failed to start')
            if not subprocess.run(['ssh.exe', '-F', config, '-o', 'BatchMode=yes', HOST, 'uname -sr'],
                                  timeout=8).returncode:
                break
        else:
            raise RuntimeError('Guest SSH unavailable')
        test(root, config, HOST, editor)
    finally:
        daemon.terminate()


if __name__ == '__main__':
    if sys.platform != 'win32' or os.environ.get('GITHUB_ACTIONS') != 'true':
        raise SystemExit('Only run on a disposable Windows Actions runner')
    sys.stdout.reconfigure(encoding='utf-8')
    distro = 'KtnTest-' + uuid.uuid4().hex
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        root = Path(folder).resolve()
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        try:
            connect(root, setup_guest(root, distro, port), port, sys.argv[1])
        finally:
            subprocess.run(['wsl.exe', '--unregister', distro], timeout=45)
