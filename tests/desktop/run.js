'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vscode = require('vscode');

// Only the test harness is in development mode. Exercise the installed VSIX.
exports.run = async () => {
  const ext = vscode.extensions.getExtension('YuanhaoLiu.kiro-turn-notifier');
  assert.ok(ext, 'Notifier was not loaded');
  assert.equal(fs.realpathSync.native(ext.extensionPath),
    fs.realpathSync.native(process.env.KIRO_TEST_EXTENSION));
  assert.equal(vscode.workspace.isTrusted, true);
  await ext.activate();
  assert.ok(ext.isActive);
  const agent = vscode.extensions.getExtension('kiro.kiro-for-vscode') ||
    vscode.extensions.getExtension('kiro.kiroAgent');
  assert.ok(agent, 'Kiro is missing from this editor');
  const commands = await vscode.commands.getCommands(true);
  for (const name of ['menu', 'recent', 'tools', 'toggle']) {
    assert.ok(commands.includes('kiroTurn.' + name), 'Missing command ' + name);
  }
  await vscode.commands.executeCommand('kiroTurn.toggle');
  await vscode.commands.executeCommand('kiroTurn.toggle');
  fs.writeFileSync(process.env.KIRO_TEST_RESULT, JSON.stringify({
    app: vscode.env.appName, vscode: vscode.version, node: process.version,
    notifier: ext.packageJSON.version, active: ext.isActive, toggles: 2,
    agent: agent.id, agentVersion: agent.packageJSON.version,
    switchRegistered: commands.includes('kiroAgent.sessions.switch'),
  }));
};
