/** Where AI calls go, and with which key. */
import type { AiDeps, Environment } from "./deps.js";
import { badAddress, keyRefused, noKey, noServiceKey } from "./problems.js";

const OPENROUTER = "https://openrouter.ai/api/v1";

interface Service {
  /** Without a slash at the end. */
  address: string;
  isOpenRouter: boolean;
}

/** OpenRouter, or `MASTHEAD_AI_BASE_URL`. */
export function serviceFrom(env: Environment): Service {
  const given = env.MASTHEAD_AI_BASE_URL?.trim();
  if (!given) return { address: OPENROUTER, isOpenRouter: true };
  if (!URL.canParse(given)) throw badAddress();
  const { protocol, hostname, username, password } = new URL(given);
  const isOpenRouter = /(^|\.)openrouter\.ai\.?$/i.test(hostname);
  const isSafe =
    protocol === "https:" || (protocol === "http:" && !isOpenRouter);
  // `fetch` refuses an address with a name and password in it.
  if (!isSafe || username || password) throw badAddress();
  return { address: given.replace(/\/+$/, ""), isOpenRouter };
}

export interface Access {
  key: string;
  /** Whether it is the publication's own, and not the server's. */
  own: boolean;
}

/**
 * The key for a publication's calls. OpenRouter's keys, the server's and a
 * publication's own, are for OpenRouter only. Any other address gets
 * `MASTHEAD_AI_API_KEY`.
 */
export async function accessTo(
  publicationId: string,
  key: AiDeps["key"],
  env: Environment,
): Promise<Access> {
  const { isOpenRouter } = serviceFrom(env);
  const given = env.MASTHEAD_AI_API_KEY?.trim();
  if (!isOpenRouter && !given) throw noServiceKey();
  const found =
    !isOpenRouter && given
      ? { key: given, own: false }
      : await key(publicationId);
  const trimmed = found?.key.trim();
  if (!found || !trimmed) throw noKey();
  // Anything else can't be sent, and the error for it would quote the key.
  if (!/^[\x21-\x7e]+$/.test(trimmed)) throw keyRefused();
  return { key: trimmed, own: found.own };
}
