"""Ubuntu CI smoke test. Run under xvfb-run with openssh-server installed."""
import argparse
import json
import os
from pathlib import Path
import pwd
import socket
import subprocess
import tempfile
import time

from run import HERE, REPO, VERSIONS, download, install_agent, verify

HOST = "ktn-loopback"


def configure(root):
    user = pwd.getpwuid(os.getuid()).pw_name
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    for name in ("host", "client"):
        subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", root / name],
                       check=True, timeout=10)
    (root / "known").write_text(f"[127.0.0.1]:{port} " + (root / "host.pub").read_text())
    (root / "authorized").write_text('from="127.0.0.1" ' + (root / "client.pub").read_text())
    (root / "sshd.conf").write_text(f"""ListenAddress 127.0.0.1
Port {port}
HostKey {root}/host
PidFile {root}/pid
AllowUsers {user}
AuthorizedKeysFile {root}/authorized
AuthenticationMethods publickey
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
AllowTcpForwarding local
PermitOpen 127.0.0.1:* localhost:*
AllowAgentForwarding no
X11Forwarding no
SetEnv HOME={root}/remote
Subsystem sftp internal-sftp
""")
    config = root / "ssh.conf"
    config.write_text(f"""Host {HOST}
    HostName 127.0.0.1
    User {user}
    Port {port}
    IdentityFile {root}/client
    IdentityAgent none
    IdentitiesOnly yes
    UserKnownHostsFile {root}/known
    StrictHostKeyChecking yes
    BatchMode yes
    ConnectTimeout 5
""")
    return config


def launch(root, args):
    exe = args.binary.resolve() if args.binary else download("vscode", root)
    app = exe.parent / "resources/app"
    product = json.loads((app / "product.json").read_text())
    data, ext, remote = root / "data", root / "extensions", root / "remote"
    project = remote / "project"
    project.mkdir(parents=True)
    (root / "home").mkdir()
    env = dict(os.environ, HOME=str(root / "home"))
    for key in ("ELECTRON_RUN_AS_NODE", "VSCODE_IPC_HOOK_CLI", "SSH_AUTH_SOCK"):
        env.pop(key, None)
    cli_env = dict(env, ELECTRON_RUN_AS_NODE="1")
    options = ["--user-data-dir", data, "--extensions-dir", ext]
    cli = [exe, app / "out/cli.js", *options]
    version = subprocess.check_output([*cli, "--version"], env=cli_env, timeout=30, text=True)
    if version.splitlines()[0] != VERSIONS["vscode"]:
        raise RuntimeError("Unexpected VS Code version")
    subprocess.run([*cli, "--install-extension", args.vsix.resolve(), "--install-extension",
                    "ms-vscode-remote.remote-ssh"], env=cli_env, check=True, timeout=180)
    installed = verify(args.vsix, ext)
    # Remote SSH appends the product's server folder to serverInstallPath.
    server = remote / product["serverDataFolderName"]
    install_agent(root, [exe, app / "out/cli.js", "--user-data-dir", root / "agent-data",
                         "--extensions-dir", server / "extensions"], cli_env)
    config = configure(root)
    settings = data / "User/settings.json"
    settings.parent.mkdir(parents=True, exist_ok=True)
    settings.write_text(json.dumps({
        "remote.SSH.configFile": str(config), "remote.SSH.remotePlatform": {HOST: "linux"},
        "remote.SSH.serverInstallPath": {HOST: str(remote)}, "remote.SSH.useExecServer": False,
        "remote.SSH.localServerDownload": "always", "extensions.autoUpdate": False,
        "telemetry.telemetryLevel": "off", "security.workspace.trust.enabled": False,
    }))
    result = root / "result.json"
    env.update(KIRO_TEST_RESULT=str(result), KIRO_TEST_EXTENSION=str(installed), KIRO_TEST_SSH="1")
    daemon = subprocess.Popen(["/usr/sbin/sshd", "-D", "-e", "-f", root / "sshd.conf"],
                              stderr=subprocess.DEVNULL)
    try:
        for _ in range(20):
            if daemon.poll() is not None:
                raise RuntimeError("Loopback sshd failed to start. Check /run/sshd and openssh-server.")
            if not subprocess.run(["ssh", "-F", config, HOST, "true"], timeout=8,
                                  stderr=subprocess.DEVNULL).returncode:
                break
            time.sleep(.25)
        else:
            raise RuntimeError("Failed loopback SSH public key or host key check")
        print("Loopback SSH ready. Starting VS Code", VERSIONS["vscode"], flush=True)
        subprocess.run([exe, *options, "--disable-gpu", "--no-sandbox", "--disable-telemetry",
                        "--skip-welcome", "--skip-release-notes", "--disable-updates",
                        "--disable-workspace-trust", f"--extensionDevelopmentPath={HERE}",
                        f"--extensionTestsPath={HERE / 'run.js'}", "--folder-uri",
                        f"vscode-remote://ssh-remote+{HOST}{project}"], env=env,
                       timeout=240, check=True)
        print("SSH extension host:", result.read_text(), flush=True)
    except Exception:
        print("SSH diagnostics:", {"sshd_exit": daemon.poll(), "result": result.exists(),
              "server_bin": (server / "bin").exists(), "server_logs": (server / "data/logs").exists(),
              "local_host_logs": any(data.glob("logs/*/window*/exthost"))}, flush=True)
        raise
    finally:
        daemon.terminate()
        daemon.wait(timeout=10)


if __name__ == "__main__":
    release = json.loads((REPO / "extension/package.json").read_text())
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--vsix", type=Path, default=REPO / (
        f"{release['publisher']}.{release['name']}-{release['version']}.vsix"))
    parser.add_argument("--binary", type=Path)
    with tempfile.TemporaryDirectory(prefix="ktn-ssh-", dir=Path.home(), ignore_cleanup_errors=True) as folder:
        launch(Path(folder).resolve(), parser.parse_args())
