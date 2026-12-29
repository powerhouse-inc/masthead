/**
 * Reading a Masthead publication for a bot, in the name of its owner, and
 * holding every reader to membership in this publication. Shared by the
 * reading tools, the change proposals and `clean`.
 */
import type { GlobalStateOf } from "document-model";
import { createHash } from "node:crypto";
import type { Post } from "../../../document-models/post/index.js";
import type { Publication } from "../../../document-models/publication/index.js";
import { moduleById } from "../../../integrations/registry.js";
import { instantOf } from "../../../lib/slots.js";
import type { ReviewRules } from "../../../document-models/post/approval.js";
import { Refusal, type BotContext, type Values } from "./agreement.js";

export const PUBLICATION_TYPE = "masthead/publication";
export const POST_TYPE = "masthead/post";

export type PublicationState = GlobalStateOf<typeof Publication>;
export type PostState = GlobalStateOf<typeof Post>;
export type Channel = PublicationState["channels"][number];
export type Slot = PublicationState["slots"][number];
export type Preset = PublicationState["presets"][number];
export type Member = PublicationState["members"][number];

export interface LoadedPost {
  id: string;
  revision: number;
  changedAt: string;
  state: PostState;
  approved: {
    contentRevision: number;
    approvedAt: string;
  } | null;
  outside: { url: string; state: string; why?: string | null }[];
  mayBeOut: {
    channelId: string;
    state: string;
    at: string | null;
    url: string | null;
  }[];
}

export interface Newsroom {
  time: string;
  from: string | null;
  me: { id: string; name: string; role: Member["role"] };
  publicationId: string;
  publicationRevision: number;
  publication: PublicationState;
  rules: ReviewRules;
  timezone: string;
  posts: LoadedPost[];
}

const ROOM_QUERY = `query MastheadBotRoom($driveId: String!, $from: DateTime) {
  mastheadRoom(driveId: $driveId, from: $from) {
    time
    from
    me { id name role }
    publication {
      id
      revision
      state
      rules { requiredApprovals allowSelfApproval reviewers }
    }
    posts {
      id
      revision
      changedAt
      state
      approved
      outside
      mayBeOut { channelId state at url }
    }
  }
}`;

export const isTypeOpen = (ctx: BotContext, type: string): boolean =>
  ctx.types === null || ctx.types.includes(type);

/** Power Chat lists posts only once there is one. */
export const HOW_TO_OPEN =
  "A chat admin can tick them in Power Chat, in the bot’s Connected apps. They are listed there once the first post exists.";

export function requireTypeOpen(
  ctx: BotContext,
  type: string,
  what: string,
): void {
  if (!isTypeOpen(ctx, type)) {
    throw new Refusal(`${what} aren’t open to this bot. ${HOW_TO_OPEN}`);
  }
}

/** An unknown time zone falls back to UTC. */
function safeZone(timezone: string | null | undefined): string {
  if (!timezone) return "UTC";
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
    }).resolvedOptions().timeZone;
  } catch {
    return "UTC";
  }
}

/**
 * Loads the publication and its posts through `mastheadRoom`, cached per
 * question in `ctx.memory`. When `checkReaders` is true (default), refuses
 * unless every reader in `ctx.readers` is a member of this publication.
 */
