import { open } from "./lib.mjs";
import { stage } from "./c1.mjs";
const D = process.argv[2] + "/";
for (const [width, height] of [[1440, 900], [1024, 768], [390, 844]]) for (const theme of ["light", "dark"]) {
  const { browser, page } = await open({ width, height, query: `as=noor&theme=${theme}`, phone: width < 500 });
  await stage(page);
  await page.evaluate(() => (location.hash = "#/post/solder"));
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${D}review-${width}-${theme}.png` });
  await page.getByRole("button", { name: /^Read Mastodon/ }).locator("visible=true").first().click();
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${D}review-led-${width}-${theme}.png` });
  await page.waitForTimeout(1600);
  if (width === 390) await page.screenshot({ path: `${D}review-bar-${width}-${theme}.png` });
  await page.evaluate(() => (location.hash = "#/post/battery"));
  await page.waitForTimeout(800);
  if (width < 500) { await page.getByRole("tab", { name: "Review", exact: true }).click(); await page.waitForTimeout(300); }
  await page.screenshot({ path: `${D}first-review-${width}-${theme}.png` });
  await browser.close();
}
