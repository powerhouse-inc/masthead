import { open, OUT } from "./lib.mjs";
import { ok } from "./c1.mjs";
const get = (page, id) => page.evaluate((id) => newsroom.snapshot().posts.find((p) => p.id === id).state, id);
for (const [width, theme] of [[1440, "light"], [390, "dark"]]) {
  const { browser, page, errors } = await open({ width, height: width < 500 ? 844 : 900, query: `as=noor&theme=${theme}`, hash: "#/post/radio", phone: width < 500 });
  const before = await get(page, "radio");
  await page.evaluate(async () => { const p = newsroom.snapshot().posts.find((p) => p.id === "radio").state; const r = await newsroom.snapshot().actions.editDestination("radio", "x", { text: "Words that must stay. {link}" }, p.contentRevision); if (!r.ok) console.error(r.error.message); });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}place-line-${width}.png` });
  await page.getByRole("button", { name: "Main place" }).click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${OUT}place-menu-${width}.png` });
  console.log("menu:", (await page.getByRole("menu", { name: /What Blog/ }).innerText()).replace(/\n/g, " | "));
  await page.getByRole("menuitem", { name: /Substack as the main place/ }).click();
  await page.waitForTimeout(700);
  const after = await get(page, "radio");
  const of = (s) => s.destinations.map((d) => `${d.channelId} ${d.role} ${d.delayMinutes} ${d.text ?? "-"}`);
  console.log(of(after));
  ok("teaser keeps its text", after.destinations.find((d) => d.channelId === "x").text === "Words that must stay. {link}");
  await page.screenshot({ path: `${OUT}place-after-${width}.png` });
  await page.getByRole("button", { name: "Undo" }).click();
  await page.waitForTimeout(700);
  console.log("undone:", of(await get(page, "radio")));
  ok("panel of the views is there", await page.evaluate(() => [...document.querySelectorAll("[aria-controls]")].every((e) => document.getElementById(e.getAttribute("aria-controls")))));
  if (errors.length) console.log(errors);
  await browser.close();
}