export async function loadNewsroom(
  ctx: BotContext,
  options: { from?: string; checkReaders?: boolean } = {},
): Promise<Newsroom> {
  const { from, checkReaders = true } = options;
  const cacheKey = `masthead:room:${from ?? "recent"}`;
  let room = ctx.memory.get(cacheKey) as Newsroom | undefined;
  if (!room) {
    let raw: Record<string, unknown>;
    try {
      raw = await ctx.ask("masthead-api", ROOM_QUERY, {
        driveId: ctx.driveId,
        ...(from ? { from } : {}),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (/not set up|no publication/i.test(message)) {
        throw new Refusal(
          "This drive has no Masthead publication yet. Somebody sets it up by opening Masthead.",
        );
      }
      if (/not a member|can't open/i.test(message)) {
        throw new Refusal(
          "Whoever this bot belongs to isn’t a member of this publication, so nothing from Masthead can be shown here.",
        );
      }
      throw error;
    }
    const data = raw.mastheadRoom as {
      time: string;
      from: string | null;
      me: Newsroom["me"];
      publication: {
        id: string;
        revision: number;
        state: PublicationState;
        rules: ReviewRules;
      } | null;
      posts: LoadedPost[];
    };
    if (!data?.publication) {
      throw new Refusal("This publication couldn’t be loaded right now.");
    }
    room = {
      time: data.time,
      from: data.from,
      me: data.me,
      publicationId: data.publication.id,
      publicationRevision: data.publication.revision,
      publication: data.publication.state,
      rules: data.publication.rules,
      timezone: safeZone(data.publication.state.timezone),
      posts: data.posts,
    };
    ctx.memory.set(cacheKey, room);
  }
  if (checkReaders) requireAllMembers(room, ctx);
  return room;
}

export function memberById(
  publication: Pick<PublicationState, "members">,
  address: string,
): Member | undefined {
  const lower = address.toLowerCase();
  return publication.members.find(({ id }) => id.toLowerCase() === lower);
}

/** Every reader who will see the answer must be a member of this publication. */
export function requireAllMembers(room: Newsroom, ctx: BotContext): void {
  if (
    ctx.readers.length === 0 ||
    !ctx.readers.every((reader) => memberById(room.publication, reader))
  ) {
    throw new Refusal(
      "Not everybody who reads this is a member of this publication, so nothing from Masthead can be shown here.",
    );
  }
}

// ── Masthead's own words (docs/words.md) ──────────────────────────────────

export const STATUS_WORD: Record<PostState["status"], string> = {
  IDEA: "Idea",
  DRAFT: "Draft",
  IN_REVIEW: "In review",
  CHANGES_REQUESTED: "Changes asked for",
  APPROVED: "Approved",
  PUBLISHING: "Going out",
  PUBLISHED: "Out",
  ARCHIVED: "Archived",
};

export const ROLE_WORD: Record<Member["role"], string> = {
  ADMIN: "Admin",
  EDITOR: "Editor",
  AUTHOR: "Author",
};

export const PLACE_ROLE_WORD: Record<
  PostState["destinations"][number]["role"],
  string
> = {
  MAIN: "Main place",
  TEASER: "Teaser",
  COPY: "Copy",
  POST: "Post",
};

export function deliveryWord(
  channel: Channel | undefined,
  status: PostState["deliveries"][number]["status"],
): string {
  const isHandoff =
    channel && moduleById(channel.moduleId)?.delivery.kind === "handoff";
  switch (status) {
    case "SENT":
      return "Out";
    case "SENDING":
      return "Going out";
    case "SKIPPED":
      return "Left out";
    case "FAILED":
      return "Failed";
    case "UNCLEAR":
      return "May be out";
    case "NEEDS_ACTION":
      return isHandoff ? "Publish it there" : "Needs its link";
    case "NEEDS_APPROVAL":
      return "Needs an approval";
    case "WAITING":
    case "QUEUED":
      return "Waits";
  }
}

export function channelStateWord(channel: Channel): string {
  if (!channel.enabled) return "Switched off";
  if (channel.connectionState === "CONNECTED") return "Connected";
  if (channel.connectionState === "DISCONNECTED") return "Not connected";
  const mod = moduleById(channel.moduleId);
  return mod?.signIn ? "Needs a new sign-in" : "Has to be connected again";
}

// ── Text, names and refs ──────────────────────────────────────────────────

export const oneLine = (text: string): string =>
  text.replace(/[\p{C}\s]+/gu, " ").trim();

export const same = (text: string): string =>
  oneLine(text.normalize("NFKC")).toLowerCase();

export const textIn = (args: Values, name: string): string | null => {
  const value = args[name];
  return typeof value === "string" && value.trim() ? value.trim() : null;
};

export const shortTitle = (title: string, most = 70): string => {
  const clean = oneLine(title) || "Untitled post";
  return clean.length > most ? `${clean.slice(0, most - 1)}…` : clean;
};

/** Short reference for a post between the bot and Masthead; never the raw id. */
export const refOf = (postId: string): string =>
  `p-${createHash("sha256").update(postId).digest("hex").slice(0, 8)}`;

export function personName(
  publication: Pick<PublicationState, "members" | "formerMembers">,
  id: string | null | undefined,
): string {
  if (!id) return "Unknown";
  const lower = id.toLowerCase();
  const member = publication.members.find((m) => m.id.toLowerCase() === lower);
  if (member) return cleanText(oneLine(member.name));
  const former = publication.formerMembers.find(
    (m) => m.id.toLowerCase() === lower,
  );
  if (former) return `${cleanText(oneLine(former.name))} (former member)`;
  return "Former member";
}

export function channelName(
  publication: Pick<PublicationState, "channels">,
  channelId: string,
): string {
  const found = publication.channels.find((c) => c.id === channelId);
  return found ? oneLine(found.name) : "Removed channel";
}

export function findPost(room: Newsroom, said: string): LoadedPost {
  const needle = said.trim();
  if (!needle) {
    throw new Refusal("Say which post is meant, by its ref or title.");
  }
  const lower = needle.toLowerCase();
  const byRef = room.posts.find(
    (post) => refOf(post.id) === lower || post.id === needle,
  );
  if (byRef) return byRef;

  const target = same(needle);
  const exact = room.posts.filter((post) => same(post.state.title) === target);
  const found =
    exact.length > 0
      ? exact
      : room.posts.filter((post) => same(post.state.title).includes(target));

  if (found.length === 1) return found[0];
  if (found.length > 1) {
    const list = found
      .slice(0, 4)
      .map(
        (post) =>
          `${refOf(post.id)} (“${shortTitle(post.state.title, 40)}”, ${STATUS_WORD[post.state.status]})`,
      )
      .join(", ");
    throw new Refusal(
      `${found.length} posts match that: ${list}${found.length > 4 ? " and more" : ""}. Say which ref is meant.`,
    );
  }
  throw new Refusal(
    "There is no post like that in this publication. Look for it with masthead_posts.",
  );
}

export async function findMemberByName(
  room: Newsroom,
  ctx: BotContext,
  given: string,
): Promise<Member> {
  const target = same(given.replace(/^\s*@/, ""));
  const inChat = await ctx.names(
    room.publication.members.map(({ id }) => id.toLowerCase()),
  );
  const matches = (check: (label: string) => boolean) =>
    room.publication.members.filter((member) => {
      const chat = inChat.get(member.id.toLowerCase());
      return [member.name, chat ?? ""].some(
        (label) => label && check(same(label)),
      );
    });
  const exact = matches((label) => label === target);
  const found =
    exact.length > 0
      ? exact
      : matches((label) => label.startsWith(`${target} `));
  if (found.length === 1) return found[0];
  if (found.length > 1) {
    throw new Refusal(
      `Several members match “${oneLine(given).slice(0, 40)}”: ${found.map((m) => oneLine(m.name)).join(", ")}. Ask who is meant.`,
    );
  }
  throw new Refusal(
    `Nobody called “${oneLine(given).slice(0, 40)}” is a member of this publication.`,
  );
}

export function findChannelByName(
  publication: PublicationState,
  given: string,
): Channel {
  const target = same(given);
  const exact = publication.channels.filter((c) => same(c.name) === target);
  const found =
    exact.length > 0
      ? exact
      : publication.channels.filter(
          (c) => same(c.name).includes(target) || same(c.moduleId) === target,
        );
  if (found.length === 1) return found[0];
  if (found.length > 1) {
    throw new Refusal(
      `Several channels match “${oneLine(given).slice(0, 40)}”: ${found.map((c) => oneLine(c.name)).join(", ")}. Say which one.`,
    );
  }
  const available = publication.channels.map((c) => oneLine(c.name)).join(", ");
  throw new Refusal(
    `There is no channel called “${oneLine(given).slice(0, 40)}” here. Channels: ${available || "none"}.`,
  );
}

// ── Time formatting in the publication's time zone ────────────────────────

const WEEKDAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

export const weekdayName = (weekday: number): string =>
  WEEKDAYS[weekday - 1] ?? `Day ${weekday}`;

export function formatLocal(iso: string | number, timezone: string): string {
  const date = typeof iso === "number" ? new Date(iso) : new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      weekday: "long",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  const hour = parts.hour === "24" ? "00" : parts.hour;
  return `${parts.weekday} ${parts.year}-${parts.month}-${parts.day} ${hour}:${parts.minute} (${timezone})`;
}

export function localDay(iso: string | number, timezone: string): string {
  const date = typeof iso === "number" ? new Date(iso) : new Date(iso);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function dayIn(args: Values, name: string): string | null {
  const day = textIn(args, name);
  if (day === null) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new Refusal(`“${name}” has to be a day, such as 2026-12-31.`);
  }
  const parsed = Date.parse(`${day}T00:00:00.000Z`);
  if (
    !Number.isFinite(parsed) ||
    new Date(parsed).toISOString().slice(0, 10) !== day
  ) {
    throw new Refusal(`“${name}” isn’t a valid calendar day.`);
  }
  return day;
}

export function timeIn(args: Values, name: string): string | null {
  const raw = textIn(args, name);
  if (raw === null) return null;
  const padded = raw.padStart(5, "0");
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(padded)) {
    throw new Refusal(`“${name}” has to be a time, such as 09:00 or 14:30.`);
  }
  return padded;
}

/** Converts a local day + HH:MM in the publication's time zone to an ISO instant. */
export function localToIso(
  day: string,
  time: string,
  timezone: string,
): string {
  const [hours, minutes] = time.split(":").map(Number);
  const wall =
    Date.parse(`${day}T00:00:00.000Z`) + (hours * 60 + minutes) * 60_000;
  return new Date(instantOf(timezone, wall)).toISOString();
}

export function slotLabelOf(
  publication: PublicationState,
  slotId: string | null | undefined,
): string | null {
  if (!slotId) return null;
  const slot = publication.slots.find((s) => s.id === slotId);
  if (!slot) return null;
  return slot.label
    ? `${slot.label} (${weekdayName(slot.weekday)} ${slot.time})`
    : `${weekdayName(slot.weekday)} ${slot.time}`;
}

export function formatPlaces(
  publication: PublicationState,
  destinations: PostState["destinations"],
): string[] {
  return destinations.map((dest) => {
    const name = channelName(publication, dest.channelId);
    const role = PLACE_ROLE_WORD[dest.role];
    const delay = dest.delayMinutes > 0 ? `, +${dest.delayMinutes} min` : "";
    return `${name} (${role}${delay})`;
  });
}

/** Redacts email addresses and raw wallet addresses from free text. */
export function cleanText(text: string): string {
  return text
    .replace(/[^\s@<>(),;:]+@[^\s@<>(),;]+\.[^\s@<>(),;]+/g, "(email left out)")
    .replace(/\b0x[a-f0-9]{40}\b/gi, "(address left out)");
}
