/**
 * WordPress's REST API, read on 2026-12-25:
 * - https://developer.wordpress.org/rest-api/using-the-rest-api/discovery/
 * - https://developer.wordpress.org/rest-api/using-the-rest-api/authentication/
 * - https://developer.wordpress.org/rest-api/reference/posts/, media/, tags/
 *   and users/
 */
import { PostRefused } from "../../shared/errors.js";
import {
  checkAnswer,
  type PlatformAnswers,
  request,
  type RequestOptions,
  typedAddress,
} from "../../shared/http.js";

export interface WordPressSignIn {
  address: string;
  username: string;
  applicationPassword: string;
  firstPublishedLine?: boolean;
}

export const WORDPRESS: PlatformAnswers = {
  name: "WordPress",
  reason: ({ json }) => (json as { message?: unknown } | null)?.message,
  signInAdvice:
    "Check the user name and the application password. Some servers drop the sign-in: ask your host to pass the Authorization header on.",
};

/** The site as typed, with a slash at its end and nothing after it. */
function siteOf({ address }: WordPressSignIn): URL {
  const url = typedAddress(address);
  url.search = "";
  url.hash = "";
  url.pathname = url.pathname.replace(/\/*$/, "/");
  return url;
}

const API_LINK = /<([^<>]*)>\s*;\s*rel="https:\/\/api\.w\.org\/"/;

/**
 * Where the REST API is. A site names it in the `Link` header of its pages. If
 * it names none, `?rest_route=` works on every WordPress. No password is sent.
 */
async function restOf(signIn: WordPressSignIn): Promise<URL> {
  const site = siteOf(signIn);
  const answer = await request({
    method: "HEAD",
    url: site,
    headers: { accept: "text/html" },
    timeoutMs: 10_000,
  });
  const { status, headers } = answer;
  const moved = URL.parse(headers.location ?? "", site);
  if (status >= 300 && status < 400 && moved?.origin !== site.origin) {
    checkAnswer(answer, WORDPRESS);
  }
  if (status >= 500) checkAnswer(answer, WORDPRESS);

  const link = API_LINK.exec(String(headers.link ?? ""))?.[1];
  const root = link === undefined ? null : URL.parse(link, site);
  if (!root) return new URL("?rest_route=/", site);
  if (root.host !== site.host) {
    // The same site in the other place, with its folder.
    const folder = root.pathname
      .replace(/\/wp-json\/?$/, "")
      .replace(/\/index\.php$/, "")
      .replace(/\/$/, "");
    throw new PostRefused(
      `This site has its REST address elsewhere. Enter ${root.origin}${folder} as the site's address.`,
    );
  }
  // The password goes where the person typed, as safely as they typed it.
  root.protocol = site.protocol;
  if (root.searchParams.has("rest_route")) return root;
  // Some servers name `/wp-json/` and then don't serve it.
  // If it can't be checked, the named address is taken as it is.
  const named = await request({ method: "GET", url: root, timeoutMs: 8000 })
    .then((probe) => probe.status)
    .catch(() => undefined);
  return named === 404 ? new URL("?rest_route=/", site) : root;
}

type Call = { route: string; query?: Record<string, string> } & Pick<
  RequestOptions,
  "timeoutMs"
> &
  ({ json?: unknown; form?: never } | { form: FormData; json?: never });

/** Returns a function that calls a route of this site, signed in. */
export async function connect(signIn: WordPressSignIn) {
  const rest = await restOf(signIn);
  const user = signIn.username.trim();
  const password = signIn.applicationPassword.trim();
  const basic = Buffer.from(`${user}:${password}`).toString("base64");
  return (
    method: "GET" | "POST" | "DELETE",
    { route, query = {}, json, form, timeoutMs = 10_000 }: Call,
  ) => {
    const url = new URL(rest);
    if (url.searchParams.has("rest_route")) {
      url.searchParams.set("rest_route", `/${route}`);
    } else {
      url.pathname = url.pathname.replace(/\/*$/, "/") + route;
    }
    for (const [name, value] of Object.entries(query)) {
      url.searchParams.set(name, value);
    }
    return request({
      method,
      url,
      headers: { Authorization: `Basic ${basic}` },
      timeoutMs,
      ...(form ? { form } : { json }),
    });
  };
}

export type Connection = Awaited<ReturnType<typeof connect>>;
