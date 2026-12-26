/** What was taken out stands beside Approve, can be read in full, and has to be. */
import { open, OUT, check, end, statusOf } from "./lib.mjs";
for (const [width, height, theme] of [
  [1440, 900, "light"],
  [1024, 768, "dark"],
  [390, 844, "light"],
]) {
  if (process.env.ONLY && process.env.ONLY !== String(width)) continue;
  const { browser, page, errors } = await open({
    width,
    height,
    query: `as=dario&theme=${theme}`,
  });
  const lost = await page.evaluate(async () => {
    const { actions, posts } = newsroom.deskOf("noor").snapshot();
    const { state } = posts.find((one) => one.id === "sewing");
    const rows = state.body.split("\n\n");
    const longest = rows.reduce((a, b) => (b.length > a.length ? b : a));
    const body = rows
      .filter((row) => row !== longest)
      .join("\n\n")
      .replace(/^(\S+ \S+)/, "$1 really");
    const a = await actions.editPost("sewing", { body }, state.contentRevision);
    if (!a.ok) throw new Error(a.error.message);
    if (
      newsroom.snapshot().posts.find((p) => p.id === "sewing").state.status !==
      "IN_REVIEW"
    )
      await newsroom.deskOf("noor").snapshot().actions.submit("sewing");
    return longest;
  });
  await page.evaluate(() => (location.hash = "#/post/sewing"));
  await page.waitForTimeout(700);
  const words = lost.split(/\s+/).length;
  const seen = async () =>
    (await page.locator(".mh-cx-page").innerText()).replace(/\s+/g, " ");
  const button = page.getByRole("button", { name: /^(Read|Look at) the text/ });
  check(
    `${width}: the button names both, or what is left`,
    (await button.count()) > 0 &&
      /taken out/.test(await button.first().innerText()),
    await button.allInnerTexts(),
  );
  if (width < 1281) {
    const beside = await page.locator(".mh-covers p").first().innerText();
    check(
      `${width}: the sentence beside it says both`,
      /1 new word, \d+ taken out/.test(beside),
      beside,
    );
    console.log(
      "    ",
      beside,
      "|",
      await button.first().innerText(),
      "|",
      words,
    );
  }
  await page.screenshot({ path: `${OUT}taken-${width}-a.png` });
  for (let i = 0; i < 6; i++) {
    let one = null;
    for (const b of await page
      .getByRole("button", { name: /^(Read|Look at) / })
      .all()) {
      const box = await b.boundingBox();
      if (box && box.y > 90 && box.y + box.height < height) {
        one = b;
        break;
      }
    }
    if (!one) break;
    if (process.env.TRACE)
      console.log(
        "     press",
        await one.innerText(),
        await page.evaluate(() =>
          [
            Math.round(document.querySelector(".mh-scroll").scrollTop),
            Math.round(
              document
                .querySelector('[data-read="text"] del')
                ?.getBoundingClientRect().top ?? -1,
            ),
          ].join(" "),
        ),
      );
    await one.click();
    await page.waitForTimeout(900);
  }
  if (process.env.TRACE)
    console.log(
      "     end",
      await page.evaluate(() =>
        [
          Math.round(document.querySelector(".mh-scroll").scrollTop),
          Math.round(
            document
              .querySelector('[data-read="text"] del')
              ?.getBoundingClientRect().top ?? -1,
          ),
          document.querySelector(".mh-review-bar")?.getBoundingClientRect().top,
        ].join(" "),
      ),
    );
  await page.waitForTimeout(700);
  const visible = await page.evaluate(() => {
    const d = [...document.querySelectorAll('[data-read="text"] del')].map(
      (el) => {
        const r = el.getBoundingClientRect();
        return [
          el.innerText.replace(/\s+/g, " "),
          r.top > 0 && r.top < innerHeight,
        ];
      },
    );
    return d;
  });
  check(
    `${width}: all of the paragraph is on the page, in sight`,
    visible.some(
      ([text, is]) => is && text.includes(lost.replace(/\s+/g, " ").slice(-40)),
    ),
    visible,
  );
  await page.screenshot({ path: `${OUT}taken-${width}-b.png` });
  check(
    `${width}: then it can be approved`,
    (await page.getByRole("button", { name: "Approve", exact: true }).count()) >
      0 && (await statusOf(page, "sewing")) === "IN_REVIEW",
  );
  check("no errors", errors.length === 0, errors.join("\n").slice(0, 400));
  await browser.close();
}
end();
