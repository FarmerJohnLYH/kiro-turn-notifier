"""Install the release VSIX in a disposable desktop profile, then test it in the editor."""
import argparse
import json
import gzip
import hashlib
import shutil
import os
from pathlib import Path
import platform
import plistlib
import subprocess
import sys
import tempfile
import zipfile

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
VERSIONS = {"vscode": "1.151.1", "kiro": "1.7.76"}


def download(editor, root):
    version = VERSIONS[editor]
    system = {"linux": "linux", "darwin": "darwin", "win32": "win32"}[sys.platform]
    arch = "arm64" if platform.machine().lower() in ("arm64", "aarch64") else "x64"
    target = f"{system}-{arch}"
    suffix = "tar.gz" if system == "linux" else "zip"
    if editor == "kiro":
        subdir = "tar/" if system == "linux" else ""
        url = (f"https://prod.download.desktop.kiro.dev/releases/stable/{target}/signed/"
               f"{version}/{subdir}kiro-ide-{version}-stable-{target}.{suffix}")
    else:
        if system == "win32":
            target += "-archive"
        elif target == "darwin-x64":
            target = "darwin"
        url = f"https://update.code.visualstudio.com/{version}/{target}/stable"
    print("Downloading", url, flush=True)
    archive = root / ("editor." + suffix)
    subprocess.run(["curl", "-fsSL", "--retry", "2", "--max-time", "240",
                    "-o", archive, url], check=True, timeout=360)
    if system == "darwin":
        subprocess.run(["ditto", "-x", "-k", archive, root], check=True, timeout=120)
        contents = next(root.glob("*.app/Contents"))
        with (contents / "Info.plist").open("rb") as manifest:
            return contents / "MacOS" / plistlib.load(manifest)["CFBundleExecutable"]
    if system == "win32":
        with zipfile.ZipFile(archive) as payload:
            payload.extractall(root)
        return root / ("Kiro.exe" if editor == "kiro" else "Code.exe")
    subprocess.run(["tar", "-xf", archive, "-C", root], check=True, timeout=120)
    return root / ("Kiro/kiro" if editor == "kiro" else f"VSCode-linux-{arch}/code")


def verify(vsix, extensions):
    with zipfile.ZipFile(vsix) as package:
        manifest = json.loads(package.read("extension/package.json"))
        identity = f"{manifest['publisher']}.{manifest['name']}".lower()
        installed = extensions / f"{identity}-{manifest['version']}"
        count = 0
        for item in package.infolist():
            if item.is_dir() or not item.filename.startswith("extension/"):
                continue
            rel = item.filename[len("extension/"):]
            actual = (installed / rel).read_bytes()
            expected = package.read(item)
            if rel == "package.json":
                # The editor reformats the manifest and records installation metadata.
                actual = json.loads(actual)
                actual.pop("__metadata", None)
                expected = manifest
            if actual != expected:
                raise RuntimeError(f"Installed VSIX differs at {rel}")
            count += 1
        print(f"Verified {installed.name}, {count} packaged files", flush=True)
        return installed


def install_agent(root, command, env):
    # The VSIX served by Marketplace can have a second gzip wrapper.
    arch = "arm64" if platform.machine().lower() in ("arm64", "aarch64") else "x64"
    target = f"{sys.platform}-{arch}"
    agent = root / "kiro.vsix"
    url = ("https://marketplace.visualstudio.com/_apis/public/gallery/publishers/kiro/"
           f"vsextensions/kiro-for-vscode/{VERSIONS['kiro']}/vspackage?targetPlatform={target}")
    subprocess.run(["curl", "-fsSL", "--retry", "2", "--max-time", "150",
                    "-o", agent, url], check=True, timeout=210)
    if not zipfile.is_zipfile(agent):
        with gzip.open(agent, "rb") as src, (root / "unwrapped.vsix").open("wb") as dst:
            shutil.copyfileobj(src, dst)
        agent = root / "unwrapped.vsix"
    with zipfile.ZipFile(agent) as package:
        manifest = package.read("extension.vsixmanifest").decode()
        if f'TargetPlatform="{target}"' not in manifest:
            raise RuntimeError("Wrong Kiro architecture")
        code = package.read("extension/dist/extension.js")
        print("Kiro for VS Code", target, hashlib.sha256(code).hexdigest(), flush=True)
    subprocess.run([*command, "--install-extension", agent], env=env, timeout=90, check=True)


