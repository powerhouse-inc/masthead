import { open } from "./lib.mjs";
const ok = (name, is, more = "") =>
  console.log(is ? "ok  " : "FAIL", name, is ? "" : more);
const { browser, page, errors } = await open({
  query: "as=dario&theme=light",
  hash: "#/post/kettle",
});
// everything by keyboard: each stop is seen, and has a visible focus
await page.evaluate(() => document.querySelector("main").focus());
const stops = [];
for (let i = 0; i < 60; i++) {
  await page.keyboard.press("Tab");
  const s = await page.evaluate(() => {
    const e = document.activeElement;
    if (!e || !e.closest("main")) return null;
    const st = getComputedStyle(e);
    const box = e.closest(".mh-ed, label");
    const seen =
      st.outlineStyle !== "none" ||
      (box &&
        (getComputedStyle(box).outlineStyle !== "none" ||
          getComputedStyle(box, "::before").width === "3px" ||
          getComputedStyle(e.closest(".mh-cx-title") ?? box).boxShadow !==
            "none"));
    return [
      (e.getAttribute("aria-label") || e.textContent || e.tagName)
        .trim()
        .slice(0, 26),
      !!seen,
    ];
  });
  if (!s) break;
  stops.push(s);
}
ok(
  "every stop shows its focus",
  stops.every((s) => s[1]),
  JSON.stringify(stops.filter((s) => !s[1])),
);
console.log("     ", stops.map((s) => s[0]).join(" · "));
await page.getByRole("tab", { name: /Blog/ }).focus();
await page.keyboard.press("ArrowRight");
await page.waitForTimeout(300);
ok(
  "arrows move along the places",
  (await page.evaluate(() => document.activeElement.id)) === "mh-tab-x" &&
    page.url().endsWith("#/post/kettle/x"),
);
await page.getByRole("button", { name: "Teaser", exact: true }).press("Enter");
await page.waitForTimeout(200);
await page.keyboard.press("End");
await page.keyboard.press("Enter");
await page.waitForTimeout(800);
ok(
  "a place can be taken out by keyboard",
  (await page.getByRole("tab", { name: /^X/ }).count()) === 0,
);
await page.keyboard.press("Control+z");
await page.waitForTimeout(900);
ok(
  "and Ctrl+Z puts it back with its text",
  await page.evaluate(() =>
    newsroom
      .snapshot()
      .posts.find((p) => p.id === "kettle")
      .state.destinations.find((d) => d.channelId === "x")
      ?.text?.startsWith("Turn your kettle"),
  ),
);
console.log(errors.join("\n"));
await browser.close();
