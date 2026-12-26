/**
 * The links that people paste for what they have published by hand. Teasers point
 * to them without anybody looking again, so each is checked first.
 */
import type { GlobalStateOf } from "document-model";
import type { Publication } from "../../../document-models/publication/index.js";
import { whereLeads } from "../../../lib/new-channel.js";
import { UnsafeAddress } from "../../../lib/safe-fetch.js";
import { problem } from "../errors.js";
import { fetchPublic } from "./files.js";

type Channel = GlobalStateOf<typeof Publication>["channels"][number];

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

/**
 * The link as it was pasted, tracking included, if it leads to a post that is
 * out. Otherwise it throws a reason for the person. It fetches the link, so hold
 * no lock.
 *
 * Some servers let nobody but browsers look. `hasOpened` is the person's word
 * that the link works, and counts only then.
 */
export async function checkedLink(
  typed: string,
  { settings, name }: Pick<Channel, "settings" | "name">,
  hasOpened = false,
  fetchPage = fetchPublic,
): Promise<string> {
  const link = typed.trim();
  const url = URL.parse(link);
  if (url?.protocol !== "https:") {
    throw refused("The link has to start with https://");
  }
  if (url.username || url.password) {
    throw refused("The link contains a user name or password. Take it out.");
  }
  const address = settings.find(({ key }) => key === "address")?.value;
  // Without an address, all that is known is that it can't be a start page.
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
  const unsure = (why: string) => {
    if (hasOpened) return link;
    throw problem(
      "LINK_UNSURE",
      `${why} Open the link in a private window. If the post is there, save it once more and say so.`,
    );
  };
  let page: Awaited<ReturnType<typeof fetchPublic>>;
  try {
    page = await fetchPage(link);
  } catch (error) {
    if (error instanceof UnsafeAddress) throw refused(error.message);
    return unsure("Masthead couldn't load this link.");
  }
  const { answer, url: end } = page;
  await answer.body?.cancel();
  if (answer.status === 404 || answer.status === 410) {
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
  return link;
}
