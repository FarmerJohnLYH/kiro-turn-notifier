'use strict';
const path = require('node:path');
const { execFile } = require('node:child_process');

// Always resolve the packaged WAV on the UI extension host, never on a remote workspace.
const wav = path.join(__dirname, 'bell.wav');

function players(platform, windows = process.env.SystemRoot) {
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
  if (platform === 'darwin') return [['/usr/bin/afplay', [wav]]];
  if (platform === 'linux') {
    return [
      ['/usr/bin/paplay', [wav]],
      ['/usr/bin/pw-play', [wav]],
      ['/usr/bin/aplay', ['-q', wav]],
      ['/usr/bin/ffplay', ['-nodisp', '-autoexit', '-loglevel', 'error', wav]],
    ];
  }
  return [];
}

function makeSound(log, run = execFile, platform = process.platform) {
  let last = -Infinity;
  let playing = false;
  return () => {
    if (playing || Date.now() - last < 800) return;
    const commands = players(platform);
    if (!commands.length) {
      log('没有可用的本机提示音播放器: ' + platform);
      return;
    }
    last = Date.now();
    playing = true;
    let index = 0;
    function next() {
      const command = commands[index++];
      if (!command) {
        playing = false;
        log('本机提示音播放失败：所有播放器均不可用。请检查本机音频设备。');
        return;
      }
      const [file, args] = command;
      const options = { timeout: 4000, windowsHide: true, shell: false, maxBuffer: 4096 };
      if (platform === 'win32') options.env = { ...process.env, KIRO_TURN_SOUND_WAV: wav };
      const done = (err) => {
        if (err) {
          log('本机提示音播放器失败 ' + file.split(/[\\/]/).at(-1) + ' (' + String(err.code ?? 'unknown') + ')');
          next();
        } else {
          playing = false;
          log('本机提示音已调用 ' + file.split(/[\\/]/).at(-1));
        }
      };
      try {
        run(file, args, options, done);
      } catch (err) {
        done(err);
      }
    }
    next();
  };
}
module.exports = { players, makeSound };
