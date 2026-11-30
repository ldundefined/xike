import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';

const env = { ...process.env, XIKE_TEST: '1' };
delete env.ELECTRON_RUN_AS_NODE;
delete env.XIKE_DEV_URL;
const packaged = process.env.XIKE_PACKAGED_EXE;
const dpiArgs = process.env.XIKE_TEST_DPI ? [`--force-device-scale-factor=${process.env.XIKE_TEST_DPI}`] : [];
const app = await _electron.launch({ executablePath: packaged ?? electron,
  args: packaged ? [...dpiArgs, '--test-settings'] : ['.', ...dpiArgs, '--test-settings'], env });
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
  const resize = async height => {
    await app.evaluate(({ BrowserWindow }, height) => {
      const window = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('view=widget'));
      window.setResizable(true); window.setSize(312, height); window.setResizable(false);
    }, height);
    await widget.waitForFunction(height => Math.abs(innerHeight - height) <= 1, height);
    await widget.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  const check = async label => {
    const metrics = await widget.evaluate(() => {
      const rect = element => {
        const { top, bottom, left, right } = element.getBoundingClientRect();
        return { top, bottom, left, right, text: element.textContent };
      };
      const frame = document.querySelector('.widget');
      const content = document.querySelector('.widget-content');
      return { width: innerWidth, height: innerHeight,
        pageHeight: document.documentElement.scrollHeight, pageWidth: document.documentElement.scrollWidth,
        scrollHeight: frame.scrollHeight, clientHeight: frame.clientHeight, scrollWidth: frame.scrollWidth, clientWidth: frame.clientWidth,
        scale: Number(content.style.getPropertyValue('--widget-scale')),
        content: rect(content), clock: rect(document.querySelector('.widget-clock')),
        elements: [...content.querySelectorAll('button, p, strong, time, .wall-calendar, footer')].map(rect) };
    });
    // Fractional Windows DPI can round DIP-to-physical-pixel conversions by 1px.
    assert.ok(Math.abs(metrics.width - 312) <= 1, label);
    assert.ok(metrics.pageHeight <= metrics.height + 1 && metrics.pageWidth <= metrics.width + 1, `${label}: document overflow ${JSON.stringify(metrics)}`);
    assert.ok(metrics.scrollHeight <= metrics.clientHeight + 1 && metrics.scrollWidth <= metrics.clientWidth + 1, `${label}: widget overflow ${JSON.stringify(metrics)}`);
    assert.ok(metrics.scale > 0 && metrics.scale <= 1);
    for (const bounds of metrics.elements) {
      assert.ok(bounds.top >= -1 && bounds.bottom <= metrics.height + 1 && bounds.left >= -1 && bounds.right <= metrics.width + 1,
        `${label}: clipped control/text ${JSON.stringify(bounds)} at ${JSON.stringify(metrics)}`);
    }
    assert.ok(metrics.clock.top <= 1, `${label}: clock must remain at the top`);
    return metrics;
  };
  let checks = 0;
  // Include both sides of existing media-query boundaries and a return to full height.
  const heights = [1080, 851, 850, 701, 700, 640, 601, 600, 560, 480, 420, 360, 1080];
  for (const language of ['en', 'zh-CN']) {
    assert.equal((await settings.evaluate(language => window.xike.command({ type: 'language', language }), language)).ok, true);
    for (const enabled of [false, true]) {
      const future = new Date(Date.now() + 12 * 60_000);
      const time = `${String(future.getHours()).padStart(2, '0')}:${String(future.getMinutes()).padStart(2, '0')}`;
      await settings.evaluate(({ enabled, time }) => window.xike.command(enabled ? { type: 'schedule', time } : { type: 'disable-shutdown' }), { enabled, time });
      await widget.waitForFunction(enabled => !!document.querySelector('.shutdown-section button') === enabled, enabled);
      for (const height of heights) {
        await resize(height);
        const metrics = await check(`${language}, daily=${enabled}, height=${height}`);
        if (height === 1080) assert.equal(metrics.scale, 1, 'A larger screen must restore 100% scale.');
        if (height === 360 && enabled) assert.ok(metrics.scale < 1, 'Small screens must actually shrink content, not just hide overflow.');
        if (height === 420 && enabled && !process.env.XIKE_TEST_DPI) {
          mkdirSync('docs/screenshots', { recursive: true });
          await widget.screenshot({ path: `docs/screenshots/widget-small-${language}.png` });
        }
        checks++;
      }
    }
  }
  // Verify real pointer coordinates still reach controls after layout scaling.
  await resize(360);
  await widget.getByRole('button', { name: '已喝水', exact: true }).click();
  assert.ok((await state()).remaining.water > 3_598_000);
  const before = (await state()).shutdown.at;
  await widget.getByRole('button', { name: '跳过本次关机', exact: true }).click();
  assert.ok((await state()).shutdown.at > before);
  await check('after small-screen clicks');
  console.log(`PASS: ${checks} bilingual layout cases, 312px width, all controls visible without scrolling, scale restoration and pointer actions.`);
} finally { await app.close(); }
