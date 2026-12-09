import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

const env = { ...process.env, XIKE_TEST: '1' };
delete env.ELECTRON_RUN_AS_NODE;
delete env.XIKE_DEV_URL;
delete env.XIKE_TEST_NO_NATIVE;
const packaged = process.env.XIKE_PACKAGED_EXE;
let indexPath;
let args;
if (packaged) {
  // Damage only this version's isolated build output, never an installed app,
  // another version, or a development dependency used by another process.
  const executable = realpathSync(packaged);
  const buildRoot = realpathSync(resolve('release'));
  const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
  const location = relative(buildRoot, executable);
  assert.equal(location, join(`v${version}`, 'win-unpacked', '息刻.exe'));
  indexPath = join(dirname(executable), 'resources', 'app.asar.unpacked', 'node_modules', '@koromix', 'koffi-win32-x64', 'index.js');
  assert.ok(realpathSync(indexPath).startsWith(buildRoot + sep));
  args = ['--test-settings'];
} else {
  mkdirSync('.test-profile', { recursive: true });
  const bootstrap = resolve('.test-profile/native-failure-bootstrap.cjs');
  writeFileSync(bootstrap, `
const { app } = require('electron');
app.setAppPath(${JSON.stringify(process.cwd())});
const Module = require('node:module');
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'koffi') throw Object.assign(new Error('ENOENT: missing native dependency index.js'), { code: 'ENOENT' });
  return load.call(this, request, ...rest);
};
require(${JSON.stringify(resolve('dist/main/main.cjs'))});
`);
  args = [bootstrap, '--test-settings'];
}
let app;
let moved = false;
try {
  if (indexPath) { renameSync(indexPath, indexPath + '.test-backup'); moved = true; }
  app = await _electron.launch({ executablePath: packaged ?? electron, args, env });
  const errors = [];
  app.on('window', page => page.on('pageerror', error => errors.push(error.message)));
  const find = async view => {
    for (let i = 0; i < 100; i++) {
      const page = app.windows().find(page => page.url().includes(`view=${view}`));
      if (page) { await page.waitForSelector('main'); return page; }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error(`Missing window after native-load failure: ${view}`);
  };
  const widget = await find('widget'), settings = await find('settings');
  const state = await widget.evaluate(() => window.xike.getState());
  assert.equal(state.testMode, true);
  assert.equal(state.settings.glass, true, 'Keep the user preference when the native module is damaged.');
  assert.equal(state.appearance.material, 'solid');
  assert.equal(state.appearance.glassAvailable, false);
  assert.ok(state.appearance.glassReason);
  await settings.getByText(state.appearance.glassReason, { exact: true }).waitFor();
  await settings.getByRole('radio', { name: 'Dark', exact: true }).click();
  await widget.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  assert.equal((await widget.evaluate(() => window.xike.command({ type: 'start', kind: 'eye' }))).ok, true);
  const notice = await find('notice');
  await notice.getByRole('heading', { name: 'Look a little farther', exact: true }).waitFor();
  assert.equal(await notice.evaluate(() => document.documentElement.dataset.material), 'solid');
  assert.deepEqual(errors, []);
  console.log('PASS: missing native index.js does not abort startup; solid fallback, settings, themes, IPC and reminders work.');
} finally {
  if (app) await app.close().catch(() => {});
  if (moved) renameSync(indexPath + '.test-backup', indexPath);
}
