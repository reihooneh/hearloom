import { test, expect } from '@playwright/test';

test.describe('platform features', () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) < 1000, 'desktop only');

  test('search finds tools instantly', async ({ page }) => {
    await page.goto('/#/');
    await page.fill('#search', 'earplug');
    await expect(page.locator('#search-results a').first()).toContainText('Ear protection');
    await page.fill('#search', 'zzzz');
    await expect(page.locator('#search-results')).toContainText('No tool matches');
  });

  test('inputs round-trip through a shareable URL', async ({ page }) => {
    await page.goto('/#/tool/sii?speech=70&noise=quiet');
    await expect(page.locator('.headline')).toBeVisible();
    await expect(page.locator('#f-speech')).toHaveValue('70');
    await page.fill('#f-speech', '55');
    await expect(page).toHaveURL(/speech=55/);
  });

  test('hostile URL values are rejected, not executed', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto('/#/tool/classify?aud=%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E&evil=1');
    await expect(page.locator('.headline')).toBeVisible();
    await expect(page.locator('.notice.warn')).toContainText('Audiogram');
    expect(await page.locator('img').count()).toBe(0);
    await page.goto('/#/tool/slm?sec=1e9&scene=__proto__');
    await expect(page.locator('.notice.warn')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('a workflow link carries the result into the next tool', async ({ page }) => {
    await page.goto('/#/tool/threshold?runs=5');
    await page.locator('.next-link', { hasText: 'Audiogram reader' }).click();
    await expect(page.locator('h1')).toContainText('Audiogram reader');
    await expect(page.locator('.headline')).toBeVisible();
  });

  test('exports CSV and JSON', async ({ page }) => {
    await page.goto('/#/tool/dose');
    await expect(page.locator('.headline')).toBeVisible();
    const [csv] = await Promise.all([page.waitForEvent('download'), page.click('text=CSV')]);
    expect(csv.suggestedFilename()).toBe('hearloom-dose.csv');
    const [json] = await Promise.all([page.waitForEvent('download'), page.click('text=JSON')]);
    expect(json.suggestedFilename()).toBe('hearloom-dose.json');
    const [png] = await Promise.all([page.waitForEvent('download'), page.locator('.chart .png').first().click()]);
    expect(png.suggestedFilename()).toBe('hearloom-dose.png');
  });

  test('a WAV upload is analysed', async ({ page }) => {
    await page.goto('/#/tool/slm');
    const n = 16000, buf = Buffer.alloc(44 + n * 2);
    buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
    buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(16000, 24);
    buf.writeUInt32LE(32000, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(32767 * Math.sin((2 * Math.PI * 1000 * i) / 16000)), 44 + i * 2);
    await page.setInputFiles('#f-wav', { name: 'tone.wav', mimeType: 'audio/wav', buffer: buf });
    await expect(page.locator('.headline')).toContainText('tone.wav');
    await page.setInputFiles('#f-wav', { name: 'bad.wav', mimeType: 'audio/wav', buffer: Buffer.from('not a wav file at all, just text pretending') });
    await expect(page.locator('.notice.bad')).toContainText('WAV');
  });

  test('the live threshold test runs the state machine', async ({ page }) => {
    await page.goto('/#/tool/threshold');
    await page.click('text=Start the test');
    for (let i = 0; i < 4; i++) await page.click('text=I heard it');
    await expect(page.locator('.live-status')).toContainText('Did you hear it');
  });
});

test('phone menu opens and closes', async ({ page, viewport }) => {
  test.skip((viewport?.width ?? 0) >= 1080, 'menu only on small screens');
  await page.goto('/#/');
  await page.click('#menu');
  await expect(page.locator('.sidebar')).toBeVisible();
  await page.click('.side-nav a[data-tool="nalr"]');
  await expect(page.locator('h1')).toContainText('Hearing-aid gain');
  await expect(page.locator('body')).not.toHaveClass(/nav-open/);
});
