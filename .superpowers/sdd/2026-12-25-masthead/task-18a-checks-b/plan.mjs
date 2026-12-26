import { open, OUT } from "./lib.mjs";
import { ok } from "./c1.mjs";
const at = (page, id) => page.evaluate((id) => newsroom.snapshot().posts.find((p) => p.id === id).state, id);
{ // I1: by keyboard
  const { browser, page, errors } = await open({ query: "as=noor&theme=light", hash: "#/post/bulb" });
  await page.locator("button.mh-when").click();
  await page.waitForTimeout(300);
  const slots = page.locator(".mh-options input[type=radio]");
  await slots.nth(0).focus();
  await page.keyboard.press("Space");
  const chosen = () => page.evaluate(() => document.querySelector(".mh-options input:checked")?.closest("label").innerText.split("\n")[0]);
  const first = await chosen();
  for (let i = 0; i < 12; i++) { await page.keyboard.press("Tab"); if (await page.evaluate(() => /Take this time|Cancel/.test(document.activeElement.innerText ?? ""))) break; }
  ok("the slot stays on the way to the button", (await chosen()) === first, `${first} -> ${await chosen()}`);
  console.log("   focus on:", await page.evaluate(() => document.activeElement.innerText));
  // typing a date chooses it
  await page.getByLabel("Time", { exact: true }).fill("10:00");
  await page.getByLabel("Date", { exact: true }).fill("2027-01-14");
  ok("typing chooses another time", (await chosen()) === "Another time");
  console.log("  ", await page.locator(".mh-plan-says").innerText());
  await page.getByLabel("Date", { exact: true }).fill("2028-01-14");
  console.log("  ", await page.locator(".mh-plan-says").innerText());
  await page.screenshot({ path: OUT + "plan-1440.png" });
  if (errors.length) console.log(errors);
  await browser.close();
}
{ // I2
  const { browser, page } = await open({ query: "as=noor&theme=light", hash: "#/post/tram" });
  await page.locator("button.mh-when").click();
  await page.waitForTimeout(300);
  const now = page.locator(".mh-choice", { hasText: "Now" });
  ok("Now is off, with the channel's name", (await now.innerText()).includes("LinkedIn isn't connected") && await now.locator("input").isDisabled(), await now.innerText());
  await page.screenshot({ path: OUT + "plan-now.png" });
  await browser.close();
}
{ // a slot that passes meanwhile
  const { browser, page } = await open({ query: "as=noor&theme=light", hash: "#/post/bulb" });
  await page.locator("button.mh-when").click();
  await page.waitForTimeout(300);
  const label = page.locator(".mh-choice").first();
  const name = await label.innerText();
  await label.click();
  await page.evaluate(() => newsroom.skip(6 * 24 * 3600_000));
  await page.waitForTimeout(1500);
  console.log("   chosen was", JSON.stringify(name), "| now:", await page.locator(".mh-plan-says").innerText(), "|", await page.locator(".mh-options input:checked").count(), "chosen");
  await browser.close();
}
for (const theme of ["light", "dark"]) { // look 2: phone
  const { browser, page } = await open({ width: 390, height: 844, query: `as=noor&theme=${theme}`, hash: "#/post/letter42", phone: true });
  await page.locator("button.mh-when").click();
  await page.waitForTimeout(300);
  await page.locator(".mh-choice").nth(1).click();
  await page.waitForTimeout(300);
  const box = await page.getByRole("button", { name: "Take this time" }).boundingBox();
  ok("the button is in sight on a phone", box && box.y + box.height <= 844, JSON.stringify(box));
  await page.screenshot({ path: `${OUT}plan-390-${theme}.png` });
  await browser.close();
}
