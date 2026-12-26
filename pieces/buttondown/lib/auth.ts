import { PieceAuth } from "@powerhousedao/pieces-framework";
import { connectionChecks } from "../../shared/connection.js";
import { READERS_UNKNOWN, withReaders } from "../../shared/readers.js";
import {
  type ButtondownSignIn,
  call,
  checkTestMode,
  newsletterOf,
  readersOf,
  resultsOf,
} from "./api.js";

/** The check and the name together stay under the engine's 30 seconds. */
const TIMEOUT = 10_000;

const props = {
  apiKey: PieceAuth.SecretText({
    displayName: "API key",
    description: "Your primary key works too, but may do everything.",
    required: true,
  }),
};

export const buttondownAuth = PieceAuth.CustomAuth({
  description:
    "Each post goes out as an email to all your subscribers, and an email can't be taken back. Connecting sends nothing. 1. Open https://buttondown.com/keys. In Buttondown, it is under API, Keys. 2. Make a key and call it Masthead. 3. Give it write access to emails and to sending, and read access to subscribers and to newsletter settings. 4. Copy the key into this form.",
  required: true,
  props,
  ...connectionChecks<ButtondownSignIn>({
    props,
    check: async (signIn) => {
      const [emails, newsletter] = await Promise.all([
        // Before it sends, the piece looks for an email it sent already.
        call(signIn, {
          method: "GET",
          path: "/emails?excluded_fields=body",
          timeoutMs: TIMEOUT,
        }),
        newsletterOf(signIn, TIMEOUT),
        readersOf(signIn, TIMEOUT),
      ]);
      resultsOf(emails);
      checkTestMode(newsletter);
    },
    unknown: READERS_UNKNOWN,
    account: async (signIn) => {
      const [{ name, username }, count] = await Promise.all([
        newsletterOf(signIn, TIMEOUT),
        readersOf(signIn, TIMEOUT),
      ]);
      return withReaders(`${name} (${username})`, count);
    },
  }),
});
