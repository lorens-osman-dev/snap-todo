import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const repo = fileURLToPath(new URL('../', import.meta.url));
const root = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'snap-pointer-'));
const uuid = 'snap-pointer-probe@example.com';
const extension = join(root, 'data/gnome-shell/extensions', uuid);
const resultPath = join(root, 'result.json');
const env = {
  ...process.env,
  XDG_DATA_HOME: join(root, 'data'),
  XDG_CONFIG_HOME: join(root, 'config'),
  XDG_CACHE_HOME: join(root, 'cache'),
  GSETTINGS_BACKEND: 'keyfile',
  SNAP_PROBE_RESULT: resultPath,
};
for (const path of [extension, env.XDG_CONFIG_HOME, env.XDG_CACHE_HOME]) mkdirSync(path, { recursive: true });
cpSync(join(repo, 'dist'), extension, { recursive: true });
cpSync(join(repo, 'schemas'), join(extension, 'schemas'), { recursive: true });
cpSync(join(repo, 'tests/fixtures/pointer-extension.js'), join(extension, 'extension.js'));
cpSync(join(repo, 'stylesheet.css'), join(extension, 'stylesheet.css'));
cpSync(join(repo, 'assets/TODO-SNAP-LOGO-300.svg'), join(extension, 'TODO-SNAP-LOGO-300.svg'));
const metadata = JSON.parse(readFileSync(join(repo, 'metadata.json'), 'utf8'));
writeFileSync(join(extension, 'metadata.json'), JSON.stringify({ ...metadata, uuid, name: 'Snap pointer regression probe' }));

function run(command, args) {
  const result = spawnSync(command, args, { env, encoding: 'utf8' });
  assert.equal(result.status, 0, result.error?.message || result.stderr);
}
run('glib-compile-schemas', [join(extension, 'schemas')]);
// The keyfile backend and private XDG paths leave live settings/install untouched.
run('gsettings', ['set', 'org.gnome.shell', 'enabled-extensions', `['${uuid}']`]);
let log = '';
const shell = spawn('dbus-run-session', ['--', 'gnome-shell', '--headless', '--no-x11',
  '--virtual-monitor=1280x900', `--wayland-display=snap-pointer-${process.pid}`], {
  env, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
});
let spawnError;
shell.on('error', error => { spawnError = error; });
for (const stream of [shell.stdout, shell.stderr]) stream.on('data', chunk => { log += chunk; });
let result;
try {
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline && !existsSync(resultPath) && shell.exitCode === null && !spawnError)
    await delay(250);
  if (spawnError) throw spawnError;
  assert.ok(existsSync(resultPath), 'Compositor produced no test result');
  result = JSON.parse(readFileSync(resultPath, 'utf8'));
  assert.equal(result.success, true, JSON.stringify(result));
  assert.equal(result.results.length, 6);
  for (const check of result.results) {
    assert.equal(check.pass, true, check.name);
    console.log(`PASS ${check.name}`);
  }
} catch (error) {
  console.error(log);
  throw error;
} finally {
  const stop = signal => {
    try { process.kill(-shell.pid, signal); } catch (error) { if (error.code !== 'ESRCH') throw error; }
  };
  if (shell.pid) {
    stop('SIGTERM');
    const deadline = Date.now() + 5000;
    while (shell.exitCode === null && shell.signalCode === null && Date.now() < deadline) await delay(100);
    // Also clean up private-bus children after dbus-run-session exits.
    stop('SIGKILL');
  }
  writeFileSync(join(root, 'shell.log'), log);
  console.log(`Wayland test artifacts: ${root}`);
}
