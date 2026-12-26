/** The page on which people sign in on their own computer, without a wallet. */
import type { ServerResponse } from "node:http";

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

export function signInPage(
  people: readonly LocalPerson[],
  asked: URLSearchParams,
): string {
  const app = asked.get("app") ?? asked.get("connect");
  const back = asked.get("returnUrl");
  const isAsked = app !== null && isHere(back);
  const rows = people.map(({ name, address }) => {
    const query = new URLSearchParams({
      ...{ as: name.toLowerCase(), app: app ?? "", returnUrl: back ?? "" },
    });
    const link = isAsked
      ? `<a href="/sign-in?${escaped(query.toString())}">Sign in as ${name}</a>`
      : `<b>${name}</b>`;
    return `<li>${link}<br><code>${address}</code></li>`;
  });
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
  code { font-size: .8rem; overflow-wrap: anywhere; }
</style>
<h1>Sign in on this computer</h1>
<p>${what}</p>
<ul>${rows.join("")}</ul>
</html>`;
}

export const html = (response: ServerResponse, page: string) =>
  response.setHeader("content-type", "text/html").writeHead(200).end(page);
