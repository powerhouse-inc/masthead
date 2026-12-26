import { open } from "./lib.mjs";
const { browser, page, errors } = await open({
  query: "as=dario",
  hash: "#/post/kettle",
});
const posts = [
  "desk",
  "calendar",
  "calendar/month",
  "board",
  "new",
  "integrations",
  "integrations/telegram",
  "settings",
  "post/kettle",
  "post/battery",
  "post/sewing/x",
  "post/glue",
  "post/letter41",
  "post/holiday",
];
let wide = 0,
  low = new Map(),
  small = new Map();
for (const theme of ["light", "dark"]) {
  await page.evaluate(
    (t) => document.documentElement.classList.toggle("dark", t === "dark"),
    theme,
  );
  for (const width of [
    320, 390, 600, 760, 761, 900, 1024, 1100, 1180, 1281, 1440, 1920,
  ]) {
    await page.setViewportSize({ width, height: 900 });
    for (const id of posts) {
      await page.evaluate((h) => (location.hash = "#/" + h), id);
      await page.waitForTimeout(id.startsWith("integrations/") ? 400 : 180);
      const views =
        width <= 760 && id.startsWith("post/")
          ? ["Text", "Preview", "Review"]
          : [null];
      for (const v of views) {
        if (v) {
          await page.getByRole("tab", { name: v, exact: true }).click();
          await page.waitForTimeout(40);
        }
        const bad = await page.evaluate(() => {
          const s = document.querySelector(".mh-scroll");
          const w = document.documentElement.clientWidth;
          return s.scrollWidth > s.clientWidth + 1
            ? [...s.querySelectorAll("*")]
                .filter((e) => {
                  const r = e.getBoundingClientRect();
                  return (
                    r.right > w + 1 &&
                    !e.closest(".mh-places") &&
                    !e.closest(".mh-strip")
                  );
                })
                .slice(0, 3)
                .map((e) => e.className || e.tagName)
            : null;
        });
        if (bad) {
          wide++;
          if (wide < 8)
            console.log("WIDE", theme, width, id, v, JSON.stringify(bad));
        }
        if ([390, 1440].includes(width)) {
          const found = await page.evaluate(() => {
            const lum = (c) => {
              const [r, g, b] = c.map((v) => {
                v /= 255;
                return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
              });
              return 0.2126 * r + 0.7152 * g + 0.0722 * b;
            };
            const cv = document.createElement("canvas");
            cv.width = cv.height = 1;
            const g = cv.getContext("2d", { willReadFrequently: true });
            const rgba = (s) => {
              g.clearRect(0, 0, 1, 1);
              g.fillStyle = "#000";
              g.fillStyle = s;
              g.fillRect(0, 0, 1, 1);
              return [...g.getImageData(0, 0, 1, 1).data];
            };
            const out = [];
            for (const e of document.querySelectorAll("main *")) {
              if (
                ![...e.childNodes].some(
                  (n) => n.nodeType === 3 && n.textContent.trim(),
                )
              )
                continue;
              const r = e.getBoundingClientRect();
              if (
                !r.width ||
                !r.height ||
                e.tagName === "TEXTAREA" ||
                e.closest(".sr-only")
              )
                continue;
              const st = getComputedStyle(e);
              if (st.visibility === "hidden") continue;
              const fg = rgba(st.color);
              let b = e,
                bg = null;
              while (b) {
                const c = rgba(getComputedStyle(b).backgroundColor);
                if (c[3] > 250) {
                  bg = c;
                  break;
                }
                b = b.parentElement;
              }
              bg ??= [255, 255, 255, 255];
              const [x, y] = [lum(fg.slice(0, 3)), lum(bg.slice(0, 3))].sort(
                (p, q) => q - p,
              );
              const ratio = (x + 0.05) / (y + 0.05);
              const size = parseFloat(st.fontSize);
              if (ratio < (size >= 24 ? 3 : 4.5))
                out.push(
                  `${ratio.toFixed(2)} ${e.className || e.tagName} "${e.textContent.trim().slice(0, 24)}"`,
                );
            }
            const tiny =
              innerWidth <= 760
                ? [
                    ...document.querySelectorAll(
                      "main :is(button, select, a, input:not([type=file]):not([type=checkbox]))",
                    ),
                  ]
                    .filter((e) => {
                      const r = e.getBoundingClientRect();
                      return (
                        r.width &&
                        r.height < 36 &&
                        !e.closest(".mh-pv") &&
                        !e.classList.contains("mh-link")
                      );
                    })
                    .map(
                      (e) =>
                        `${Math.round(e.getBoundingClientRect().height)} ${e.className || e.tagName}`,
                    )
                : [];
            return [out, tiny];
          });
          for (const f of found[0]) low.set(`${theme} ${f}`, id);
          for (const f of found[1]) small.set(f, id);
        }
      }
    }
  }
}
console.log(
  "too wide:",
  wide,
  "| low contrast:",
  low.size,
  [...low].slice(0, 12),
  "| small on a phone:",
  [...small].slice(0, 12),
);
console.log("errors", errors.length, errors.slice(0, 3).join("\n"));
await browser.close();
