/** Points of the reviews that only a browser shows. */
import { open, OUT, check, end, others } from "./lib.mjs";
const part = async (name, options, run) => {
  const { browser, page, errors } = await open({
    query: "as=noor&theme=light",
    ...options,
  });
  try {
    await run(page);
  } catch (error) {
    check(`${name} runs through`, false, String(error).slice(0, 300));
    await page.screenshot({ path: `${OUT}fail-${name}.png` });
  }
  check(
    `${name}: no errors`,
    errors.length === 0,
    errors.join("\n").slice(0, 400),
  );
  await browser.close();
};
await part("rewrite", {}, async (page) => {
  await page.evaluate(async () => {
    newsroom.refuseNext("x");
    const { offset } = newsroom.snapshot();
    newsroom.skip(Date.parse("2027-01-12T10:00:01Z") - Date.now() - offset);
    newsroom.tick();
    for (const wait of [2000, 31 * 60_000, 2000]) {
      newsroom.skip(wait);
      newsroom.tick();
    }
  });
  await page.evaluate(() => (location.hash = "#/post/sewing/x"));
  await page.waitForTimeout(900);
  const form = page.getByRole("region", { name: /^Change it for/ });
  if ((await form.count()) === 0) {
    console.log(
      "    ",
      await page.evaluate(() =>
        JSON.stringify(
          newsroom
            .snapshot()
            .posts.find((p) => p.id === "sewing")
            .state.deliveries.map((d) => [d.channelId, d.status, d.error]),
        ),
      ),
    );
    await page.screenshot({ path: `${OUT}p-rewrite-0.png` });
  }
  await form.getByLabel("Text").fill("Noor's new words for X {link}");
  await page.waitForTimeout(400);
  const answer = await others(
    page,
    "dario",
    `actions.changeRefused("sewing", "x", { text: "Dario was faster {link}" }, post("sewing").state.deliveries.find((d) => d.channelId === "x").at)`,
  );
  check("Dario's text is taken", answer.ok, answer);
  await page.waitForTimeout(900);
  const text = await page.locator("#mh-cx-notices").innerText();
  check(
    "Noor's words stay in sight, with Copy",
    /Noor's new words for X/.test(text) &&
      /Copy/.test(text) &&
      /somebody has gone on with it/.test(text),
    text,
  );
  await page.screenshot({ path: `${OUT}p-rewrite.png` });
});
await part(
  "form",
  { query: "as=dario&theme=light", hash: "#/post/kettle" },
  async (page) => {
    await page
      .locator(".mh-cx-review")
      .getByRole("button", { name: "Ask for changes" })
      .click();
    await page.keyboard.type("Half a thought");
    await others(
      page,
      "noor",
      `actions.withdraw("kettle", { status: "IN_REVIEW", contentRevision: post("kettle").state.contentRevision, seenReviews: post("kettle").state.reviews.length })`,
    );
    await page.waitForTimeout(700);
    const field = page
      .locator(".mh-cx-review")
      .getByLabel("What should change?");
    check(
      "the form stays when the post moves on",
      (await field.inputValue()) === "Half a thought",
    );
    check(
      "and offers to keep the words",
      (await page
        .getByRole("button", { name: "Keep it as a comment" })
        .count()) === 1,
    );
  },
);
await part("line", { hash: "#/post/sewing" }, async (page) => {
  await page
    .getByRole("button", { name: "Move it, or publish it now" })
    .click();
  await page.waitForTimeout(200);
  await page.keyboard.press("Escape");
  await page
    .locator(".mh-cx-review")
    .getByPlaceholder(/Write a note/)
    .fill("x");
  await page
    .locator(".mh-cx-review")
    .getByPlaceholder(/Write a note/)
    .press("Enter");
  await page.waitForTimeout(700);
  await page
    .getByRole("button", { name: /^Remove the note/ })
    .last()
    .click();
  await page.waitForTimeout(500);
  await page.locator('textarea[aria-label="Text"]').click();
  await page.keyboard.type("Held. ");
  await page.waitForTimeout(700);
  const [toast, line] = await page.evaluate(() => [
    document.querySelector(".mh-toast")?.getBoundingClientRect().bottom,
    document.querySelector(".mh-state")?.getBoundingClientRect().top,
  ]);
  check(
    "a toast stands above the state line",
    toast !== undefined && line !== undefined && toast <= line,
    [toast, line],
  );
});
await part("keys", { hash: "#/new", width: 390, height: 844 }, async (page) => {
  const idea = page.getByRole("button", { name: "Just an idea?" });
  if (await idea.count()) await idea.click();
  const line = page.getByLabel("Just an idea?");
  await line.fill("An idea");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(700);
  await page.getByRole("button", { name: "Start writing" }).focus();
  await page.evaluate(() => {
    const s = document.querySelector(".mh-scroll");
    s.scrollTo(0, s.scrollHeight);
  });
  await page.waitForTimeout(300);
  await page.keyboard.press("Shift+Tab");
  await page.getByRole("button", { name: "Start writing" }).focus();
  await page.getByRole("button", { name: "Undo" }).last().focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);
  const at = await page.evaluate(() => [
    document.activeElement.tagName,
    document.activeElement.textContent.slice(0, 40),
  ]);
  check(
    "after an Undo by keys the focus is on the heading, not on Start writing",
    at[0] === "H1",
    at,
  );
  const count = await page.evaluate(() => newsroom.snapshot().posts.length);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);
  check(
    "and one Enter too many makes nothing",
    (await page.evaluate(() => newsroom.snapshot().posts.length)) === count,
  );
  await line.fill("Another idea");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(700);
  await page.evaluate(() => {
    const s = document.querySelector(".mh-scroll");
    s.scrollTo(0, s.scrollHeight);
  });
  await page.waitForTimeout(300);
  const before = await page.evaluate(
    () => document.querySelector(".mh-scroll").scrollTop,
  );
  await page.getByRole("button", { name: "Undo" }).last().click();
  await page.waitForTimeout(600);
  const after = await page.evaluate(
    () => document.querySelector(".mh-scroll").scrollTop,
  );
  check(
    "an Undo by click doesn't scroll the page",
    Math.abs(after - before) < 5,
    [before, after],
  );
});
end();
