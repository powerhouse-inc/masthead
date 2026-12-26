import { open, OUT } from "./lib.mjs";
const ok = (name, is, more = "") =>
  console.log(is ? "ok  " : "FAIL", name, is ? "" : more);
const { browser, page, errors } = await open({
  width: 1440,
  query: "as=noor&theme=light",
  hash: "#/post/kettle",
});
const review = page.locator(".mh-cx-review");
// a colleague changes it while Noor reads
await page.evaluate(async () => {
  const a = newsroom.deskOf("dario").snapshot().actions;
  const p = newsroom.snapshot().posts.find((x) => x.id === "kettle");
  await a.editPost(
    "kettle",
    { body: p.state.body + "\n\nDario adds this." },
    p.state.contentRevision,
  );
});
await page.waitForTimeout(500);
ok(
  "the news stand in the line of the status",
  /Dario changed the text/.test(await page.locator(".mh-news").innerText()),
);
await page.screenshot({ path: OUT + "news.png" });
ok(
  "the verdict waits for reading it",
  /Read what is new first/.test(await review.innerText()),
  await review.innerText(),
);
await page.getByRole("button", { name: "Show me" }).click();
await page.waitForTimeout(300);
ok(
  "his words stand out",
  (await page.locator(".mh-new[data-shown]").allInnerTexts())
    .join("")
    .includes("Dario adds this."),
);
await page.screenshot({ path: OUT + "shown.png" });
// the preview follows the cursor
const box = page.getByRole("textbox", { name: "Text", exact: true });
await box.click();
await page.keyboard.press("Control+End");
await page.waitForTimeout(400);
ok(
  "the preview follows the cursor",
  (await page.locator(".mh-cx-frame").evaluate((e) => e.scrollTop)) > 200,
);
await page.keyboard.press("Control+Home");
await page.waitForTimeout(400);
ok(
  "and back",
  (await page.locator(".mh-cx-frame").evaluate((e) => e.scrollTop)) < 400,
);
// no place at all
const id = await page.evaluate(async () => {
  const a = newsroom.snapshot().actions;
  const r = await a.createPost({
    title: "",
    status: "DRAFT",
    destinations: [],
  });
  return r.value.postId;
});
await page.evaluate((i) => (location.hash = "#/post/" + i), id);
await page.waitForTimeout(700);
await page.screenshot({ path: OUT + "noplace.png" });
ok(
  "a post without a place says so",
  /Choose where the post goes/.test(await page.locator("main").innerText()),
);
await page.getByRole("textbox", { name: "Headline" }).fill("A new one");
await page.keyboard.press("Enter");
await page.keyboard.type("Text");
await page.waitForTimeout(1500);
const s = await page.evaluate(
  (i) => newsroom.snapshot().posts.find((p) => p.id === i).state,
  id,
);
ok(
  "Enter goes on to the text, and the address follows",
  s.title === "A new one" && s.slug === "a-new-one" && s.body === "Text",
  JSON.stringify([s.title, s.slug, s.body]),
);
// a newsletter
const letter = await page.evaluate(async () => {
  const a = newsroom.snapshot().actions;
  const c = await a.addChannel("mailchimp", "Letters");
  await a.connectChannel(c.value, {
    apiKey: "x",
    key: "x",
    audience: "x",
    from: "x",
  });
  const r = await a.createPost({
    title: "News",
    status: "DRAFT",
    destinations: [{ channelId: c.value, role: "MAIN", delayMinutes: 0 }],
  });
  const p = newsroom.snapshot().posts.find((x) => x.id === r.value.postId);
  const e = await a.editPost(
    p.id,
    { body: "Hello", slug: "news", excerpt: "E" },
    p.state.contentRevision,
  );
  const sub = await a.submit(p.id);
  newsroom.become("dario");
  return [r.value.postId, c, e, sub];
});
await page.evaluate((i) => (location.hash = "#/post/" + i), letter[0]);
await page.waitForTimeout(700);
ok(
  "it is in review",
  /In review/.test(await page.locator("main").innerText()),
  JSON.stringify(letter).slice(0, 600),
);
await page.locator(".mh-when").click();
await page.getByRole("radio").first().check();
await page.getByRole("button", { name: "Take this time" }).click();
await page.waitForTimeout(700);
const walked = [];
while (!(await review.getByRole("button", { name: "Approve", exact: true }).count())) {
  const next = review.getByRole("button", { name: /^(Read|Look at) / }).last();
  const label = await next.innerText().catch(() => null);
  if (label && label !== walked.at(-1)) walked.push(label);
  await next.click().catch(() => null);
  await page.waitForTimeout(700);
}
console.log("     read first:", walked.join(" · "));
await review.getByRole("button", { name: "Approve", exact: true }).click();
await page.waitForTimeout(400);
await page.screenshot({ path: OUT + "inbox.png" });
ok(
  "before a newsletter it asks once more",
  /can’t be taken back/.test(await page.locator("dialog").innerText()),
);
await page.getByRole("button", { name: "Approve it" }).click();
await page.waitForTimeout(700);
ok(
  "then it is approved",
  (await page.evaluate(
    (i) => newsroom.snapshot().posts.find((p) => p.id === i).state.status,
    letter[0],
  )) === "APPROVED",
);
// an author on somebody else's post
await page.evaluate(() => {
  newsroom.become("mika");
  location.hash = "#/post/kettle";
});
await page.waitForTimeout(800);
await page.screenshot({ path: OUT + "mika.png" });
ok(
  "an author can only read it",
  (await page
    .getByRole("textbox", { name: "Text", exact: true })
    .evaluate((e) => e.readOnly)) &&
    /Only Dario and editors/.test(await page.locator("main").innerText()),
);
console.log(errors.join("\n").slice(0, 1500));
await browser.close();
