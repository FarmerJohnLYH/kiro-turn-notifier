'use strict';
const path = require('node:path');
const { execFile } = require('node:child_process');
const presets = {
  bell: ['Asterisk', 'Glass', 'complete'],
  prompt: ['Question', 'Pop', 'dialog-information'],
  warning: ['Exclamation', 'Basso', 'dialog-warning'],
};
function player(platform, key, windows = process.env.SystemRoot) {
  const sounds = Object.hasOwn(presets, key) ? presets[key] : presets.bell;
  if (platform === 'win32' && windows) {
    const exe = path.win32.join(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    return [
      exe,
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '[System.Media.SystemSounds]::' + sounds[0] + '.Play(); Start-Sleep -Milliseconds 700',
      ],
    ];
  }
  if (platform === 'darwin')
    return ['/usr/bin/afplay', ['/System/Library/Sounds/' + sounds[1] + '.aiff']];
  if (platform === 'linux')
    return ['/usr/bin/paplay', ['/usr/share/sounds/freedesktop/stereo/' + sounds[2] + '.oga']];
}
function makeSound(log, run = execFile, platform = process.platform) {
  let last = -Infinity;
  return (key) => {
    if (Date.now() - last < 800) return;
    const cmd = player(platform, key);
    if (!cmd) {
      log('没有可用的提示音播放器');
      return;
    }
    last = Date.now();
    run(cmd[0], cmd[1], { timeout: 4000, windowsHide: true, shell: false, maxBuffer: 4096 }, (err) => {
      if (err) log('提示音播放失败 ' + String(err.code ?? 'unknown'));
    });
  };
}
module.exports = { player, makeSound };
