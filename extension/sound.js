'use strict';
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { execFile } = require('node:child_process');

// Always resolve the packaged WAV on the UI extension host, never on a remote workspace.
const sounds = Object.freeze({
  bell: 'bell.wav',
  soft: 'soft.wav',
  digital: 'digital.wav',
  chime: 'chime.wav',
});
function normalizeStyle(value = 'bell') {
  return typeof value === 'string' && Object.hasOwn(sounds, value) ? value : 'bell';
}
const wav = path.join(__dirname, sounds.bell);

function normalizeVolume(value = 60) {
  return Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : 60;
}

// Scale the original 16-bit PCM samples, not the OS mixer. All platforms and
// fallback players receive exactly the same waveform and never change system volume.
function scaleWav(source, volume) {
  const output = Buffer.from(source);
  if (output.length < 44 || output.toString('ascii', 0, 4) !== 'RIFF' ||
      output.toString('ascii', 8, 16) !== 'WAVEfmt ' || output.readUInt32LE(16) !== 16 ||
      output.readUInt16LE(20) !== 1 || output.readUInt16LE(34) !== 16 ||
      output.toString('ascii', 36, 40) !== 'data' ||
      output.readUInt32LE(40) !== output.length - 44 || output.length % 2 !== 0)
    throw new Error('Invalid packaged PCM WAV');
  const gain = normalizeVolume(volume) / 100;
  for (let n = 44; n < output.length; n += 2)
    output.writeInt16LE(Math.round(output.readInt16LE(n) * gain), n);
  return output;
}
function players(platform, windows = process.env.SystemRoot, file = wav) {
  if (platform === 'win32' && windows) {
    return [
      [
        path.win32.join(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          // Pass paths as data; a path containing quotes must not become PowerShell code.
          "$ErrorActionPreference = 'Stop'; $player = [System.Media.SoundPlayer]::new($env:KIRO_TURN_SOUND_WAV); $player.Load(); $player.PlaySync()",
        ],
      ],
    ];
  }
  if (platform === 'darwin') return [['/usr/bin/afplay', [file]]];
  if (platform === 'linux') {
    return [
      ['/usr/bin/paplay', [file]],
      ['/usr/bin/pw-play', [file]],
      ['/usr/bin/aplay', ['-q', file]],
      ['/usr/bin/ffplay', ['-nodisp', '-autoexit', '-loglevel', 'error', file]],
    ];
  }
  return [];
}

function makeSound(log, run = execFile, platform = process.platform) {
  let last = -Infinity;
  let playing = false;
  return (requestedStyle = 'bell', requestedVolume = 60) => {
    const style = normalizeStyle(requestedStyle);
    const source = path.join(__dirname, sounds[style]);
    const volume = normalizeVolume(requestedVolume);
    if (volume === 0 || playing || Date.now() - last < 800) return;
    if (!players(platform).length) {
      log('没有可用的本机提示音播放器: ' + platform);
      return;
    }
    let dir;
    let file = source;
    const cleanup = () => {
      if (dir) {
        try { fs.rmSync(dir, { recursive: true, force: true }); }
        catch (err) { log('提示音临时文件清理失败 (' + String(err.code ?? 'unknown') + ')'); }
        dir = undefined;
      }
    };
    try {
      if (volume !== 100) {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiro-turn-sound-'));
        file = path.join(dir, sounds[style]);
        fs.writeFileSync(file, scaleWav(fs.readFileSync(source), volume), { mode: 0o600, flag: 'wx' });
      }
    } catch (err) {
      cleanup();
      log('提示音音量处理失败 (' + String(err.code ?? 'unknown') + ')');
      return;
    }
    const commands = players(platform, process.env.SystemRoot, file);
    last = Date.now();
    playing = true;
    let index = 0;
    const finish = () => { playing = false; cleanup(); };
    function next() {
      const command = commands[index++];
      if (!command) {
        finish();
        log('本机提示音播放失败：所有播放器均不可用。请检查本机音频设备。');
        return;
      }
      const [executable, args] = command;
      const options = { timeout: 4000, windowsHide: true, shell: false, maxBuffer: 4096 };
      if (platform === 'win32') options.env = { ...process.env, KIRO_TURN_SOUND_WAV: file };
      const done = (err) => {
        if (err) {
          log('本机提示音播放器失败 ' + executable.split(/[\\/]/).at(-1) + ' (' + String(err.code ?? 'unknown') + ')');
          next();
        } else {
          finish();
          log('本机提示音已调用 ' + executable.split(/[\\/]/).at(-1) + ' · ' + style);
        }
      };
      try {
        run(executable, args, options, done);
      } catch (err) {
        done(err);
      }
    }
    next();
  };
}
module.exports = { players, makeSound, normalizeVolume, normalizeStyle, scaleWav };
