/**
 * Ghost's Admin API, read on 2026-12-25:
 * - https://docs.ghost.org/admin-api (the token)
 * - https://docs.ghost.org/admin-api/posts/creating-a-post
 * - https://docs.ghost.org/admin-api/images/uploading-an-image
 */
import { createHmac } from "node:crypto";
import { PostRefused } from "../../shared/errors.js";
import {
  type PlatformAnswers,
  request,
  typedAddress,
} from "../../shared/http.js";

export interface GhostSignIn {
  address: string;
  adminKey: string;
}

export const GHOST: PlatformAnswers = {
  name: "Ghost",
  reason: ({ json }) => {
    const errors = (
      json as { errors?: { message?: unknown; context?: unknown }[] } | null
    )?.errors;
    const said = (Array.isArray(errors) ? errors.slice(0, 1) : [])
      // `context` often says what `message` only hints at.
      .flatMap(({ message, context }) => [message, context])
      .filter((part) => typeof part === "string")
      .join(" ");
    // A token signed with the key is as good as the key, for five minutes.
    return said.replace(/eyJ[\w-]*(?:\.[\w-]*){0,2}/g, "…");
  },
  signInAdvice:
    "Copy the Admin API key of your integration again, and check the address.",
};

const encode = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

/** A token for one request, good for five minutes. */
function tokenOf(id: string, secret: Buffer): string {
  const now = Math.floor(Date.now() / 1000);
  const signed = `${encode({ alg: "HS256", typ: "JWT", kid: id })}.${encode({
    iat: now,
    exp: now + 5 * 60,
    aud: "/admin/",
  })}`;
  const signature = createHmac("sha256", secret)
    .update(signed)
    .digest("base64url");
  return `${signed}.${signature}`;
}

/** Returns a function that calls the Admin API of this site, signed in. */
export function connect({ address, adminKey }: GhostSignIn) {
  const match = /^([0-9a-f]+):((?:[0-9a-f]{2})+)$/i.exec(adminKey.trim());
  if (!match) {
    throw new PostRefused(
      "This is no Admin API key. It has two parts with a colon between them. Copy the whole Admin API key, not the Content API key.",
    );
  }
  const [, id, secret] = match;
  // Whatever page of the admin was pasted; a site may live in a folder.
  const site = typedAddress(address);
  const folder = site.pathname.replace(/\/ghost(\/.*)?$/i, "");
  const base = `${site.origin}${folder.replace(/\/*$/, "")}/ghost/api/admin/`;

  return (
    method: "GET" | "POST",
    path: string,
    {
      json,
      form,
      timeoutMs = 10_000,
    }: {
      json?: unknown;
      form?: FormData;
      timeoutMs?: number;
    } = {},
  ) =>
    request({
      method,
      url: base + path,
      headers: {
        Authorization: `Ghost ${tokenOf(id, Buffer.from(secret, "hex"))}`,
        "Accept-Version": "v5.0",
      },
      timeoutMs,
      ...(form ? { form } : { json }),
    });
}
