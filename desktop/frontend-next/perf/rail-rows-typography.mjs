// With the icon rail hidden, the sidebar's shortcut buttons are one family: the same colour at rest, so none of
// them reads as heavier than its neighbours, and the search icon sits beside the new-session button on one row.
import { chromium } from "playwright";

const BASE = process.env.PERF_URL ?? "http://localhost:4399/perf.html?pref=zh&ws=3&sess=3&turns=2";
const fails = [];
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "  ok" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
  if (!ok) fails.push(name);
};

const browser = await chromium.launch();
try {
  for (const scheme of ["light", "dark"]) {
    const ctx = await browser.newContext({ locale: "zh-CN", colorScheme: scheme, viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    await ctx.addInitScript(() => { try { localStorage.setItem("rx-nav-rail", "off"); } catch {} });
    const page = await ctx.newPage();
    await page.goto(BASE, { waitUntil: "networkidle" });
    await page.locator(".studio-tools-toggle").click();
    await page.waitForSelector(".studio-quicknav > button");
    await page.mouse.move(1270, 890);
    const looks = await page.evaluate(() => [...document.querySelectorAll(".studio-quicknav > button")].map((b) => {
      const c = getComputedStyle(b);
      return `${c.color} / ${c.backgroundColor} / ${c.fontSize}`;
    }));
    const distinct = new Set(looks);
    check(`${scheme}: the shortcut buttons share one ink and fill at rest`, distinct.size === 1, [...distinct].join(" | "));
    // The new-session button and search are one .studio-actions row now: search
    // is a 32px icon button beside the wide new-task button, not a row below it.
    const [search, first] = await Promise.all([page.locator(".studio-search").first().boundingBox(), page.locator(".studio-new-task").first().boundingBox()]);
    const gapX = search.x - (first.x + first.width);
    const aligned = Math.abs(search.y - first.y) <= 2;
    check(`${scheme}: search sits beside the new-session button on one aligned row`,
      aligned && gapX >= 0 && gapX <= 10, `gapX=${gapX.toFixed(1)}px aligned=${aligned}`);
    await ctx.close();
  }
} finally {
  await browser.close();
}
if (fails.length) {
  console.error(`\n${fails.length} failed: ${fails.join("; ")}`);
  process.exit(1);
}
console.log("\nall passed");
