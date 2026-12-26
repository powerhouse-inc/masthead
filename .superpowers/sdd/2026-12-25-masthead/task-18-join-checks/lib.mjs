/**
 * For the checks beside this file. They need `playwright-core` beside them, and the
 * dev page: `BASE=http://localhost:5263/editors/masthead/dev/ node whole-way.mjs`.
 */
import { chromium } from "playwright-core";
export const BASE =
  process.env.BASE ?? "http://localhost:5263/editors/masthead/dev/";
export const OUT = new URL("./out/", import.meta.url).pathname;
export async function open({
  width = 1440,
  height = 900,
  query = "",
  hash = "",
  phone = false,
} = {}) {
  const browser = await chromium.launch({
    executablePath: "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  const context = await browser.newContext({
    viewport: { width, height },
    hasTouch: phone,
    isMobile: false,
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: new URL(BASE).origin,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text().slice(0, 400));
  });
  page.on("pageerror", (e) =>
    errors.push("PAGE " + String(e.stack).slice(0, 600)),
  );
  await page.goto(BASE + (query ? "?" + query : "") + hash);
  await page.waitForSelector(".mh-bar", { timeout: 60000 });
  await page.waitForTimeout(700);
  return { browser, context, page, errors };
}
let failed = 0;
export const check = (name, ok, more = "") => {
  if (!ok) failed++;
  console.log(
    `${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `  ${typeof more === "string" ? more : JSON.stringify(more)}`}`,
  );
};
export const end = () => {
  console.log(failed ? `${failed} FAILED` : "all ok");
  process.exitCode = failed ? 1 : 0;
};
export const statusOf = (page, id) =>
  page.evaluate(
    (id) => newsroom.snapshot().posts.find((p) => p.id === id).state.status,
    id,
  );
/** Somebody else acts at their own desk, and nobody's page is made anew. */
export const others = (page, who, body) =>
  page.evaluate(
    async ([who, body]) => {
      const { actions, posts } = window.newsroom.deskOf(who).snapshot();
      return new Function("actions", "post", `return ${body}`)(actions, (id) =>
        posts.find((one) => one.id === id),
      );
    },
    [who, body],
  );
