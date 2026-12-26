/**
 * A way through the whole app, with Noor on the left and Dario on the right: an
 * idea, a post from a slot, writing together, a review with a request for changes,
 * an approval, the Calendar and the Board, going out, a refused place, its repair.
 */
import { open, OUT, check, end } from "./lib.mjs";
const theme = process.argv[2] === "dark" ? "dark" : "light";
const { browser, page, errors } = await open({
  width: 1900,
  height: 950,
  query: `as=noor&with=dario&theme=${theme}`,
});
const noor = page.locator(".mh").nth(0),
  dario = page.locator(".mh").nth(1);
const go = async (hash) => {
  await page.evaluate((h) => (location.hash = h), hash);
  await page.waitForTimeout(900);
};
const shot = (name) => page.screenshot({ path: `${OUT}way-${name}.png` });
const find = (title) =>
  page.evaluate((title) => {
    const p = newsroom
      .snapshot()
      .posts.find((one) => one.state.title.includes(title));
    return p && { id: p.id, ...structuredClone(p.state) };
  }, title);
const wait = (ms) => page.waitForTimeout(ms);
/** Reads whatever is new, as a person would, until Approve is there. */
async function readAll(desk) {
  for (let n = 0; n < 40; n++) {
    await wait(500);
    const next = desk
      .getByRole("button", { name: /^(Read the|Look at) / })
      .locator("visible=true")
      .first();
    if ((await next.count()) === 0) {
      await wait(1100);
      if ((await next.count()) === 0) return n;
      continue;
    }
    await next.evaluate((el) => el.click());
  }
  return -1;
}
try {
  // 1. an idea
  await go("#/new");
  await noor.getByPlaceholder(/Just an idea/).fill("Why bikes squeak");
  await page.keyboard.press("Enter");
  await wait(900);
  check(
    "1. the idea is there",
    (await find("Why bikes squeak"))?.status === "IDEA",
  );
  // 2. a post from a slot
  await go("#/calendar");
  const free = noor
    .getByRole("link", { name: /is free|New post/ })
    .locator("visible=true");
  const slots = await free.evaluateAll((all) =>
    all.map((a) => a.getAttribute("href")).filter((h) => /#\/new\/\d/.test(h)),
  );
  check("2. a free slot leads to New post", slots.length > 0, slots);
  await go(slots[0]);
  await noor.getByLabel(/Title/).fill("A squeak and a drop of oil");
  await shot("2-new");
  await noor.getByRole("button", { name: "Start writing" }).click();
  await wait(1200);
  let post = await find("A squeak");
  check(
    "2. it is a draft in that slot",
    post?.status === "DRAFT" && post.schedule !== null,
    post?.schedule,
  );
  check(
    "2. both are on its page",
    /#\/post\//.test(await page.evaluate(() => location.hash)),
  );
  // 3. writing together
  const text = (desk) => desk.locator('textarea[aria-label="Text"]');
  await text(noor).click();
  await page.keyboard.type("Oil the hinge first.");
  await wait(1500);
  await text(dario).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\n\nThen listen again.");
  await text(noor).click();
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("Start small. ");
  await wait(3000);
  post = await find("A squeak");
  check(
    "3. both paragraphs are saved",
    /Start small\. Oil the hinge first\./.test(post.body) &&
      /Then listen again\./.test(post.body),
    post.body,
  );
  check(
    "3. both see the same text",
    (await text(noor).inputValue()) === (await text(dario).inputValue()),
  );
  await shot("3-together");
  // the texts of its teasers
  for (const { channelId } of post.destinations.filter(
    (d) => d.role === "TEASER",
  )) {
    await page.evaluate(
      async ([id, channelId]) => {
        const { actions, posts } = newsroom.snapshot();
        const { state } = posts.find((p) => p.id === id);
        const a = await actions.editDestination(
          id,
          channelId,
          { text: `Squeaks, solved on ${channelId}. {link}` },
          state.contentRevision,
        );
        if (!a.ok) throw new Error(a.error.message);
      },
      [post.id, channelId],
    );
  }
  await wait(700);
  // 4. a review with a request for changes
  await noor
    .getByRole("button", { name: "Ask for review" })
    .locator("visible=true")
    .first()
    .click();
  await wait(1000);
  post = await find("A squeak");
  check("4. it is in review", post.status === "IN_REVIEW", [
    post.status,
    await noor.locator(".mh-toasts").innerText(),
  ]);
  await dario
    .getByRole("button", { name: "Ask for changes" })
    .locator("visible=true")
    .first()
    .click();
  await page.keyboard.type("Say which oil.");
  await dario.getByRole("button", { name: "Send it back" }).click();
  await wait(1000);
  check(
    "4. Noor reads what should change",
    /Dario asked for a change[\s\S]*Say which oil/.test(await noor.innerText()),
  );
  await shot("4-changes");
  await text(noor).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\n\nSewing machine oil, no other.");
  await wait(1500);
  await noor
    .getByRole("button", { name: "Ask for review again" })
    .locator("visible=true")
    .first()
    .click();
  await wait(1200);
  // 5. an approval, after reading
  const approve = dario
    .getByRole("button", { name: "Approve", exact: true })
    .locator("visible=true");
  const isReady = await approve
    .first()
    .evaluate((el) => el.getAttribute("aria-disabled") !== "true")
    .catch(() => false);
  check("5. he can't approve before he has read Noor's change", !isReady);
  await dario
    .getByRole("button", { name: "Seen" })
    .locator("visible=true")
    .first()
    .click();
  await wait(400);
  const n = await readAll(dario);
  check(`5. and then what hasn't been on his screen (${n} presses)`, n >= 0);
  await shot("5-read");
  await approve.first().click();
  await wait(1000);
  post = await find("A squeak");
  if (post.status === "IN_REVIEW") {
    // Dario has written some of it, too, and that takes Noor's yes.
    check(
      "5. his own words wait for Noor",
      /waits for (you|Noor)/i.test(await noor.innerText()),
    );
    await noor
      .getByRole("button", { name: "Seen" })
      .locator("visible=true")
      .first()
      .click()
      .catch(() => {});
    await readAll(noor);
    await noor
      .getByRole("button", { name: "Approve", exact: true })
      .locator("visible=true")
      .first()
      .click();
    await wait(1000);
    post = await find("A squeak");
  }
  check("5. it is approved", post.status === "APPROVED", [
    post.status,
    await dario.locator(".mh-toasts").innerText(),
  ]);
  // 6. the Calendar and the Board
  await go("#/calendar");
  const before = post.schedule.slotAt;
  const card = noor
    .locator(`[data-movable="${post.id}"]`)
    .locator("visible=true")
    .first();
  if ((await card.count()) === 0) {
    await noor
      .getByRole("button", { name: /Next|later/i })
      .first()
      .click()
      .catch(() => {});
    await wait(600);
  }
  await card.locator("a").first().focus();
  await page.keyboard.press("m");
  await wait(300);
  await page.keyboard.press("ArrowRight");
  await wait(300);
  await shot("6-moving");
  await page.keyboard.press("Enter");
  await wait(1200);
  post = await find("A squeak");
  check(
    "6. it has another slot, by keys",
    post.schedule && post.schedule.slotAt !== before,
    [before, post.schedule?.slotAt],
  );
  check("6. and is still approved", post.status === "APPROVED");
  await go("#/board");
  await wait(400);
  const stepOf = (desk) =>
    desk
      .locator(`[data-movable="${post.id}"]`)
      .first()
      .evaluate((el) => el.closest("[data-step]")?.dataset.step);
  check(
    "6. both boards say the same",
    (await stepOf(noor)) === "APPROVED" && (await stepOf(dario)) === "APPROVED",
  );
  const idea = await find("Why bikes squeak");
  await noor.locator(`[data-movable="${idea.id}"] a`).first().focus();
  await page.keyboard.press("m");
  await wait(300);
  await shot("6-board");
  await page.keyboard.press("Escape");
  await wait(300);
  // 7. going out, with a place that refuses it
  const teaser = post.destinations.at(-1).channelId;
  await page.evaluate(
    ([at, id]) => {
      newsroom.refuseNext(id);
      const { offset } = newsroom.snapshot();
      newsroom.skip(Date.parse(at) - Date.now() - offset + 500);
      newsroom.tick();
    },
    [post.schedule.slotAt, teaser],
  );
  await wait(3500);
  await page.evaluate(() => {
    newsroom.skip(31 * 60_000);
    newsroom.tick();
  });
  await wait(3500);
  post = await find("A squeak");
  const main = post.destinations[0].channelId;
  const of = (id) => post.deliveries.find((d) => d.channelId === id)?.status;
  check(
    "7. the main place has it",
    of(main) === "SENT",
    post.deliveries.map((d) => [d.channelId, d.status]),
  );
  check(
    "7. the teaser was refused",
    of(teaser) === "FAILED",
    post.deliveries.map((d) => [d.channelId, d.status]),
  );
  await go("#/desk");
  check(
    "7. the Desk asks for a person",
    /didn’t take it/.test(await noor.innerText()),
  );
  await shot("7-desk");
  // 8. its repair
  await go(`#/post/${post.id}/${teaser}`);
  const form = noor.getByRole("region", { name: /^Change it for/ });
  await form.getByLabel("Text").fill("Another try: squeaks, solved.");
  await wait(400);
  await shot("8-repair");
  await form.getByRole("button", { name: "Ask for its approval" }).click();
  await wait(1000);
  await go("#/desk");
  await dario
    .locator("li")
    .filter({ hasText: "A squeak" })
    .getByRole("button", { name: "Read it here" })
    .first()
    .click();
  await wait(800);
  await shot("8-approve");
  await readAll(dario);
  await dario
    .getByRole("button", { name: "Approve", exact: true })
    .locator("visible=true")
    .first()
    .click();
  await wait(900);
  await page.evaluate(() => newsroom.tick());
  await wait(2500);
  await page.evaluate(() => newsroom.tick());
  await wait(500);
  post = await find("A squeak");
  check(
    "8. it is there now",
    of(teaser) === "SENT",
    post.deliveries.map((d) => [d.channelId, d.status, d.error]),
  );
  await go(`#/post/${post.id}`);
  await shot("9-out");
} catch (error) {
  check("runs through", false, String(error).slice(0, 500));
  await shot("fail");
}
const real = errors.filter((e) => !/duplicate view-transition-name/.test(e));
check("no errors", real.length === 0, real.join("\n").slice(0, 600));
await browser.close();
end();
