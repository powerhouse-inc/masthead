import { open, OUT } from "./lib.mjs";
import { ok } from "./c1.mjs";
const LONG = Array.from({ length: 45 }, (_, i) => `Paragraph ${i + 1}. ` + "We looked at the joint again and it held, as it should have done all along. ".repeat(3)).join("\n\n");
const get = (page) => page.evaluate(() => newsroom.snapshot().posts.find((p) => p.id === "solder").state);
/** Changes as Noor, each saved, then Dario opens it. */
async function start(size, changes, before = []) {
  const opened = await open({ ...size, query: "as=noor&theme=light", phone: size.width < 500 });
  const { page } = opened;
  const answers = await page.evaluate(async ([before, changes]) => {
    const post = () => newsroom.snapshot().posts.find((p) => p.id === "solder");
    const run = async (list) => {
      const out = [];
      for (const [name, ...input] of list) {
        const { actions } = newsroom.snapshot();
        const rev = post().state.contentRevision;
        const r = await actions[name]("solder", ...input, rev);
        out.push(r.ok || `${name}: ${r.error.message}`);
      }
      return out;
    };
    newsroom.become("noor");
    let said = [];
    if (before.length) {
      said = await run(before);
      if (post().state.status !== "IN_REVIEW") said.push((await newsroom.snapshot().actions.submit("solder")).ok);
      newsroom.become("dario");
      said.push((await newsroom.snapshot().actions.approve(post())).ok, post().state.status);
      newsroom.become("noor");
    }
    said.push(...await run(changes));
    if (post().state.status !== "IN_REVIEW") await newsroom.snapshot().actions.submit("solder");
    newsroom.become("dario");
    return said;
  }, [before, changes]);
  const bad = answers.filter((one) => typeof one === "string" && one !== "APPROVED");
  if (bad.length) console.log("  set-up:", bad);
  await page.evaluate(() => (location.hash = "#/post/solder"));
  await page.waitForTimeout(1300);
  return opened;
}
const approve = (page) => page.getByRole("button", { name: "Approve", exact: true }).locator("visible=true");
const read = (page) => page.getByRole("button", { name: /^(Read|Look at) / }).locator("visible=true");
async function walk(page, most = 60) {
  const labels = [];
  for (let i = 0; i < most; i++) {
    if (await approve(page).count()) return labels;
    const button = read(page).last();
    const label = (await button.innerText().catch(() => "")).trim();
    if (label && label !== labels.at(-1)) labels.push(label);
    if (label) await button.click().catch(() => {});
    await page.waitForTimeout(700);
  }
  return [...labels, "NEVER APPROVE"];
}
const wide = { width: 1440, height: 900 }, phone = { width: 390, height: 844 };
for (const size of [wide, phone]) {
  console.log("==", size.width);
  { // far down a long text
    const { browser, page, errors } = await start(size, [["editPost", { body: LONG.replace("Paragraph 44. We looked", "Paragraph 44. We never looked") }]], [["editPost", { body: LONG }]]);
    ok("no Approve while the new word is far below", !(await approve(page).count()), await approve(page).count());
    await page.waitForTimeout(1500);
    ok("nor after waiting", !(await approve(page).count()));
    await page.screenshot({ path: `${OUT}long-${size.width}.png` });
    console.log("  ", await walk(page));
    await page.screenshot({ path: `${OUT}long-${size.width}-end.png` });
    if (errors.length) console.log(errors);
    await browser.close();
  }
  { // the last paragraph is gone, an address, a summary, tags, a description
    const alt = await (async () => 1)();
    const { browser, page, errors } = await start(size, [
      ["editPost", { body: "Before the iron is warm, ask three things.\n\nCan you see the fault? Is the part still sold? Will the joint move when the thing is used?", slug: "solder-or-not", excerpt: "Ask before you heat it.", tags: ["electronics", "tools"] }],
      ["describeMedia", "solder-cover", "A circuit board with two red joints"],
      ["editDestination", "x", { withoutMedia: true }],
    ]);
    ok("no Approve", !(await approve(page).count()));
    console.log("  ", await page.locator(".mh-news-list").innerText().catch(() => "-"));
    await page.screenshot({ path: `${OUT}many-${size.width}.png` });
    console.log("  ", await walk(page));
    await page.screenshot({ path: `${OUT}many-${size.width}-end.png` });
    if (errors.length) console.log(errors);
    await browser.close();
  }
  { // a new place, and a teaser that is made from the title
    const { browser, page, errors } = await start(size, [
      ["setDestinations", [{ channelId: "blog", role: "MAIN", delayMinutes: 0 }, { channelId: "x", role: "TEASER", delayMinutes: 30 }, { channelId: "mastodon", role: "TEASER", delayMinutes: 30 }, { channelId: "discord", role: "TEASER", delayMinutes: 60 }]],
      ["editPost", { title: "Is this worth soldering? Four questions to ask first" }],
    ]);
    console.log("  ", await walk(page));
    await page.screenshot({ path: `${OUT}place-${size.width}-end.png` });
    if (errors.length) console.log(errors);
    await browser.close();
  }
  { // no place shows the post's own text any more
    const { browser, page, errors } = await start(size, [
      ["editPost", { body: "Words that nobody shows." }],
      ["editDestination", "blog", { text: "Only for the blog, and that is all." }],
    ]);
    console.log("  ", await walk(page));
    await page.screenshot({ path: `${OUT}hidden-${size.width}-end.png` });
    if (errors.length) console.log(errors);
    await browser.close();
  }
}
{ // a first review, all of it new, by keyboard, and impatient presses
  const { browser, page, errors } = await open({ ...wide, query: "as=dario&theme=light", hash: "#/post/battery" });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}first-1440.png` });
  const status = () => page.evaluate(() => newsroom.snapshot().posts.find((p) => p.id === "battery").state.status);
  await read(page).last().focus();
  for (let i = 0; i < 30; i++) { await page.keyboard.press("Enter"); await page.waitForTimeout(60); }
  ok("30 quick presses don't approve", (await status()) === "IN_REVIEW", await status());
  console.log("   focus:", await page.evaluate(() => [document.activeElement.tagName, document.activeElement.innerText?.slice(0, 40)]));
  const labels = [];
  for (let i = 0; i < 20 && (await status()) === "IN_REVIEW"; i++) {
    if (await approve(page).count()) break;
    await page.keyboard.press("Enter");
    labels.push(await read(page).last().innerText().catch(() => ""));
    await page.waitForTimeout(700);
  }
  console.log("   by keyboard:", labels, await status());
  await page.waitForTimeout(1300);
  console.log("   focus:", await page.evaluate(() => [document.activeElement.className, document.activeElement.innerText?.slice(0, 40)]));
  await page.keyboard.press("Tab");
  console.log("   then Tab:", await page.evaluate(() => document.activeElement.innerText));
  if (errors.length) console.log(errors);
  await browser.close();
}
{ // the ledger opens the tab with that person's words
  const { browser, page } = await start(wide, [["editDestination", "mastodon", { text: "Three questions, and a new one of mine. {link}" }]]);
  await page.getByRole("button", { name: /Noor’s words/ }).click();
  await page.waitForTimeout(700);
  ok("Noor's words open Mastodon", (await page.locator(".mh-places [aria-selected=true]").innerText()).startsWith("Mastodon"));
  ok("and are marked", (await page.locator(".mh-new[data-shown]").count()) > 0);
  await page.getByRole("button", { name: /Wren’s words/ }).click();
  await page.waitForTimeout(400);
  console.log("  ", await page.locator(".mh-toast, [class*=toast]").allInnerTexts());
  await browser.close();
}
