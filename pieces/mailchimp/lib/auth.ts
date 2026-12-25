import { PieceAuth, Property } from "@powerhousedao/pieces-framework";
import { connectionChecks } from "../../shared/connection.js";
import { PostRefused } from "../../shared/errors.js";
import { READERS_UNKNOWN, withReaders } from "../../shared/readers.js";
import { call, entriesOf, type MailchimpSignIn, readersOf } from "./api.js";

/** All checks together stay under the engine's 30 seconds. */
const TIMEOUT = 7000;

/** https://mailchimp.com/help/manage-user-levels-in-your-account/ */
async function checkRole(signIn: MailchimpSignIn) {
  const { json } = await call(signIn, {
    method: "GET",
    path: "/?fields=role",
    timeoutMs: TIMEOUT,
  });
  const { role } = (json ?? {}) as { role?: unknown };
  if (role === "author" || role === "viewer") {
    throw new PostRefused(
      `The person who made this API key may not send emails: their role in Mailchimp is ${role}. Use a key of an owner, admin or manager.`,
    );
  }
}

/** Their addresses may send, but Mailchimp can't verify them. */
const PUBLIC_MAIL = new Set([
  ...["gmail.com", "googlemail.com", "icloud.com", "me.com", "mac.com"],
  ...["outlook.com", "outlook.de", "outlook.fr", "live.com", "live.co.uk"],
  ...["live.de", "live.fr", "live.nl", "msn.com", "hotmail.com", "hotmail.de"],
  ...["hotmail.co.uk", "hotmail.fr", "hotmail.it", "hotmail.es"],
  ...["yahoo.com", "yahoo.co.uk", "yahoo.de", "yahoo.fr", "yahoo.it"],
  ...["yahoo.es", "yahoo.ca", "yahoo.co.in", "ymail.com", "rocketmail.com"],
  ...["aol.com", "aol.de", "gmx.de", "gmx.net", "gmx.at", "gmx.ch", "gmx.com"],
  ...["web.de", "t-online.de", "freenet.de", "posteo.de", "mailbox.org"],
  ...["proton.me", "protonmail.com", "pm.me", "mail.com", "zoho.com"],
  ...["fastmail.com", "orange.fr", "free.fr", "laposte.net", "libero.it"],
]);

/** https://mailchimp.com/help/verify-a-domain/ */
async function checkSender(signIn: MailchimpSignIn) {
  const [, domain = ""] = signIn.fromEmail.trim().toLowerCase().split("@");
  if (!domain.includes(".")) {
    throw new PostRefused(
      "Enter the sender's whole email address, such as anna@example.com.",
    );
  }
  const answer = await call(signIn, {
    method: "GET",
    path: "/verified-domains",
    timeoutMs: TIMEOUT,
  });
  const isVerified = entriesOf<{ domain?: string; verified?: boolean }>(
    answer,
    "domains",
  ).some((entry) => entry.domain?.toLowerCase() === domain && entry.verified);
  if (!isVerified && !PUBLIC_MAIL.has(domain)) {
    throw new PostRefused(
      `Mailchimp doesn't send from this address yet. Verify ${domain} in Mailchimp first: click your profile icon, then Account, Domains, and press Add & Verify Domain.`,
    );
  }
}

const props = {
  apiKey: PieceAuth.SecretText({
    displayName: "API key",
    description:
      "In Mailchimp, click your profile icon and choose Profile. Open Extras, then API keys, and press Create A Key. Copy the whole key, with the part at its end such as -us21. Mailchimp shows it only once.",
    required: true,
  }),
  audience: Property.ShortText({
    displayName: "Audience",
    description:
      "Its name, as you see it in Mailchimp under Audience. If two have the same name, enter the audience ID instead: More options, Audience settings.",
    required: true,
  }),
  segment: Property.ShortText({
    displayName: "Only this tag or segment",
    description:
      "The name of a tag or a saved segment of this audience. Leave it empty to write to everybody in the audience.",
    required: false,
  }),
  fromName: Property.ShortText({
    displayName: "Sender's name",
    description: "What readers see as the sender.",
    required: true,
  }),
  fromEmail: Property.ShortText({
    displayName: "Sender's email address",
    description:
      "Answers go there as well. Its domain must be verified in Mailchimp: profile icon, Account, Domains.",
    required: true,
  }),
};

export const mailchimpAuth = PieceAuth.CustomAuth({
  description:
    "Each post goes out as an email to this audience, and an email can't be taken back. Connecting sends nothing. The API key gives access to your whole Mailchimp account, because Mailchimp has no smaller permission, and it stops working after a year.",
  required: true,
  props,
  ...connectionChecks<MailchimpSignIn>({
    props,
    check: async (signIn) => {
      await Promise.all([
        checkRole(signIn),
        checkSender(signIn),
        readersOf(signIn, TIMEOUT),
      ]);
    },
    unknown: READERS_UNKNOWN,
    account: async (signIn) => {
      const { name, count } = await readersOf(signIn, TIMEOUT);
      return withReaders(name, count);
    },
  }),
});
