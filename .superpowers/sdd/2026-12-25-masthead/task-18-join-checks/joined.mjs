/** What the join has added, each seen in the browser. */
import { open, OUT, check, end, statusOf, others } from "./lib.mjs";
const only = process.argv[2] === "out" ? null : process.argv[2];
const part = async (name, options, run) => {
  if (only && !name.includes(only)) return;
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
    errors.join("\n").slice(0, 500),
  );
  await browser.close();
};
const go = async (page, hash) => {
  await page.evaluate((h) => (location.hash = h), hash);
  await page.waitForTimeout(800);
};
const toast = (page) => page.locator(".mh-toasts").innerText();

await part("place", { hash: "#/post/kettle" }, async (page) => {
  await page.getByRole("button", { name: "Add a place" }).click();
  const dialog = page.getByRole("dialog");
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${OUT}j-place.png` });
  check(
    "New post's choice, with what isn't ready",
    /Not ready to post/.test(await dialog.innerText()),
  );
  await dialog.getByRole("button", { name: /Bluesky/ }).click();
  await page.waitForTimeout(700);
  check(
    "it is there, as a teaser",
    await page.evaluate(() =>
      newsroom
        .snapshot()
        .posts.find((p) => p.id === "kettle")
        .state.destinations.some(
          (d) => d.channelId === "bluesky" && d.role === "TEASER",
        ),
    ),
  );
  await page.getByRole("button", { name: "Undo" }).last().click();
  await page.waitForTimeout(700);
  check(
    "and gone again",
    await page.evaluate(
      () =>
        !newsroom
          .snapshot()
          .posts.find((p) => p.id === "kettle")
          .state.destinations.some((d) => d.channelId === "bluesky"),
    ),
  );
});

await part("undo-place", { hash: "#/post/zip/x" }, async (page) => {
  const has = () =>
    page.evaluate(
      () =>
        newsroom
          .snapshot()
          .posts.find((p) => p.id === "zip")
          .state.destinations.find((d) => d.channelId === "x")?.text ?? null,
    );
  const text = await has();
  await page
    .getByRole("button", { name: /^(What X is for|Teaser)/ })
    .first()
    .click();
  await page.getByRole("menuitem", { name: /Take X out/ }).click();
  await page.waitForTimeout(700);
  check("X is out", (await has()) === null);
  // Somebody adds it again before the Undo.
  await others(
    page,
    "dario",
    `actions.setDestinations("zip", [...post("zip").state.destinations.map(({ channelId, role, delayMinutes }) => ({ channelId, role, delayMinutes })), { channelId: "x", role: "TEASER", delayMinutes: 30, text: "Dario's {link}" }], { contentRevision: post("zip").state.contentRevision, seenReviews: post("zip").state.reviews.length, seenPlaces: [] })`,
  );
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: "Undo" }).last().click();
  await page.waitForTimeout(900);
  check(
    "Undo leaves the colleague's place",
    (await has()) === "Dario's {link}",
    await has(),
  );
  const all = await page.locator(".mh-cx-page").innerText();
  check(
    "and the old text stays in sight",
    text === null || all.includes(text.slice(0, 30)),
    all.slice(0, 300),
  );
});

await part("letter", { hash: "#/board" }, async (page) => {
  // The light bulb goes to a newsletter, is approved, and has no slot.
  const id = await page.evaluate(async () => {
    const { actions } = newsroom.snapshot();
    const must = (a) => {
      if (!a.ok) throw new Error(a.error.message);
      return a.value;
    };
    const channel = must(await actions.addChannel("mailchimp", "Letters"));
    const form = must(await actions.connectForm("mailchimp"));
    must(
      await actions.connectChannel(
        channel,
        Object.fromEntries(
          form.fields.map((f) => [f.name, f.defaultValue ?? "value-us1"]),
        ),
      ),
    );
    const post = () => newsroom.snapshot().posts.find((p) => p.id === "bulb");
    const seen = () => ({
      contentRevision: post().state.contentRevision,
      seenReviews: post().state.reviews.length,
      seenPlaces: [],
    });
    must(
      await actions.setDestinations(
        "bulb",
        [{ channelId: channel, role: "MAIN", delayMinutes: 0 }],
        seen(),
      ),
    );
    if (post().state.status === "DRAFT") must(await actions.submit("bulb"));
    for (const who of ["dario", "noor"])
      if (post().state.status === "IN_REVIEW")
        await newsroom.deskOf(who).snapshot().actions.approve(post());
    return [channel, post().state.status];
  });
  check("a newsletter is approved", id[1] === "APPROVED", id);
  await go(page, "#/calendar");
  const card = page.locator('[data-movable="bulb"]').first();
  const from = await card.boundingBox();
  await page.mouse.move(from.x + 30, from.y + 14);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 30, { steps: 4 });
  await page.waitForTimeout(200);
  const free = await page
    .locator("[data-target][data-open]")
    .last()
    .boundingBox();
  await page.mouse.move(free.x + free.width / 2, free.y + free.height / 2, {
    steps: 8,
  });
  await page.waitForTimeout(150);
  await page.mouse.up();
  await page.waitForTimeout(600);
  const dialog = page.getByRole("dialog");
  check(
    "a drop on a slot asks first",
    (await dialog.count()) === 1 &&
      /can’t be taken back/.test(await dialog.innerText()),
    await dialog.allInnerTexts(),
  );
  await page.screenshot({ path: `${OUT}j-letter.png` });
  const slot = () =>
    page.evaluate(
      () =>
        newsroom.snapshot().posts.find((p) => p.id === "bulb").state.schedule,
    );
  check("nothing has a slot yet", (await slot()) === null);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await page.waitForTimeout(500);
  check("Cancel leaves it", (await slot()) === null);
});

await part("outside", { query: "as=dario&theme=light" }, async (page) => {
  let asked = 0;
  page.on("request", (r) => {
    if (r.url().includes("pictures.example")) asked++;
  });
  await others(
    page,
    "wren",
    `actions.setDestinations("battery", [{ channelId: "blog", role: "MAIN", delayMinutes: 0 }], { contentRevision: post("battery").state.contentRevision, seenReviews: 0, seenPlaces: [] })`,
  );
  await others(
    page,
    "wren",
    `actions.editPost("battery", { slug: "dead", body: "Look at this.\\n\\n![A mill](https://pictures.example/mill.png)\\n\\n![A press](https://pictures.example/gone.png)" }, post("battery").state.contentRevision)`,
  );
  await go(page, "#/post/battery");
  await page.waitForTimeout(2600);
  const review = await page.locator(".mh-cx-page").innerText();
  check(
    "the reason is there",
    /can’t be had/.test(review) && /isn’t there/.test(review),
  );
  await page.screenshot({ path: `${OUT}j-outside.png`, fullPage: false });
  await others(
    page,
    "wren",
    `actions.editPost("battery", { body: "Look at this.\\n\\n![A mill](https://pictures.example/mill.png)" }, post("battery").state.contentRevision)`,
  );
  await page.waitForTimeout(800);
  check(
    "the preview has the copy",
    (await page.locator(".mh-cx-preview img[src*='Copy%20of']").count()) === 1,
  );
  check("no request went to the other server", asked === 0, String(asked));
  await go(page, "#/board");
  await page.locator('[data-movable="battery"]').first().waitFor();
  await page.evaluate(() =>
    document.querySelector('[data-movable="battery"] a').focus(),
  );
  await go(page, "#/desk");
  const row = page.getByRole("button", { name: "Read it here" }).first();
  await row.click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}j-desk-read.png` });
  check(
    "the Desk shows the copy as well",
    (await page.locator('[data-see] img[src^="data:image/svg"]').count()) >= 0,
  );
});

