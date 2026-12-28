/**
 * The links that people paste for what they have published by hand. Teasers point
 * to them without anybody looking again, so each is checked first.
 */
import type { GlobalStateOf } from "document-model";
import type { Publication } from "../../../document-models/publication/index.js";
import { whereLeads } from "../../../lib/new-channel.js";
import { postLink } from "../../../lib/post-link.js";
import { UnsafeAddress } from "../../../lib/safe-fetch.js";
import { problem } from "../errors.js";
import { fetchPublic } from "./files.js";

type Channel = GlobalStateOf<typeof Publication>["channels"][number];

/** Where the link has to lead. */
interface Place extends Pick<Channel, "settings" | "name"> {
  /**
   * Masthead has made the link itself, for the blog. Then only readers can say
   * what is there: inside a network, a name can lead somewhere else.
   */
  isOwn?: boolean;
}

/** Parts of a path that only editors see, such as `/p/123/edit`. */
const NOT_LIVE = new Set([
  ...["draft", "drafts", "edit", "editor", "preview", "previews"],
  ...["wp-admin", "publish", "compose", "new-story"],
]);
/** Such as `?preview=true` of WordPress, and `?draftPostId=` of Substack. */
const NOT_LIVE_QUERY = /^(?:is_?)?(?:preview|draft)/i;
const SIGN_IN =
  /(?:^|\/)(?:log-?in|sign-?in|signup|auth|authenticate)(?:\/|$)/i;

const refused = (message: string) => problem("LINK", message);
const isDraft = ({ pathname, searchParams, hostname }: URL) =>
  pathname
    .toLowerCase()
    .split("/")
    .some((part) => NOT_LIVE.has(part)) ||
  [...searchParams.keys()].some((name) => NOT_LIVE_QUERY.test(name)) ||
  /^(?:preview|draft)\./.test(hostname);

/** A server is the same with and without its `www`. */
const nameOf = ({ host }: URL) => host.replace(/^www\./, "");

// ── what people were asked ────────────────────────────────────────────────

/** An answer counts for so long, and after a restart it is asked for again. */
const COUNTS = 24 * 60 * 60_000;
const MOST = 1000;
/** Who was asked about which link, and when. */
const asked = new Map<string, number>();

function ask(question: string): void {
  asked.delete(question);
  asked.set(question, Date.now());
  if (asked.size > MOST) asked.delete(asked.keys().next().value!);
}
const wasAsked = (question: string) =>
  Date.now() - (asked.get(question) ?? -Infinity) < COUNTS;

/** What the person says of the link, besides pasting it. */
export interface Word {
  /** That they have opened it, and that the post is there. */
  hasOpened: boolean;
  /** Who says it, and of which delivery. */
  key: string;
}

/**
 * The link in the one form that everybody reads the same, tracking included, if
 * it leads to a post that is out. Otherwise it throws a reason for the person. It
 * fetches the link, so hold no lock.
 *
 * Some servers let nobody but browsers look, and most channels have no address
 * to compare a link with. Then the person is asked, and `hasOpened` is their
 * answer. It counts only if they were asked about exactly this link.
 */
export async function checkedLink(
  typed: string,
  { settings, name, isOwn = false }: Place,
  { hasOpened, key }: Word,
  fetchPage: (address: string) => ReturnType<typeof fetchPublic> = fetchPublic,
): Promise<string> {
  const read = postLink(typed);
  if ("problem" in read) throw refused(read.problem);
  const { url } = read;
  const link = url.href;
  const address = settings.find((one) => one.key === "address")?.value;
  const leads = whereLeads(link, address ?? url.origin);
  if (leads === "start") {
    throw refused("That is the start page. Paste the link of the post itself.");
  }
  if (leads === "elsewhere") {
    throw refused(
      `This link isn't on ${address}, the address that is set for ${name}. Paste the link of the post there.`,
    );
  }
  if (isDraft(url)) {
    throw refused(
      "This link is for a draft or a preview, which others can't open. Publish the post there, and paste the link that readers get.",
    );
  }

  const question = JSON.stringify([key, link]);
  /** Gives the link if the person has said that it works, or asks them. */
  const unsure = (...why: string[]) => {
    if (hasOpened && wasAsked(question)) return link;
    ask(question);
    const whose = `Masthead doesn't know the address of ${name}, and this link is on ${url.host}.`;
    const all = [...why, ...(address === undefined ? [whose] : [])];
    throw problem(
      "LINK_UNSURE",
      `${all.join(" ")} Open the link in a private window. If your post is there, save it once more and say so.`,
    );
  };
  let page: Awaited<ReturnType<typeof fetchPublic>>;
  try {
    page = await fetchPage(link);
  } catch (error) {
    if (error instanceof UnsafeAddress && !isOwn) throw refused(error.message);
    return unsure("Masthead couldn't load this link.");
  }
  const { answer, url: end } = page;
  await answer.body?.cancel();
  if (!isOwn && (answer.status === 404 || answer.status === 410)) {
    throw refused(
      `There is nothing at this link: the server answers with ${answer.status}. Publish the post there first, and check the link.`,
    );
  }
  if (!answer.ok) {
    return unsure(
      `The server doesn't let Masthead look at this link: it answers with ${answer.status}.`,
    );
  }
  const last = new URL(end);
  if (SIGN_IN.test(last.pathname) && !SIGN_IN.test(url.pathname)) {
    throw refused(
      "This link asks readers to sign in, so others can't open the post. Publish it there, and paste the link that readers get.",
    );
  }
  if (isDraft(last)) {
    throw refused("This link leads to a draft or a preview. Publish it first.");
  }
  // As many pages do whose post is gone, or was never there. It can be the start
  // page of the channel, or of the server where the link ends.
  const starts = [address ?? last.origin, last.origin];
  if (starts.some((one) => whereLeads(end, one) === "start")) {
    throw refused(
      "This link leads to the start page, so there is no post at it. Publish the post there first, and check the link.",
    );
  }
  if (nameOf(last) !== nameOf(url)) {
    return unsure(`This link leads on to ${last.host}.`);
  }
  return address === undefined ? unsure() : link;
}