def smoke(args, root):
    exe = args.binary.resolve() if args.binary else download(args.editor, root)
    if sys.platform == "darwin":
        cli = exe.parent.parent / "Resources/app/out/cli.js"
    else:
        cli = next(exe.parent.glob("**/resources/app/out/cli.js"))
    ext, data, workspace = root / "extensions", root / "data", root / "project"
    workspace.mkdir()
    options = ["--user-data-dir", data, "--extensions-dir", ext]
    env = os.environ.copy()
    env.pop("ELECTRON_RUN_AS_NODE", None)
    env.pop("VSCODE_IPC_HOOK_CLI", None)
    cli_env = dict(env, ELECTRON_RUN_AS_NODE="1")
    version = subprocess.check_output([exe, cli, *options, "--version"],
                                      env=cli_env, timeout=30, text=True).splitlines()
    print("Editor:", " ".join(version), flush=True)
    if not version or version[0].strip() != VERSIONS[args.editor]:
        raise RuntimeError("Unexpected desktop version")
    subprocess.run([exe, cli, *options, "--install-extension", args.vsix.resolve()],
                   env=cli_env, timeout=90, check=True)
    installed = verify(args.vsix, ext)
    if args.editor == "vscode" and not args.cli_only:
        install_agent(root, [exe, cli, *options], cli_env)
    # Windows GUI executables can hang when the Node test runner spawns
    # child processes. Use the native Node runner there before testing the GUI.
    shutil.copytree(installed, root / "extension")
    tests = root / "tests"
    tests.mkdir()
    suite = sorted((HERE.parent).glob("*.test.cjs"))
    for test in suite:
        shutil.copy(test, tests)
    runtime = "node" if sys.platform == "win32" else exe
    subprocess.run([runtime, "--test", *[tests / test.name for test in suite]], env=cli_env,
                   cwd=root, timeout=120, check=True)
    if args.cli_only:
        return
    result = root / "activation.json"
    env["KIRO_TEST_RESULT"] = str(result)
    env["KIRO_TEST_EXTENSION"] = str(installed)
    flags = ["--disable-gpu", "--disable-telemetry", "--disable-updates",
             "--disable-workspace-trust", "--skip-welcome", "--skip-release-notes",
             f"--extensionDevelopmentPath={HERE}", f"--extensionTestsPath={HERE / 'run.js'}"]
    if sys.platform == "linux":
        flags.append("--no-sandbox")
    try:
        subprocess.run([exe, *options, *flags, workspace], env=env, check=True, timeout=120)
    finally:
        if result.exists():
            print("Host receipt:", result.read_text(encoding="utf-8"), flush=True)
    # A successful launcher exit alone does not mean that the extension host ran.
    if not json.loads(result.read_text(encoding="utf-8")).get("active"):
        raise RuntimeError("Notifier activation failed")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("editor", choices=VERSIONS)
    parser.add_argument("--binary", type=Path, help="Existing GUI executable")
    parser.add_argument("--cli-only", action="store_true")
    release = json.loads((REPO / "extension/package.json").read_text(encoding="utf-8"))
    parser.add_argument("--vsix", type=Path, default=REPO / (
        f"{release['publisher']}.{release['name']}-{release['version']}.vsix"))
    with tempfile.TemporaryDirectory(prefix="ktn-", ignore_cleanup_errors=True) as directory:
        smoke(parser.parse_args(), Path(directory).resolve())
