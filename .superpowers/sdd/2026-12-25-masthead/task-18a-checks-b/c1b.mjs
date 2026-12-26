import { open, OUT } from "./lib.mjs";
import { ok, stage } from "./c1.mjs";
const state = (page) => page.evaluate(() => newsroom.snapshot().posts.find((p) => p.id === "solder").state.status);
for (const [width, height, theme] of [[1440, 900, "light"], [1024, 768, "light"], [390, 844, "light"], [1440, 900, "dark"], [390, 844, "dark"]]) {
  const { browser, page, errors } = await open({ width, height, query: `as=noor&theme=${theme}`, phone: width < 500 });
  await stage(page);
  await page.evaluate(() => (location.hash = "#/post/solder"));
  await page.waitForTimeout(1500);
  const shot = (name) => page.screenshot({ path: `${OUT}c1-${width}-${theme}-${name}.png` });
  await shot("1");
  const buttons = async () => (await page.getByRole("button").allInnerTexts()).filter((t) => /Approve|^Read |^Look /.test(t));
  console.log(width, theme, await buttons(), await page.locator(".mh-places [role=tab][data-new]").allInnerTexts());
  ok("no Approve yet", (await page.getByRole("button", { name: "Approve", exact: true }).count()) === 0);
  const read = page.getByRole("button", { name: /^Read Mastodon/ }).locator("visible=true").first();
  await read.click();
  await page.waitForTimeout(150);
  ok("still not a moment later", (await page.getByRole("button", { name: "Approve", exact: true }).count()) === 0);
  await page.waitForTimeout(500);
  await shot("2");
  await page.waitForTimeout(1500);
  console.log(await buttons());
  await shot("3");
  await page.getByRole("button", { name: "Approve", exact: true }).locator("visible=true").first().click();
  await page.waitForTimeout(700);
  ok("approved", (await state(page)) === "APPROVED", await state(page));
  if (errors.length) console.log(errors);
  await browser.close();
}
