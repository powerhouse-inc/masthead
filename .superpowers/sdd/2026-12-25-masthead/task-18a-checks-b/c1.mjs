import { open, OUT } from "./lib.mjs";
import { mkdirSync } from "node:fs";
mkdirSync(OUT, { recursive: true });
export const ok = (name, is, more = "") =>
  console.log(is ? "ok  " : "FAIL", name, is ? "" : more);
/** Noor changes only the Mastodon text, takes X out and sends it to review. */
export async function stage(page) {
  return page.evaluate(async () => {
    const at = () => newsroom.snapshot().posts.find((p) => p.id === "solder");
    newsroom.become("noor");
    const { actions } = newsroom.snapshot();
    const said = [];
    let r = await actions.editDestination("solder", "mastodon", { text: "Three questions that decide whether something is worth soldering. Bring your own iron this time and a friend with steady hands. {link} #repair #electronics" }, at().state.contentRevision);
    said.push(r.ok || r.error.message);
    r = await actions.removeDestination("solder", "x", at().state.contentRevision);
    said.push(r.ok || r.error.message);
    r = await actions.submit("solder");
    said.push(r.ok || r.error.message);
    newsroom.become("dario");
    return [said, at().state.status];
  });
}
if (process.argv[1].endsWith("c1.mjs")) {
  const { browser, page, errors } = await open({ query: "as=noor&theme=light" });
  console.log(JSON.stringify(await stage(page)));
  await page.evaluate(() => (location.hash = "#/post/solder"));
  await page.waitForTimeout(900);
  await page.screenshot({ path: OUT + "c1-before.png" });
  const status = () => page.evaluate(() => newsroom.snapshot().posts.find((p) => p.id === "solder").state.status);
  console.log("tabs", await page.locator(".mh-places [role=tab]").allInnerTexts());
  await page.getByRole("button", { name: "Approve", exact: true }).last().click();
  await page.waitForTimeout(700);
  console.log("status after Approve on the blog tab:", await status());
  console.log(errors);
  await browser.close();
}
