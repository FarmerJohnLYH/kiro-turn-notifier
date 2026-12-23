"""CI only. Native Windows GUI, Linux workspace and a loopback-only SSH server."""
import hashlib
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'tests/desktop'))
from run import HERE, REPO, VERSIONS, download, verify

IMAGE = 'https://cdimage.ubuntu.com/ubuntu-base/releases/24.04/release/ubuntu-base-24.04.5-base-amd64.tar.gz'
SHA256 = 'e77b6f10c2590cef872b33ee9f635a0e3fd1f57fb074c0e52b5c7f56147a0c86'
HOST = 'ktn-loopback'


def run(cmd, **kwargs):
    kwargs.setdefault('timeout', 180)
    return subprocess.run(cmd, check=True, **kwargs)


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
        apt-get -qq install -y --no-install-recommends openssh-server ca-certificates curl wget tar gzip             libstdc++6 procps libatomic1 libgssapi-krb5-2 iproute2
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


def test(root, guest, port, editor):
    ide = editor == 'kiro'
    exe = download(editor, root)
    app = next(exe.parent.glob('**/resources/app/out/cli.js'))
    data, ext = root / 'data', root / 'extensions'
    flags = ['--user-data-dir', data, '--extensions-dir', ext]
    cli = [exe, app, *flags]
    env = dict(os.environ, ELECTRON_RUN_AS_NODE='1')
    version = run([*cli, '--version'], env=env, stdout=subprocess.PIPE, text=True).stdout.splitlines()
    print('Windows desktop', version)
    if version[0] != VERSIONS[editor]:
        raise RuntimeError('Unexpected editor')
    pkg = json.loads((REPO / 'extension/package.json').read_bytes())
    vsix = REPO / f"{pkg['publisher']}.{pkg['name']}-{pkg['version']}.vsix"
    extra = [] if ide else ['--install-extension', 'ms-vscode-remote.remote-ssh']
    run([*cli, '--install-extension', vsix, *extra], env=env)
    installed = verify(vsix, ext)
    if not ide:
        # Install the Linux Kiro build with the remote server's own CLI.
        agent = ('https://marketplace.visualstudio.com/_apis/public/gallery/publishers/kiro/'
                 f"vsextensions/kiro-for-vscode/{VERSIONS['kiro']}/vspackage?targetPlatform=linux-x64")
        run([*guest, 'runuser', '-u', 'ktn', '--', 'bash', '-ec', """
            set -o pipefail
            cd "$HOME"
            mkdir -p ".vscode-server/bin/$1"
            curl -fsSL --retry 2 "https://update.code.visualstudio.com/commit:$1/server-linux-x64/stable" |
                tar -xz --strip-components=1 -C ".vscode-server/bin/$1"
            curl -fsSL --retry 2 "$2" -o agent.vsix
            if gzip -t agent.vsix 2>/dev/null; then gzip -dc agent.vsix >kiro.vsix; else mv agent.vsix kiro.vsix; fi
            ".vscode-server/bin/$1/bin/code-server" --extensions-dir "$HOME/.vscode-server/extensions" --install-extension "$HOME/kiro.vsix"
        """, 'install', version[1], agent], timeout=240)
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
        settings = data / 'User/settings.json'
        settings.parent.mkdir(parents=True, exist_ok=True)
        settings.write_text(json.dumps({
            'kiroRemote.sshConfigFile': str(config), 'remote.SSH.configFile': str(config),
            'remote.SSH.remotePlatform': {HOST: 'linux'}, 'remote.SSH.useExecServer': False,
            'remote.SSH.localServerDownload': 'always', 'extensions.autoUpdate': False,
            'telemetry.telemetryLevel': 'off', 'security.workspace.trust.enabled': False,
        }))
        result = root / 'receipt.json'
        target = 'kiro-ssh+config-' + HOST.encode().hex() if ide else 'ssh-remote+' + HOST
        env = dict(os.environ, KIRO_TEST_RESULT=str(result), KIRO_TEST_EXTENSION=str(installed),
                   KIRO_TEST_SSH='1', KIRO_TEST_RESOLVER=target.split('+')[0])
        try:
            run([exe, *flags, '--disable-gpu', '--disable-workspace-trust', '--disable-telemetry',
                 '--skip-welcome', '--skip-release-notes', '--disable-updates',
                 f'--extensionDevelopmentPath={HERE}', f'--extensionTestsPath={HERE / "run.js"}',
                 '--folder-uri', f'vscode-remote://{target}/home/ktn/project'], env=env, timeout=240)
        finally:
            if result.exists():
                print('SSH extension host:', result.read_text(encoding='utf-8'))
        if not json.loads(result.read_bytes()).get('active'):
            raise RuntimeError('Missing SSH activation')
    finally:
        daemon.terminate()


if __name__ == '__main__':
    if sys.platform != 'win32' or os.environ.get('GITHUB_ACTIONS') != 'true':
        raise SystemExit('Only run on a disposable Windows Actions runner')
    sys.stdout.reconfigure(encoding='utf-8')
    distro = 'KtnTest-' + uuid.uuid4().hex
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        root = Path(folder)
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        try:
            test(root, setup_guest(root, distro, port), port, sys.argv[1])
        finally:
            subprocess.run(['wsl.exe', '--unregister', distro], timeout=45)
