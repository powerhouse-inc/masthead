import { open, OUT } from "./lib.mjs";
import { ok } from "./c1.mjs";
const focus = (page) => page.evaluate(() => [document.activeElement.tagName, document.activeElement.getAttribute("aria-label") ?? document.activeElement.innerText?.slice(0, 40)].join(" "));
for (const width of [1440, 390]) {
  const { browser, page, errors } = await open({ width, height: width < 500 ? 844 : 900, query: "as=noor&theme=light", hash: "#/post/radio", phone: width < 500 });
  console.log("==", width);
  await page.evaluate(async () => {
    const at = () => newsroom.snapshot().posts.find((p) => p.id === "radio").state;
    const { actions } = newsroom.snapshot();
    const add = async (m) => { const r = await actions.addChannel(m, m === "dev" ? "DEV" : "Ghost"); await actions.connectChannel(r.value, {}); return r.value; };
    const [ghost, dev] = [await add("ghost"), await add("dev")];
    window.ids = { ghost, dev };
    const run = async (n, ...a) => { const r = await actions[n]("radio", ...a, at().contentRevision); if (!r.ok) console.error(n, r.error.message); };
    await run("setDestinations", [{ channelId: "blog", role: "MAIN", delayMinutes: 0 }, { channelId: ghost, role: "COPY", delayMinutes: 0 }, { channelId: dev, role: "COPY", delayMinutes: 0 }, { channelId: "x", role: "TEASER", delayMinutes: 30 }]);
    await run("editPost", { slug: null, excerpt: "Long summary. ".repeat(30), tags: ["one", "two", "three", "four", "five", "six"] });
  });
  await page.waitForTimeout(700);
  const review = async () => { if (width < 500) { await page.getByRole("tab", { name: "Review", exact: true }).click(); await page.waitForTimeout(150); } };
  await page.evaluate(() => document.getElementById("mh-tab-x").click());
  await page.waitForTimeout(500);
  await review();
  console.log("  not ready:", (await page.locator(".mh-do li").allInnerTexts()));
  await page.locator(".mh-do li button", { hasText: "address" }).click();
  await page.waitForTimeout(500);
  ok("the address has the keyboard", (await focus(page)) === "TEXTAREA Address", await focus(page));
  await page.screenshot({ path: `${OUT}goal-${width}.png` });
  await review();
  await page.locator(".mh-do li button", { hasText: "summaries" }).click();
  await page.waitForTimeout(500);
  ok("the summary has it", (await focus(page)) === "TEXTAREA Summary", await focus(page));
  await page.evaluate(() => document.getElementById("mh-tab-" + ids.dev).click());
  await page.waitForTimeout(500);
  const own = page.locator('[data-read="place"]');
  console.log("  on DEV's tab:", (await own.innerText()).replace(/\n/g, " | "));
  await page.screenshot({ path: `${OUT}dev-tab-${width}.png` });
  await own.getByRole("button", { name: "Go to the tags" }).click();
  await page.waitForTimeout(500);
  ok("the tags have it", (await focus(page)) === "TEXTAREA Tags", await focus(page));
  // M1
  await page.evaluate(async () => { const at = newsroom.snapshot().posts.find((p) => p.id === "radio").state; await newsroom.snapshot().actions.editPost("radio", { title: "" }, at.contentRevision); });
  await page.waitForTimeout(900);
  console.log("  “Add a title.” stands there", await page.getByText("Add a title.", { exact: true }).count(), "times, of which visible", await page.locator("text='Add a title.' >> visible=true").count());
  // M8
  await page.evaluate(() => (location.hash = "#/post/zip"));
  await page.waitForTimeout(700);
  console.log("  Substack post:", await page.locator('[data-read="slug"]').innerText().then((t) => t.replace(/\n+/g, " | ")));
  if (errors.length) console.log(errors);
  await browser.close();
}
{ // M3, M2: off the blog, and a channel that is off while the post is on its way
  const { browser, page, errors } = await open({ query: "as=noor&theme=light", hash: "#/post/glue" });
  const links = () => page.locator(".mh-deliveries a").allInnerTexts();
  console.log("before:", await links());
  await page.evaluate(() => newsroom.snapshot().actions.takeOffBlog("glue"));
  await page.waitForTimeout(700);
  console.log("off the blog:", await links());
  await page.evaluate(() => newsroom.snapshot().actions.setChannelEnabled("x", false));
  await page.evaluate(() => document.getElementById("mh-tab-x").click());
  await page.waitForTimeout(500);
  ok("nobody is told to remove a place that is out", !(await page.locator("body").innerText()).includes("remove it from the post"));
  if (errors.length) console.log(errors);
  await browser.close();
}
{ // a long post on X
  const { browser, page } = await open({ query: "as=noor&theme=light", hash: "#/post/battery" });
  await page.evaluate(async () => {
    const at = newsroom.snapshot().posts.find((p) => p.id === "battery").state;
    const r = await newsroom.snapshot().actions.editDestination("battery", "x", { text: "Words, and more words, until nobody reads on. ".repeat(12) }, at.contentRevision); if (!r.ok) console.error(r.error.message);
  });
  await page.waitForTimeout(700);
  const more = page.getByRole("button", { name: "Show more", exact: true });
  ok("X folds a long post", (await more.count()) === 1);
  await more.click();
  await page.waitForTimeout(200);
  ok("and unfolds it", (await more.count()) === 0);
  await browser.close();
}