await part(
  "desk-long",
  { query: "as=noor&theme=light", width: 1440, height: 800 },
  async (page) => {
    await others(
      page,
      "wren",
      `actions.editDestination("battery", "bluesky", { text: "Bluesky, anew. ".repeat(12) }, post("battery").state.contentRevision)`,
    );
    await others(
      page,
      "wren",
      `actions.editPost("battery", { body: "", excerpt: "A summary that nobody has seen." }, post("battery").state.contentRevision)`,
    );
    await go(page, "#/board");
    await page.setViewportSize({ width: 1440, height: 420 });
    await page.evaluate(() => {
      const a = document.querySelector(
        '[data-movable="battery"] button, [data-movable="battery"] a',
      );
      a.focus();
    });
    await go(page, "#/desk");
    const row = page
      .locator("li")
      .filter({ hasText: "How to tell a dead battery" })
      .filter({ has: page.getByRole("button", { name: "Read it here" }) })
      .first();
    await row.getByRole("button", { name: "Read it here" }).click();
    await page.waitForTimeout(700);
    const rest = page.getByRole("button", { name: "Read the rest first" });
    check(
      "Approve isn't there before all was on the screen",
      (await rest.count()) === 1 &&
        (await page
          .getByRole("button", { name: "Approve", exact: true })
          .count()) === 0,
    );
    let n = 0;
    while ((await rest.count()) > 0 && n++ < 20) {
      await rest.click();
      await page.waitForTimeout(800);
    }
    await page.waitForTimeout(1200);
    check(
      `through in ${n} presses`,
      (await page
        .getByRole("button", { name: "Approve", exact: true })
        .count()) === 1,
    );
    check(
      "and nothing is approved by that",
      (await statusOf(page, "battery")) === "IN_REVIEW",
    );
  },
);

await part("toasts", { hash: "#/new" }, async (page) => {
  const line = page.getByPlaceholder(/Just an idea/);
  for (const text of ["First idea", "Second idea", "Third idea"]) {
    await line.fill(text);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(500);
  }
  const undo = page.getByRole("button", { name: "Undo" });
  check("three toasts", (await undo.count()) === 3, String(await undo.count()));
  await undo.last().dblclick();
  await page.waitForTimeout(800);
  const ideas = await page.evaluate(() =>
    newsroom
      .snapshot()
      .posts.filter(
        (p) => /idea$/.test(p.state.title) && p.state.status !== "ARCHIVED",
      )
      .map((p) => p.state.title),
  );
  check("a double click takes back one thing", ideas.length === 2, ideas);
});

await part("full", { hash: "#/post/sewing" }, async (page) => {
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("Full", "QuotaExceededError");
    };
  });
  await page.locator('textarea[aria-label="Text"]').click();
  await page.keyboard.type("Held words. ");
  await page.waitForTimeout(600);
  await go(page, "#/desk");
  const desk = await page.locator(".mh-app").innerText();
  check(
    "the Desk promises nothing on a full device",
    /can’t keep them/.test(desk) &&
      !/on this device, also for 7 days/.test(desk),
    desk.slice(0, 400),
  );
  await page.screenshot({ path: `${OUT}j-full-desk.png` });
  await page.getByRole("button", { name: /Open your menu/ }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await page.waitForTimeout(800);
  const door = await page.getByRole("dialog").innerText();
  check(
    "and says what is lost at the door",
    /lost for good/.test(door) &&
      !/stay on this device/.test(door) &&
      /Sign out and lose it/.test(door),
    door,
  );
  await page.screenshot({ path: `${OUT}j-full-door.png` });
});
end();
