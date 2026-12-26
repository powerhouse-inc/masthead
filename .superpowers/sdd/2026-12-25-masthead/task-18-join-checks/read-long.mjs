/** "Read …" gets through a text of any length, at every width, and by keyboard. */
import { open, OUT, check, end, statusOf } from "./lib.mjs";
const only = process.argv[2] === "out" ? null : process.argv[2];
for (const [width, height, theme] of [
  [1440, 900, "light"],
  [1440, 800, "dark"],
  [1024, 768, "light"],
  [390, 844, "light"],
  [667, 375, "light"],
]) {
  if (only && only !== String(width)) continue;
  const { browser, page, errors } = await open({
    width,
    height,
    query: `as=noor&theme=${theme}`,
  });
  // A first draft of 30 paragraphs by Wren, in review.
  await page.evaluate(async () => {
    const { actions, posts } = newsroom.deskOf("wren").snapshot();
    const post = posts.find((one) => one.id === "battery");
    const body = Array.from(
      { length: 30 },
      (_, i) =>
        `Paragraph ${i + 1}. ${"The part that fails most is the thermostat in the handle and it costs less than a coffee here. ".repeat(3)}`,
    ).join("\n\n");
    const all = post.state.destinations.map(
      ({ channelId, role, delayMinutes }) => ({
        channelId,
        role,
        delayMinutes,
      }),
    );
    let answer = await actions.setDestinations(
      "battery",
      [
        { channelId: "blog", role: "MAIN", delayMinutes: 0 },
        ...all.map((one) => ({
          ...one,
          role: "TEASER",
          delayMinutes: 30,
          text: `Read it on ${one.channelId}: {link}`,
        })),
      ],
      post.state.contentRevision,
    );
    if (!answer.ok) throw new Error(answer.error.message);
    answer = await actions.editPost(
      "battery",
      { body, slug: "dead-battery" },
      answer.value,
    );
    if (!answer.ok) throw new Error(answer.error.message);
  });
  await page.evaluate(() => (location.hash = "#/post/battery"));
  await page.waitForTimeout(900);
  const visible = async (name) => {
    for (const one of await page
      .getByRole("button", { name, exact: true })
      .all()) {
      const box = await one.boundingBox();
      if (box && box.y > (height < 480 ? 0 : 90) && box.y + box.height < height)
        return one;
    }
    return null;
  };
  let presses = 0,
    stuck = 0,
    last = "";
  const byKey = width === 1440 && height === 800;
  if (byKey) {
    await (await visible(/^(Read|Look at) /)).focus();
  }
  while (presses < 80) {
    const button = await visible(/^(Read|Look at) /);
    if (!button) break;
    const name = await button.innerText();
    stuck = name === last ? stuck + 1 : 0;
    last = name;
    if (stuck > 3) break;
    if (byKey) await page.keyboard.press("Enter");
    else await button.click();
    presses++;
    await page.waitForTimeout(byKey ? 1100 : 900);
  }
  check(
    `${width}×${height}: through in ${presses} presses`,
    (await visible(/^(Read|Look at) /)) === null,
    last,
  );
  await page.waitForTimeout(1300);
  check(
    `${width}×${height}: nothing is approved by that`,
    (await statusOf(page, "battery")) === "IN_REVIEW",
    await statusOf(page, "battery"),
  );
  if (byKey) {
    await page.keyboard.press("Enter");
    await page.waitForTimeout(200);
    check(
      "Enter ends at the sentence beside Approve",
      await page.evaluate(() =>
        document.activeElement?.hasAttribute("data-verdict"),
      ),
    );
    await page.keyboard.press("Enter");
    await page.waitForTimeout(400);
    check(
      "where Enter approves nothing",
      (await statusOf(page, "battery")) === "IN_REVIEW",
    );
  }
  await page.screenshot({ path: `${OUT}long-${width}-${height}.png` });
  const approve = await visible("Approve");
  check(`${width}×${height}: Approve is there`, approve !== null);
  if (approve) {
    await approve.click();
    await page.waitForTimeout(700);
    check(
      "and approves",
      (await statusOf(page, "battery")) === "APPROVED",
      await statusOf(page, "battery"),
    );
  }
  check("no errors", errors.length === 0, errors.join("\n").slice(0, 400));
  await browser.close();
}
end();
