#!/usr/bin/env bash
# Linux opt-in integration runner; isolated loopback services, no real audio device or credentials.
set -euo pipefail
cd "$(dirname "$0")/.."
for c in ssh ssh-keygen sshd pulseaudio pactl parec paplay python3 node; do
  command -v "$c" >/dev/null || { echo "Missing prerequisite: $c" >&2; exit 1; }
done
export KIRO_TEST_DIR="$(mktemp -d /tmp/kiro-ssh-audio.XXXXXX)"
D="$KIRO_TEST_DIR"
SSH_PID= PULSE_PID=
cleanup() {
  [[ -z "$SSH_PID" ]] || kill "$SSH_PID" 2>/dev/null || true
  [[ -z "$PULSE_PID" ]] || kill "$PULSE_PID" 2>/dev/null || true
  wait 2>/dev/null || true
  rm -rf "$D"
}
trap cleanup EXIT
port() { python3 -c "import socket;s=socket.socket();s.bind(('127.0.0.1',0));print(s.getsockname()[1]);s.close()"; }
export KIRO_TEST_SSH_PORT="$(port)"
PULSE_PORT="$(port)"
while [[ "$PULSE_PORT" == "$KIRO_TEST_SSH_PORT" ]]; do PULSE_PORT="$(port)"; done
ssh-keygen -q -t ed25519 -N '' -f "$D/host"
ssh-keygen -q -t ed25519 -N '' -f "$D/client"
cp "$D/client.pub" "$D/authorized_keys"
printf '[127.0.0.1]:%s %s\n' "$KIRO_TEST_SSH_PORT" "$(cat "$D/host.pub")" > "$D/known_hosts"
cat > "$D/sshd_config" <<CFG
Port $KIRO_TEST_SSH_PORT
ListenAddress 127.0.0.1
HostKey $D/host
AuthorizedKeysFile $D/authorized_keys
PidFile $D/sshd.pid
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
StrictModes no
UsePAM no
PermitRootLogin no
AllowUsers $(id -un)
AllowTcpForwarding no
X11Forwarding no
CFG
# OpenSSH requires its standard privilege separation directory to exist.
if [[ ! -d /run/sshd ]]; then mkdir -p /run/sshd || { echo 'Please prepare /run/sshd' >&2; exit 1; }; fi
"$(command -v sshd)" -D -e -f "$D/sshd_config" > "$D/ssh.log" 2>&1 &
SSH_PID=$!
export PULSE_RUNTIME_PATH="$D/pulse-runtime" PULSE_STATE_PATH="$D/pulse-state" PULSE_CONFIG_PATH="$D/pulse-config"
export PULSE_SERVER="tcp:127.0.0.1:$PULSE_PORT"
mkdir -p "$PULSE_RUNTIME_PATH" "$PULSE_STATE_PATH" "$PULSE_CONFIG_PATH"
pulseaudio -n --daemonize=no --exit-idle-time=-1 --use-pid-file=no --disable-shm=yes \
  --load="module-null-sink sink_name=kiro_test rate=24000 channels=1" \
  --load="module-native-protocol-tcp listen=127.0.0.1 port=$PULSE_PORT auth-ip-acl=127.0.0.1" > "$D/pulse.log" 2>&1 &
PULSE_PID=$!
for i in {1..30}; do
  if pactl info >/dev/null 2>&1; then break; fi
  sleep .1
done
pactl set-default-sink kiro_test
pactl set-sink-volume kiro_test 100%
pactl set-sink-mute kiro_test false
if ! node tests/ssh-audio.integration.cjs; then
  tail -n 30 "$D/ssh.log" "$D/pulse.log" >&2
  exit 1
fi
