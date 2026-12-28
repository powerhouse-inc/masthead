/** The publication's own website, in words: what it does to links, and to calls. */
import type { Room } from "./room.js";
import type { Site, SiteChoice } from "./newsroom.js";
import { curly } from "./time.js";

/** Without the place where an article's own part goes. */
export const hostOfSite = (address: string): string =>
  URL.parse(address.replace("{slug}", ""))?.host ?? address;

/** What somebody typed, as it would be saved. */
export const choiceOf = (address: string, refreshUrl: string): SiteChoice => ({
  address: address.trim() || null,
  refreshUrl: refreshUrl.trim() || null,
});

/** What becomes of links once another address is saved. */
export function linksSay(
  before: string | null,
  after: string | null,
): string | null {
  if (before === after) return null;
  const next =
    after === null
      ? "New links lead to the blog that Masthead has built in."
      : `New links lead to ${hostOfSite(after)}.`;
  const old =
    before === null
      ? "Links that are out already lead to the built-in blog, and go on working."
      : `Links that are out already lead to ${hostOfSite(before)}, and work only as long as that website shows the articles.`;
  return `${next} ${old}`;
}

/** What became of the last call, or null if there was none. */
export function callSays(
  { lastCall }: Pick<Site, "lastCall">,
  room: Room,
  now: number,
): { text: string; isBad: boolean } | null {
  if (lastCall === null) return null;
  const { ok, problem, at, event } = lastCall;
  const when = room.times.when(Date.parse(at), now);
  const because = problem ? ` ${curly(problem)}` : "";
  const isRemoval = event === "article.removed";
  const still = " It may still show an article that was taken off the blog.";
  if (ok === true) {
    return { text: `Your website took the last call, ${when}.`, isBad: false };
  }
  if (ok === null) {
    return problem === null
      ? { text: "Masthead is calling your website.", isBad: false }
      : {
          text: `Your website hasn’t taken the last call yet.${because} Masthead tries again by itself.${isRemoval ? still : ""}`,
          isBad: true,
        };
  }
  return {
    text: `Your website didn’t take the last call, ${when}.${because}${isRemoval ? still : ""} Put it right, and test it.`,
    isBad: true,
  };
}

/** After an article was taken off the blog: whether the website still has it. */
export function removalSays(
  site: Pick<Site, "address" | "lastCall">,
): string | null {
  if (site.address === null) return null;
  const host = hostOfSite(site.address);
  const { lastCall } = site;
  if (lastCall?.event === "article.removed" && lastCall.ok === true) {
    return `${host} was told that it is gone.`;
  }
  return `${host} may still show it. Look there, and take it down if it does.`;
}

export type Tested = "calling" | "nothing" | "over";

/** How far a test is that began at this moment of the server's. */
export function testStands(
  { lastCall }: Pick<Site, "lastCall">,
  since: number,
): Tested {
  if (!lastCall || Date.parse(lastCall.at) < since) return "nothing";
  return lastCall.ok === null && lastCall.problem === null ? "calling" : "over";
}
