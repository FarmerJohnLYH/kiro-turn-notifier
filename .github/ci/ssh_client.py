"""Exercise native desktop editors with a scratch Ubuntu guest."""
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'tests/desktop'))
from run import HERE, REPO, VERSIONS, download, verify


def run(cmd, **kwargs):
    kwargs.setdefault('timeout', 180)
    return subprocess.run(cmd, check=True, **kwargs)


def test(root, config, host, editor):
    ssh = ['ssh', '-F', config, '-o', 'BatchMode=yes', host]
    run([*ssh, 'uname -sr'], timeout=12)
    project = run([*ssh, 'mkdir -p ~/project && realpath ~/project'],
                  stdout=subprocess.PIPE, text=True, timeout=12).stdout.strip()
    if not project.startswith('/home/') or not project.endswith('/project'):
        raise RuntimeError('Unexpected scratch project path')
    # Nested virtualization on hosted Intel Macs can be substantially slower.
    guest_timeout = 540 if sys.platform == 'darwin' else 300
    ide = editor == 'kiro'
    exe = download(editor, root)
    app = (exe.parent.parent / 'Resources/app/out/cli.js' if sys.platform == 'darwin'
           else next(exe.parent.glob('**/resources/app/out/cli.js')))
    # A directory named data beside a Windows executable enables portable mode.
    data, ext = root / 'user-profile', root / 'extensions'
    flags = ['--user-data-dir', data, '--extensions-dir', ext]
    cli = [exe, app, *flags]
    env = dict(os.environ, ELECTRON_RUN_AS_NODE='1')
    version = run([*cli, '--version'], env=env, stdout=subprocess.PIPE, text=True).stdout.splitlines()
    print(sys.platform, 'desktop', version)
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
        run([*ssh, shlex.join(['bash', '-se', '--', version[1], agent])], input="""
            set -o pipefail
            cd "$HOME"
            mkdir -p ".vscode-server/bin/$1"
            curl -fsSL --retry 2 "https://update.code.visualstudio.com/commit:$1/server-linux-x64/stable" |
                tar -xz --strip-components=1 -C ".vscode-server/bin/$1"
            curl -fsSL --retry 2 "$2" -o agent.vsix
            if gzip -t agent.vsix 2>/dev/null; then gzip -dc agent.vsix >kiro.vsix; else mv agent.vsix kiro.vsix; fi
            ".vscode-server/bin/$1/bin/code-server" --extensions-dir "$HOME/.vscode-server/extensions" --install-extension "$HOME/kiro.vsix"
        """.encode(), timeout=guest_timeout)
    settings = data / 'User/settings.json'
    settings.parent.mkdir(parents=True, exist_ok=True)
    settings.write_text(json.dumps({
        'kiroRemote.sshConfigFile': config.as_posix(), 'remote.SSH.configFile': config.as_posix(),
        'remote.SSH.remotePlatform': {host: 'linux'}, 'remote.SSH.useExecServer': False,
        'remote.SSH.localServerDownload': 'always', 'extensions.autoUpdate': False,
        'telemetry.telemetryLevel': 'off', 'security.workspace.trust.enabled': False,
    }))
    result = root / 'receipt.json'
    target = 'kiro-ssh+config-' + host.encode().hex() if ide else 'ssh-remote+' + host
    env = dict(os.environ, KIRO_TEST_RESULT=str(result), KIRO_TEST_EXTENSION=str(installed),
               KIRO_TEST_SSH='1', KIRO_TEST_RESOLVER=target.split('+')[0])
    try:
        run([exe, *flags, '--disable-gpu', '--disable-workspace-trust', '--disable-telemetry',
             '--skip-welcome', '--skip-release-notes', '--disable-updates',
             f'--extensionDevelopmentPath={HERE}', f'--extensionTestsPath={HERE / "run.js"}',
             '--folder-uri', f'vscode-remote://{target}{project}'], env=env, timeout=guest_timeout)
    finally:
        if result.exists():
            print('SSH extension host:', result.read_text(encoding='utf-8'))
        if not result.exists() or not json.loads(result.read_bytes()).get('active'):
            # Report only connection errors in the isolated, credential-free profile.
            for log in sorted(data.glob('logs/**/*.log')):
                matches = [line for line in log.read_text(errors='replace').splitlines()
                           if any(k in line.lower() for k in ('resolver error', 'ssh exited',
                                  'failed to connect', 'failed to resolve', 'error resolving',
                                  'connection failed', 'permission denied', 'connection refused',
                                  'could not resolve', 'bad configuration', 'remoteauthorityresolvererror'))
                           and not any(k in line.lower() for k in ('token', 'secret', 'password'))]
                if matches:
                    print(log.name, [line[:240] for line in matches[-3:]])
    if not json.loads(result.read_bytes()).get('active'):
        raise RuntimeError('Missing SSH activation')


if __name__ == '__main__':
    if sys.platform != 'darwin' or os.environ.get('GITHUB_ACTIONS') != 'true':
        raise SystemExit('Requires the disposable Intel Mac CI machine')
    sys.stdout.reconfigure(encoding='utf-8')
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        test(Path(folder), Path.home() / '.lima/ktn/ssh.config', 'lima-ktn', sys.argv[1])
