/**
 * Mailchimp's Marketing API, read on 2026-12-25:
 * - https://mailchimp.com/developer/marketing/api/campaigns/
 * - https://mailchimp.com/developer/marketing/api-concepts/api-structure
 * - https://mailchimp.com/developer/marketing/docs/errors/
 */
import { PostRefused, Unclear } from "../../shared/errors.js";
import {
  type Answer,
  checkAnswer,
  type PlatformAnswers,
  request,
} from "../../shared/http.js";

export interface MailchimpSignIn {
  apiKey: string;
  /** A name or an id, as `segment`. */
  audience: string;
  segment?: string;
  fromName: string;
  fromEmail: string;
}

const MAILCHIMP: PlatformAnswers = {
  name: "Mailchimp",
  reason: ({ json }) => (json as { detail?: unknown } | null)?.detail,
  signInAdvice:
    "An API key stops working after a year. Make a new one in Mailchimp and enter it in the connection.",
  // Such as "a campaign that is currently sending".
  mayBeOnline: ({ json }) =>
    /already|currently sen[dt]/i.test(
      String((json as { detail?: unknown } | null)?.detail),
    ),
};

/** One request to Mailchimp. Throws unless Mailchimp accepted it. */
export async function call(
  { apiKey }: MailchimpSignIn,
  options: {
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    path: string;
    json?: unknown;
    timeoutMs?: number;
    /** A status that doesn't throw, although it is a refusal. */
    alsoTake?: number;
  },
): Promise<Answer> {
  const { method, path, json, timeoutMs = 20_000, alsoTake } = options;
  const key = apiKey.trim();
  // The server of the account stands at the end of its keys, such as `-us21`.
  const server = /-([a-z]{2}\d{1,3})$/.exec(key)?.[1];
  const answer = await request({
    method,
    url: `https://${server ? `${server}.` : ""}api.mailchimp.com/3.0${path}`,
    headers: { Authorization: `Bearer ${key}` },
    json,
    timeoutMs,
  });
  if (answer.status !== alsoTake) checkAnswer(answer, MAILCHIMP);
  return answer;
}

/** The entries of a list that Mailchimp gives under `name`. */
export function entriesOf<T>({ json }: Answer, name: string): T[] {
  const entries = (json as Record<string, unknown> | null)?.[name];
  if (!Array.isArray(entries)) {
    throw new Unclear("Mailchimp's answer can't be read. Nothing was sent.");
  }
  return entries as T[];
}

interface Named {
  id: string | number;
  name: string;
}

/** The one entry with this id or name. */
function find<T extends Named>(
  entries: readonly T[],
  typed: string,
  { what, idName }: { what: string; idName: string },
): T {
  const wanted = typed.trim();
  const byId = entries.find(({ id }) => String(id) === wanted);
  if (byId) return byId;
  const [first, second] = entries.filter(
    ({ name }) => name.trim().toLowerCase() === wanted.toLowerCase(),
  );
  if (second as T | undefined) {
    throw new PostRefused(
      `Mailchimp has more than one ${what} called “${wanted}”. Enter the ${idName} in the connection instead.`,
    );
  }
  if (!(first as T | undefined)) {
    const names = entries.slice(0, 5).map(({ name }) => `“${name}”`);
    const there = names.length > 0 ? ` There is ${names.join(", ")}.` : "";
    throw new PostRefused(
      `Mailchimp has no ${what} called “${wanted}”.${there} Check the connection.`,
    );
  }
  return first;
}

type Audience = Named & { stats?: { member_count?: number } };

export type Segment = Named & {
  member_count?: number;
  /** A tag is "static" and has no `options`. */
  type?: string;
  options?: { match?: string; conditions?: Record<string, unknown>[] };
};

/**
 * Who gets the email. `name` has the ids in it, so that the app can tell another
 * audience of the same name. If the audience, tag or segment isn't there, it refuses:
 * nobody else may get the email instead.
 */
export async function readersOf(signIn: MailchimpSignIn, timeoutMs?: number) {
  const lists = await call(signIn, {
    method: "GET",
    path: "/lists?count=1000&fields=lists.id,lists.name,lists.stats.member_count",
    timeoutMs,
  });
  const audience = find(entriesOf<Audience>(lists, "lists"), signIn.audience, {
    what: "audience",
    idName: "audience ID",
  });
  if (!signIn.segment?.trim()) {
    return {
      name: `${audience.name} (${audience.id})`,
      count: audience.stats?.member_count,
      audienceId: audience.id,
    };
  }
  const segments = await call(signIn, {
    method: "GET",
    path: `/lists/${encodeURIComponent(audience.id)}/segments?count=1000&fields=segments.id,segments.name,segments.member_count`,
    timeoutMs,
  });
  const segment = find(
    entriesOf<Segment>(segments, "segments"),
    signIn.segment,
    { what: "tag or segment", idName: "number of the segment" },
  );
  return {
    name: `${audience.name}, ${segment.name} (${audience.id}/${segment.id})`,
    count: segment.member_count,
    audienceId: audience.id,
    segmentId: segment.id,
  };
}

/** The wanted tag or segment with its own conditions, if there is one. */
export async function segmentOf(
  signIn: MailchimpSignIn,
  {
    audienceId,
    segmentId,
  }: { audienceId: Named["id"]; segmentId?: Named["id"] },
): Promise<Segment | undefined> {
  if (segmentId === undefined) return undefined;
  const list = encodeURIComponent(audienceId);
  const { json } = await call(signIn, {
    method: "GET",
    path: `/lists/${list}/segments/${encodeURIComponent(segmentId)}?fields=id,type,options`,
  });
  return (json ?? {}) as Segment;
}
