import { open, OUT } from "./lib.mjs";
const [, , width = "1440", theme = "light"] = process.argv;
const { browser, page, errors } = await open({ width: +width, height: 1000, query: `as=noor&theme=${theme}`, phone: +width < 500 });
const requests = [];
page.on("request", (r) => { if (!/localhost|^data:|^blob:/.test(r.url())) requests.push(r.url()); });
// connect more places, and one post that goes to all of them
const said = await page.evaluate(async () => {
  const ready = () => newsroom.snapshot();
  const { actions, modules } = ready();
  const have = new Set(ready().publication.state.channels.map((c) => c.moduleId));
  const out = [];
  for (const m of modules) {
    if (have.has(m.id)) continue;
    const r = await actions.addChannel(m.id, m.name, m.delivery.kind === "handoff" ? "https://medium.com/@putright" : undefined);
    out.push([m.id, r.ok ? r.value : r.error.message]);
    if (r.ok && m.delivery.kind === "piece") { const c = await actions.connectChannel(r.value, {}); if (!c.ok) out.push(c.error.message); }
  }
  return out;
});
const ids = Object.fromEntries(said);
const made = await page.evaluate(async ({ ids }) => {
  const ready = () => newsroom.snapshot();
  const { actions } = ready();
  const at = () => ready().posts.find((p) => p.id === "sewing").state;
  const out = [];
  const run = async (name, ...a) => { const r = await actions[name]("sewing", ...a, at().contentRevision); out.push(r.ok || `${name}: ${r.error.message}`); };
  const body = `Before the iron is warm, ask **three** things.\n\n![A mill, from the side](https://pictures.example.net/mill.png)\n\n## What to look for\n\nThe first text stands [on the blog]({link}). Say *|FNAME|* and {{ name }} <b>loud</b>.\n\n- One\n- Two\n\n> Wait for it.`;
  await run("editPost", { body, excerpt: "The parts are gone, so we wind our own springs.", tags: ["sewing", "parts", "C#", "zwei Wörter", "five", "six"] });
  const copy = (channelId) => ({ channelId, role: "COPY", delayMinutes: 60 });
  const short = "With @anna:  two spaces.\n  An indent, www.example.com and https://example.com/a. #repair\n\n{link}.";
  const tease = (channelId, text = short) => ({ channelId, role: "TEASER", delayMinutes: 2880, text });
  await run("setDestinations", [{ channelId: "blog", role: "MAIN", delayMinutes: 0 },
    ...["dev","wordpress","ghost","hashnode","medium","medium-import","mailchimp","buttondown"].map((m) => copy(ids[m])), copy("substack"),
    tease(ids.webhook), tease(ids.telegram), tease(ids.slack), tease("x"), tease("mastodon"), tease("bluesky"), tease("discord"), tease("linkedin")]);
  const file = new File([await (await fetch("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='600' height='400'%3E%3Crect width='600' height='400' fill='%23cf1f0d'/%3E%3C/svg%3E")).blob()], "red.png", { type: "image/png" });
  const canvas = Object.assign(document.createElement("canvas"), { width: 600, height: 400 });
  const pen = canvas.getContext("2d"); pen.fillStyle = "#cf1f0d"; pen.fillRect(0, 0, 600, 400); pen.fillStyle = "#fff"; pen.fillRect(200, 100, 200, 200);
  const png = new File([await new Promise((r) => canvas.toBlob(r, "image/png"))], "red.png", { type: "image/png" });
  const added = await actions.addMedia("sewing", png, { alt: "A white square on red", aiGenerated: true });
  out.push(added.ok || added.error.message);
  const cover = await actions.setCover("sewing", added.value.mediaId); out.push(cover.ok);
  return out;
}, { ids });
console.log(JSON.stringify(made));
await page.evaluate(() => (location.hash = "#/post/sewing"));
await page.waitForTimeout(900);
const names = { ...ids, blog: "blog", substack: "substack", x: "x", mastodon: "mastodon", bluesky: "bluesky", discord: "discord", linkedin: "linkedin" };
await page.addStyleTag({ content: ".mh-cx-preview{position:static!important} .mh-scroll{scroll-padding:0} .mh-slab, .mh-tabbar{display:none!important}" });
for (const [module, id] of Object.entries(names)) {
  await page.evaluate((id) => document.getElementById("mh-tab-" + id).click(), id);
  await page.waitForTimeout(250);
  if (+width < 500) await page.getByRole("tab", { name: "Preview", exact: true }).click();
  await page.evaluate(() => { const f = document.querySelector(".mh-cx-frame"); f.style.maxHeight = "none"; f.scrollIntoView(); });
  await page.locator(".mh-cx-preview").screenshot({ path: `${OUT}pv-${width}-${theme}-${module}.png` });
}
console.log("requests to other servers:", requests);
await page.evaluate((id) => document.getElementById("mh-tab-" + id).click(), "blog");
await page.waitForTimeout(300);
const load = page.getByRole("button", { name: /Load image from pictures\.example\.net/ }).first();
await load.scrollIntoViewIfNeeded();
await load.focus();
await page.keyboard.press("Enter");
await page.waitForTimeout(500);
console.log("after asking:", requests, "| focus:", await page.evaluate(() => document.activeElement.tagName));
const before = requests.length;
await page.evaluate((id) => document.getElementById("mh-tab-" + id).click(), ids.dev);
await page.waitForTimeout(400);
console.log("asked once, so it is there on DEV as well:", await page.locator(".mh-pv-prose img").count());
await page.getByRole("link", { name: "on the blog" }).click();
await page.waitForTimeout(300);
console.log("pages after a press on {link}:", page.context().pages().length);
if (errors.length) console.log(errors);
await browser.close();
