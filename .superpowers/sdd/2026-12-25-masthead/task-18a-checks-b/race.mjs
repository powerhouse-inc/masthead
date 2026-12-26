import { open, OUT } from "./lib.mjs";
import { ok, stage } from "./c1.mjs";
const { browser, page, errors } = await open({ query: "as=noor&theme=light" });
await stage(page);
await page.evaluate(() => (location.hash = "#/post/solder"));
await page.waitForTimeout(900);
const status = () => page.evaluate(() => newsroom.snapshot().posts.find((p) => p.id === "solder").state.status);
const box = await page.getByRole("button", { name: /^Read Mastodon/ }).last().boundingBox();
for (let i = 0; i < 14; i++) { await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await page.waitForTimeout(80); }
ok("14 quick presses in one place don't approve", (await status()) === "IN_REVIEW", await status());
await page.waitForTimeout(1500);
const approve = page.locator(".mh-cx-review").getByRole("button", { name: "Approve", exact: true });
ok("a moment later it can be approved", (await approve.count()) === 1);
// back on the blog tab, a colleague changes the same teaser again
await page.evaluate(() => document.getElementById("mh-tab-blog").click());
await page.evaluate(async () => {
  const other = newsroom.deskOf("noor"); const p = other.snapshot().posts.find((p) => p.id === "solder").state;
  const r = await other.snapshot().actions.editDestination("solder", "mastodon", { text: p.destinations.find((d) => d.channelId === "mastodon").text.replace("steady hands", "steady hands, please") }, p.contentRevision); if (!r.ok) console.error(r.error.message);
});
await page.waitForTimeout(900);
console.log("  ", (await page.locator(".mh-do").innerText()).replace(/\n+/g, " | "));
await page.locator(".mh-cx-review").getByRole("button", { name: "I’ve read it" }).click();
await page.waitForTimeout(500);
console.log("  ", (await page.locator(".mh-do").innerText()).replace(/\n+/g, " | "));
ok("“I've read it” alone doesn't open the way", (await approve.count()) === 0);
await page.getByRole("button", { name: /^Read Mastodon/ }).last().click();
await page.waitForTimeout(1700);
ok("after reading it does", (await approve.count()) === 1);
if (errors.length) console.log(errors);
await browser.close();
