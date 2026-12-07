import { test, expect, Page } from '@playwright/test';

const TOOLS = ['slm', 'octave', 'dose', 'protector', 'listen', 'threshold', 'psychometric', 'tinnitus', 'classify', 'agenorms', 'sii', 'nalr', 'wdrc', 'simulate', 'cochlea'];
const PAGES = ['#/', '#/methods', ...TOOLS.map((t) => `#/tool/${t}`)];

async function open(page: Page, hash: string) {
  const errors: string[] = [];
  const external: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.hostname !== 'localhost' && u.protocol !== 'data:' && u.protocol !== 'blob:') { external.push(u.href); return route.abort(); }
    return route.continue();
  });
  await page.goto('/' + hash);
  if (hash.startsWith('#/tool/')) {
    await expect(page.locator('.headline')).toBeVisible({ timeout: 40_000 });
    await expect(page.locator('.busy')).toBeHidden({ timeout: 40_000 });
  } else {
    await page.waitForLoadState('networkidle');
  }
  await page.waitForTimeout(400);
  return { errors, external };
}

/** Pairs of visible leaf text boxes or controls that overlap by more than 2 px. */
async function overlaps(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const sel = 'h1,h2,h3,p,li,label,button,a,input,select,textarea,summary,figcaption,th,td,.stat-label,.stat-value,.stat-note,.tag,.chip,.eyebrow';
    const els = [...document.querySelectorAll<HTMLElement>(sel)].filter((e) => {
      if (e.closest('.sidebar') && !document.body.classList.contains('nav-open') && window.innerWidth < 1080) return false;
      if (e.closest('details:not([open])') && e.tagName !== 'SUMMARY') return false;
      const r = e.getBoundingClientRect();
      const cs = getComputedStyle(e);
      return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && !e.closest('[hidden]') && !e.classList.contains('skip');
    });
    // only leaves: drop elements that contain another candidate
    const leaves = els.filter((e) => !els.some((o) => o !== e && e.contains(o)));
    const boxes = leaves.map((e) => {
      // text boxes: use the text's own extent (Range) rather than the block box
      const range = document.createRange();
      range.selectNodeContents(e);
      const rr = ['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(e.tagName) ? e.getBoundingClientRect() : range.getBoundingClientRect();
      const r = rr.width > 0 ? rr : e.getBoundingClientRect();
      return { e, r };
    });
    const bad: string[] = [];
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i].r, b = boxes[j].r;
      const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (ox > 2 && oy > 2) {
        const fixedA = getComputedStyle(boxes[i].e.closest('.topbar') ?? document.body).position === 'sticky';
        const fixedB = getComputedStyle(boxes[j].e.closest('.topbar') ?? document.body).position === 'sticky';
        if (fixedA !== fixedB) continue; // sticky bar legitimately scrolls over content
        bad.push(`${boxes[i].e.tagName}.${boxes[i].e.className}「${(boxes[i].e.textContent ?? '').slice(0, 30)}」 × ${boxes[j].e.tagName}.${boxes[j].e.className}「${(boxes[j].e.textContent ?? '').slice(0, 30)}」`);
      }
    }
    return bad.slice(0, 10);
  });
}

/** SVG text that leaves its chart's viewBox, or two SVG labels that collide. */
async function svgTextProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    document.querySelectorAll<SVGSVGElement>('svg.chart-svg').forEach((svg, k) => {
      const vb = svg.viewBox.baseVal;
      const texts = [...svg.querySelectorAll<SVGTextElement>('text')];
      const sr = svg.getBoundingClientRect();
      const kx = vb.width / sr.width, ky = vb.height / sr.height;
      // screen boxes (transforms applied) mapped back into viewBox units
      const boxes = texts.map((t) => {
        const r = t.getBoundingClientRect();
        return { x: (r.left - sr.left) * kx, y: (r.top - sr.top) * ky, w: r.width * kx, h: r.height * ky, s: t.textContent };
      });
      for (const b of boxes) {
        if (b.x < -0.5 || b.y < -0.5 || b.x + b.w > vb.width + 0.5 || b.y + b.h > vb.height + 0.5) out.push(`chart ${k}: “${b.s}” outside`);
      }
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        if (Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 1 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 1) out.push(`chart ${k}: “${a.s}” overlaps “${b.s}”`);
      }
    });
    return out.slice(0, 10);
  });
}

for (const hash of PAGES) {
  test(`layout ${hash}`, async ({ page }) => {
    const { errors, external } = await open(page, hash);
    // a strict CSP is declared in a meta tag
    const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('unsafe-eval');
    // no inline scripts or styles anywhere
    expect(await page.locator('script:not([src])').count()).toBe(0);
    // (canvas sizes set through the CSSOM by WebGL are allowed by CSP; markup style attributes are not)
    expect(await page.locator('[style]:not(canvas)').count()).toBe(0);
    // no sideways scrolling
    const sw = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    expect(sw[0], 'horizontal overflow').toBeLessThanOrEqual(sw[1]);
    expect(await overlaps(page), 'overlapping text or controls').toEqual([]);
    expect(await svgTextProblems(page), 'SVG text problems').toEqual([]);
    expect(external, 'external requests').toEqual([]);
    expect(errors, 'console errors').toEqual([]);
  });
}
