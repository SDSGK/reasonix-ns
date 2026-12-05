import assert from "node:assert/strict";
import { chromium } from "playwright";

const PAGE = process.env.PERF_URL ?? "http://localhost:4399/perf.html?pref=zh";
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(PAGE, { waitUntil: "networkidle" });
  await page.evaluate(() => document.querySelector('[data-action="chrome.settings"]')?.click());
  await page.waitForSelector(".prefs-nav button");
  // The page used to open with an index of its own blocks. That index is gone:
  // the blocks are the tree on the left, and the page itself starts at its
  // title. What still has to hold is that the title and the cards share one
  // left edge.
  const lefts = () =>
    page.evaluate(() => {
      const left = (selector) => Math.round(document.querySelector(selector).getBoundingClientRect().left);
      return { title: left(".prefs-main .prefs-pagetitle"), col: left(".prefs-main .prefs-col") };
    });
  for (const name of ["模型", "连接", "常用"]) {
    await page.locator(".prefs-nav button", { hasText: new RegExp(`^${name}`) }).first().click();
    await page.waitForTimeout(400);
    const at = await lefts();
    assert.equal(at.col, at.title, `${name}: the cards start where the title does (${JSON.stringify(at)})`);
    assert.equal(await page.locator(".prefs-main .page-index").count(), 0, `${name}: the page draws no index of its own blocks`);
    console.log(`PASS ${name}: title and cards both start at ${at.title}px, with no index above them`);
  }
  await page.locator(".prefs-nav button", { hasText: /^操作与性能/ }).first().click();
  await page.waitForTimeout(400);
  const keys = await page.locator('#set-keys').elementHandle();
  await page.locator('.prefs-leaf[data-target="naventries"]').click();
  await page.waitForTimeout(600);
  assert.ok(await keys.evaluate((node) => node.isConnected), "locating a region preserves sibling editors");
  const placement = await page.locator('#set-naventries').evaluate((node) => {
    const panel = node.closest('.prefs-main');
    const head = panel.querySelector('.prefs-pagetitle').getBoundingClientRect();
    return { top: node.getBoundingClientRect().top, head: head.bottom, bottom: panel.getBoundingClientRect().bottom };
  });
  assert.ok(placement.top >= placement.head && placement.top < placement.bottom, `located region clears the page title: ${JSON.stringify(placement)}`);
  assert.equal(await page.locator('.deep-page').count(), 0);
  console.log("PASS locating a region scrolls without replacing any editors");
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
