import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';

// Isolated profile and mock system adapter: never request a real shutdown.
const env = { ...process.env, XIKE_TEST: '1' };
delete env.ELECTRON_RUN_AS_NODE;
delete env.XIKE_DEV_URL;
const packaged = process.env.XIKE_PACKAGED_EXE;
const app = await _electron.launch({ executablePath: packaged ?? electron,
  args: packaged ? ['--test-settings'] : ['.', '--test-settings'], env });
try {
  const find = async view => {
    for (let i = 0; i < 100; i++) {
      const page = app.windows().find(page => page.url().includes(`view=${view}`));
      if (page) { await page.waitForSelector('main'); return page; }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error(`Missing window: ${view}`);
  };
  const widget = await find('widget'), settings = await find('settings');
  const state = () => widget.evaluate(() => window.xike.getState());
  assert.equal((await state()).testMode, true);
  await app.evaluate(() => {
    const wall = Date.now.bind(Date), mono = performance.now.bind(performance);
    globalThis.xikeTestClock = { offset: 0 };
    Date.now = () => wall() + globalThis.xikeTestClock.offset;
    Object.defineProperty(performance, 'now', { configurable: true,
      value: () => mono() + globalThis.xikeTestClock.offset });
  });
  const step = async () => {
    await app.evaluate(() => { globalThis.xikeTestClock.offset += 10_000; });
    // Each tick remains below the scheduler's sleep / clock-jump threshold.
    await widget.evaluate(() => window.xike.command({ type: 'close-notice' }));
  };
  const bookWarning = async () => {
    const time = await app.evaluate(() => {
      const date = new Date(Date.now() + 6 * 60_000);
      return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
    });
    assert.equal((await settings.evaluate(time => window.xike.command({ type: 'schedule', time }), time)).ok, true);
    for (let i = 0; i < 7 && (await state()).shutdown.status !== 'warning'; i++) await step();
    assert.equal((await state()).shutdown.status, 'warning');
    return find('notice');
  };
  const notice = await bookWarning();
  await notice.getByRole('button', { name: 'Got it, keep scheduled shutdown', exact: true }).waitFor();
  await settings.getByLabel('Interface language', { exact: true }).selectOption('zh-CN');
  const at = (await state()).shutdown.at;
  await notice.getByRole('button', { name: '知道了，按计划关机', exact: true }).click();
  assert.equal((await state()).shutdown.at, at);
  assert.equal((await state()).shutdown.status, 'warning');
  await new Promise(resolve => setTimeout(resolve, 1200));
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
    .find(w => w.webContents.getURL().includes('view=notice')).isVisible()), false);
  for (let i = 0; i < 32 && (await state()).shutdown.at === at; i++) await step();
  const executed = await state();
  assert.equal(executed.message, '已向 Windows 发送关机请求');
  assert.ok(executed.shutdown.at > at, 'Acknowledging must preserve execution and schedule tomorrow.');
  // A deliberately selected secondary action still skips only this occurrence.
  await bookWarning();
  const beforeSkip = (await state()).shutdown;
  await notice.getByRole('button', { name: '跳过本次关机', exact: true }).click();
  const skipped = (await state()).shutdown;
  assert.equal(skipped.time, beforeSkip.time);
  assert.ok(skipped.at > beforeSkip.at);
  console.log('PASS: bilingual shutdown warning, acknowledge hides without cancelling, mock execution, explicit skip preserves daily plan.');
} finally { await app.close(); }
