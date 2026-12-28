/** The page on which people sign in on their own computer, without a wallet. */
import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

export interface LocalPerson {
  name: string;
  address: string;
}

const escaped = (text: string) =>
  text.replace(/[&<>"]/g, (one) => `&#${one.charCodeAt(0)};`);

/** Only back to where they came from, which is on this computer. */
export function isHere(address: string | null): address is string {
  if (address === null || !URL.canParse(address)) return false;
  const { protocol, hostname } = new URL(address);
  return protocol === "http:" && ["localhost", "127.0.0.1"].includes(hostname);
}

/** So many open pages can be signed in from. */
const MOST = 100;

/**
 * Values that each count once. The page has one in its form, so nothing but that
 * page can sign a key in: another one in the browser can't read it.
 */
export function createOnce() {
  const open = new Set<string>();
  return {
    make(): string {
      const value = randomBytes(24).toString("hex");
      open.add(value);
      for (const old of [...open].slice(0, -MOST)) open.delete(old);
      return value;
    },
    take: (value: string | null): boolean =>
      value !== null && open.delete(value),
  };
}

export function signInPage(
  people: readonly LocalPerson[],
  asked: URLSearchParams,
  once: string,
): string {
  const app = asked.get("app") ?? asked.get("connect");
  const back = asked.get("returnUrl");
  const isAsked = app !== null && isHere(back);
  const rows = people.map(({ name, address }) => {
    const button = isAsked
      ? `<button name="as" value="${escaped(name.toLowerCase())}">Sign in as ${escaped(name)}</button>`
      : `<b>${escaped(name)}</b>`;
    return `<li>${button}<br><code>${address}</code></li>`;
  });
  const hidden = Object.entries({ once, app, returnUrl: back }).map(
    ([name, value]) =>
      `<input type="hidden" name="${name}" value="${escaped(value ?? "")}">`,
  );
  const what = isAsked
    ? "Choose who you are. Nothing leaves this computer."
    : "Open Masthead and sign in there. These are the people who can.";
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Sign in on this computer</title>
<style>
  body { max-width: 36rem; margin: 12vh auto; padding: 0 1rem; font: 1.1rem/1.6 system-ui; }
  ul { padding: 0; list-style: none; }
  li { padding: .8rem 0; border-top: 1px solid #ccc; }
  button { padding: 0; border: 0; background: none; color: LinkText; font: inherit; text-decoration: underline; cursor: pointer; }
  code { font-size: .8rem; overflow-wrap: anywhere; }
</style>
<h1>Sign in on this computer</h1>
<p>${what}</p>
<form method="post" action="/sign-in">${hidden.join("")}
<ul>${rows.join("")}</ul>
</form>
</html>`;
}

/** What a small form has sent. */
export async function formOf(
  request: IncomingMessage,
): Promise<URLSearchParams> {
  let text = "";
  for await (const part of request) {
    text += String(part);
    if (text.length > 10_000) break;
  }
  return new URLSearchParams(text);
}

/** For whoever opens it here. No other page can read it, or put it in a frame. */
export function html(response: ServerResponse, page: string) {
  response.removeHeader("access-control-allow-origin");
  response.setHeader("content-type", "text/html");
  response.setHeader("cache-control", "no-store");
  response.setHeader("x-frame-options", "DENY");
  response.writeHead(200).end(page);
}
