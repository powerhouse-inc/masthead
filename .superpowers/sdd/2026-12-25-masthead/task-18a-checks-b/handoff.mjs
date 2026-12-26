import { open, OUT } from "./lib.mjs";
import { ok } from "./c1.mjs";
import { readFileSync } from "node:fs";
for (const [width, theme, hash] of [[1440, "light", "#/post/letter41"], [390, "light", "#/post/letter41"], [1024, "dark", "#/desk"]]) {
  const { browser, page, errors } = await open({ width, height: width < 500 ? 844 : 900, query: `as=noor&theme=${theme}`, hash, phone: width < 500 });
  if (width < 500) await page.getByRole("tab", { name: "Review", exact: true }).click();
  const save = page.getByRole("button", { name: "Save the image" }).first();
  await save.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}handoff-${width}.png` });
  const [download] = await Promise.all([page.waitForEvent("download"), save.click()]);
  const bytes = readFileSync(await download.path());
  ok("the image is saved", bytes.length > 100, bytes.length);
  console.log("  ", download.suggestedFilename(), bytes.length, "bytes");
  await page.getByRole("button", { name: "Copy the description" }).first().click();
  await page.waitForTimeout(200);
  console.log("  ", await page.evaluate(() => navigator.clipboard.readText()));
  await page.getByRole("button", { name: "Copy the text" }).first().click();
  await page.waitForTimeout(200);
  console.log("  ", await page.evaluate(async () => (await (await navigator.clipboard.read())[0].types).join()));
  if (errors.length) console.log(errors);
  await browser.close();
}
