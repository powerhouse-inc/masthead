import { PieceAuth, Property } from "@powerhousedao/pieces-framework";
import { connectionChecks } from "../../shared/connection.js";
import { PostRefused } from "../../shared/errors.js";
import { READERS_UNKNOWN, withReaders } from "../../shared/readers.js";
import { call, type MailchimpSignIn, readersOf } from "./api.js";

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

/**
 * Public mail services, by the ends their domains have. Their addresses may
 * send, but nobody can verify them. Mailchimp is asked about all others.
 */
const PUBLIC_MAIL: Record<string, string> = {
  yahoo:
    "com ca de fr it es ie in at be nl pl pt gr ro se no dk fi cz hu co.uk co.in co.jp co.kr co.id co.th co.nz co.za com.ar com.au com.br com.cn com.co com.hk com.mx com.my com.pe com.ph com.sg com.tr com.tw com.ve com.vn cl",
  hotmail:
    "com ca de fr it es be nl at ch se no dk fi gr cz hu cl rs lt lv ph sg my co.uk co.il co.in co.jp co.kr co.th co.nz co.za com.ar com.au com.br com.hk com.tr com.tw com.vn",
  live: "com ca de fr it be nl at ch se no dk fi ie cl cn in jp ru co.uk co.kr co.za com.ar com.au com.mx com.my com.ph com.pt com.sg",
  outlook:
    "com de fr it es at be dk ie pt cz hu cl in jp kr lv my ph sa sg sk co.id co.il co.th com.ar com.au com.br com.gr com.hr com.tr com.vn",
  gmx: "com de net at ch li org info biz eu us fr es ie tm co.uk co.in",
  yandex: "com ru ua by kz com.tr",
  mail: "com ru ee",
  ...{ gmail: "com", googlemail: "com", ymail: "com", rocketmail: "com" },
  ...{ msn: "com", aol: "com de fr it co.uk", icloud: "com", me: "com" },
  ...{ mac: "com", web: "de", freenet: "de", "t-online": "de", posteo: "de" },
  ...{ mailbox: "org", proton: "me", protonmail: "com ch", pm: "me" },
  ...{ zoho: "com eu", fastmail: "com fm", tutanota: "com de", tuta: "io com" },
  ...{ orange: "fr", free: "fr", laposte: "net", sfr: "fr", wanadoo: "fr" },
  ...{ libero: "it", virgilio: "it", tiscali: "it", qq: "com", "163": "com" },
  ...{ btinternet: "com", comcast: "net", verizon: "net", bluewin: "ch" },
};

function isPublicMail(domain: string): boolean {
  const dot = domain.indexOf(".");
  const [service, end] = [domain.slice(0, dot), domain.slice(dot + 1)];
  return (
    Object.hasOwn(PUBLIC_MAIL, service) &&
    PUBLIC_MAIL[service].split(" ").includes(end)
  );
}

/** https://mailchimp.com/help/verify-a-domain/ */
async function checkSender(signIn: MailchimpSignIn) {
  const [, domain = ""] = signIn.fromEmail.trim().toLowerCase().split("@");
  if (!/^[^\s./]+(?:\.[^\s./]+)+$/.test(domain)) {
    throw new PostRefused(
      "Enter the sender's whole email address, such as anna@example.com.",
    );
  }
  if (isPublicMail(domain)) return;
  const { json, status } = await call(signIn, {
    method: "GET",
    path: `/verified-domains/${encodeURIComponent(domain)}`,
    timeoutMs: TIMEOUT,
    // Mailchimp doesn't know the domain.
    alsoTake: 404,
  });
  const { verified, is_free_email_provider } = (json ?? {}) as {
    verified?: boolean;
    is_free_email_provider?: boolean;
  };
  if (status === 404 || !(verified || is_free_email_provider)) {
    throw new PostRefused(
      `Mailchimp doesn't send from this address yet. Verify ${domain} in Mailchimp first: click your profile icon, then Account, Domains, and press Add & Verify Domain.`,
    );
  }
}

const props = {
  apiKey: PieceAuth.SecretText({
    displayName: "API key",
    description:
      "It gives access to your whole Mailchimp account, because Mailchimp has no smaller permission. It stops working after a year; then make another one.",
    required: true,
  }),
  audience: Property.ShortText({
    displayName: "Audience",
    description:
      "If two have the same name, enter the audience ID instead: More options, Audience settings.",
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
    description: "Answers go there as well.",
    required: true,
  }),
};

export const mailchimpAuth = PieceAuth.CustomAuth({
  description:
    "Each post goes out as an email to your audience, and an email can't be taken back. Connecting sends nothing. 1. In Mailchimp, click your profile icon and choose Profile. 2. Open Extras, then API keys, and press Create A Key. 3. Copy the whole key into this form, with the part at its end such as -us21. Mailchimp shows it only once. 4. Enter the name of your audience, as you see it in Mailchimp under Audience. 5. Enter who the email comes from. The domain of the address must be verified in Mailchimp: profile icon, Account, Domains. Addresses at Gmail and the like work without it.",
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
