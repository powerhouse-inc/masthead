import { chromium } from "playwright-core";
export const BASE =
  process.env.BASE ?? "http://localhost:5193/editors/masthead/dev/";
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
