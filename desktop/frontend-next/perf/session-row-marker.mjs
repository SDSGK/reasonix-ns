// A running, halted or finished session row marks its state once, in the slot at its left edge: the
// lead dot. The row used to draw a bar there as well (::before), and two shapes on one slot meant the
// state was said twice; the dot is the mark now. Guard: every state draws it, and nothing draws a
// second marker beside it, in light and dark.
import { chromium } from "playwright";

const BASE = process.env.PERF_URL ?? "http://localhost:4399/perf.html";
// The state each row's mark stands for, written the way the row writes it: a run in flight says
// running, a window blocked on the person says awaiting, and a finished turn says completed.
const STATES = [
  { name: "running", attrs: { "data-run": "running" } },
  { name: "halt", attrs: { "data-outcome": "awaiting" } },
  { name: "done", attrs: { "data-outcome": "completed" } },
];
const browser = await chromium.launch();
const fails = [];
for (const theme of ["light", "dark"]) {
  const page = await (await browser.newContext({ locale: "zh-CN", viewport: { width: 1280, height: 800 }, colorScheme: theme })).newPage();
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.getByText("稍后再说").first().click().catch(() => {});
  await page.waitForSelector('.rail .sessrow[aria-selected="true"]');
  for (const state of STATES) {
    const seen = await page.evaluate((attrs) => {
      const row = document.querySelector('.rail .sessrow[aria-selected="true"]');
      // The row's own state is whatever this state says: a row left carrying the previous one would
      // answer for a mark it is not showing.
      row.removeAttribute("data-run");
      row.removeAttribute("data-outcome");
      row.removeAttribute("data-unread");
      for (const [name, value] of Object.entries(attrs)) row.setAttribute(name, value);
      const dots = [...row.querySelectorAll(".ds-dot")].filter((d) => getComputedStyle(d).display !== "none");
      const bar = getComputedStyle(row, "::before");
      return { dots: dots.length, bar: bar.content !== "none" && bar.display !== "none" };
    }, state.attrs);
    if (seen.dots === 0) fails.push(`${theme} ${state.name}: the row shows no state marker at all`);
    if (seen.dots > 1) fails.push(`${theme} ${state.name}: the row draws ${seen.dots} state markers at its left edge`);
    if (seen.bar) fails.push(`${theme} ${state.name}: a bar is drawn beside the dot at the row's left edge`);
  }
  await page.close();
}
await browser.close();
if (fails.length) {
  console.error(fails.join("\n"));
  process.exit(1);
}
console.log("one state marker per row, in light and dark, for", STATES.map((s) => s.name).join(", "));
