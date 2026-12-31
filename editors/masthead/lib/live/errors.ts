/** How a call to Masthead's API can end, other than with what was asked for. */
import { isPlain } from "../plain-error.js";

/** The API's no. `code` says what to do: see "Errors" in `docs/page-api.md`. */
export class Refused extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly more: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
  }
}

/** Codes that don't only come from Masthead, whose words are for people. */
const ANYBODYS = new Set(["FAILED", "FORBIDDEN", "INTERNAL_SERVER_ERROR"]);

/** What the API said, if it said it to people. Otherwise the console has it. */
export function saidBy({ code, message }: Refused): string | undefined {
  if (!ANYBODYS.has(code) || isPlain(message)) return message;
  console.error(`[masthead] ${code}: ${message}`);
  if (code === "FORBIDDEN") return undefined;
  return "Something went wrong. Try again in a moment.";
}

/** Nothing came back, so nobody knows whether it was done. */
export class NoAnswer extends Error {}

/**
 * The Switchboard doesn't take the sign-in. It says the same if it can't reach
 * Renown for a moment, so this can pass. Nothing was done.
 */
export class NotLetIn extends Error {}

/** In this browser nobody is signed in any more, or somebody else is. */
export class SignedOut extends Error {}

/** The time for it was over before it was sent, so nothing was done. */
export class NeverSent extends Error {}

/** The person has stopped it. */
export class Cancelled extends Error {}

/** It was done, but the page can't show it yet. */
export class Unseen extends Error {}
