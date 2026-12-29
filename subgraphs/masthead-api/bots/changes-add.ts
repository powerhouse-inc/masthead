/**
 * Shared helpers for Masthead bot change proposals, plus adding one or
 * several ideas/drafts through `mastheadCreatePost`.
 */
import { createHash } from "node:crypto";
import { hrefOf } from "../../../editors/masthead/lib/place.js";
import { moduleById } from "../../../integrations/registry.js";
import { LIMITS } from "../../../lib/limits.js";
import { can } from "../../../lib/roles.js";
import { nextFreeSlots, slotAt } from "../../../lib/slots.js";
import {
  Refusal,
  type BotChange,
  type BotContext,
  type CardLine,
  type Done,
  type Plan,
  type Values,
} from "./agreement.js";
import {
  dayIn,
  findChannelByName,
  formatLocal,
  formatPlaces,
  isTypeOpen,
  loadNewsroom,
  localToIso,
  memberById,
  oneLine,
  PLACE_ROLE_WORD,
  POST_TYPE,
  requireTypeOpen,
  same,
  shortTitle,
  slotLabelOf,
  STATUS_WORD,
  textIn,
  timeIn,
  type Newsroom,
  type PostState,
} from "./newsroom.js";

const MOST_BATCH = 15;

type PlaceRole = PostState["destinations"][number]["role"];
type PlaceInput = { channelId: string; role: PlaceRole; delayMinutes: number };
export type SlotInput = { slotAt: string; slotId: string | null };

interface NewPostTodo {
  title: string;
  brief: string | null;
  /** Markdown. A post that has one is a draft. */
  body: string | null;
  status: "IDEA" | "DRAFT";
  destinations: PlaceInput[];
  slot: SlotInput | null;
}

export const hash = (value: unknown): string =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

export function requireOwnerRole(
  room: Newsroom,
  ctx: BotContext,
  action: "createPost" | "schedule",
): void {
  const owner = memberById(room.publication, ctx.readers[0] ?? "");
  if (!owner) {
    throw new Refusal(
      "Whoever this bot belongs to isn’t a member of this publication.",
    );
  }
  if (!can(owner.role, action, true)) {
    throw new Refusal(
      action === "schedule"
        ? "Only an editor or admin of this publication can set or move a post’s time. Whoever this bot belongs to is an author."
        : "Whoever this bot belongs to may not do that in this publication.",
    );
  }
}

export async function mayWithRole(
  who: string,
  ctx: BotContext,
  action: "createPost" | "schedule",
): Promise<boolean> {
  if (!isTypeOpen(ctx, POST_TYPE)) return false;
  try {
    const room = await loadNewsroom(ctx, { checkReaders: false });
    const member = memberById(room.publication, who);
    return member !== undefined && can(member.role, action, true);
  } catch {
    return false;
  }
}

function parseFirstStatus(given: string | null): "IDEA" | "DRAFT" {
  if (!given) return "IDEA";
  const target = same(given);
  if (target === "idea") return "IDEA";
  if (target === "draft") return "DRAFT";
  throw new Refusal("A new post starts as either Idea or Draft.");
}

const PLACE_ROLES: readonly PlaceRole[] = ["MAIN", "TEASER", "COPY", "POST"];

function parsePlaceRole(given: unknown): PlaceRole {
  const text = typeof given === "string" ? same(given) : "";
  const found = PLACE_ROLES.find(
    (role) => same(role) === text || same(PLACE_ROLE_WORD[role]) === text,
  );
  if (!found) {
    throw new Refusal(
      "A place’s role must be Main place, Teaser, Copy or Post.",
    );
  }
  return found;
}

function parseStringPlace(
  text: string,
  publication: Newsroom["publication"],
): PlaceInput {
  const delayMatch = text.match(
    /\(\s*\+?(\d+)\s*(?:m|min|minutes?)?\s*\)\s*$/i,
  );
  const delayMinutes = delayMatch ? Number(delayMatch[1]) : 0;
  const withoutDelay = delayMatch
    ? text.slice(0, delayMatch.index).trim()
    : text.trim();
  const colon = withoutDelay.indexOf(":");
  const channelText =
    colon >= 0 ? withoutDelay.slice(0, colon).trim() : withoutDelay;
  const roleText = colon >= 0 ? withoutDelay.slice(colon + 1).trim() : "";
  const channel = findChannelByName(publication, channelText);
  const mod = moduleById(channel.moduleId);
  const role = roleText
    ? parsePlaceRole(roleText)
    : (mod?.content.roles[0] ?? "MAIN");
  if (mod && !mod.content.roles.includes(role)) {
    throw new Refusal(
      `${oneLine(channel.name)} can’t be used as ${PLACE_ROLE_WORD[role]}.`,
    );
  }
  return { channelId: channel.id, role, delayMinutes };
}

function resolvePlaces(args: Values, room: Newsroom): PlaceInput[] {
  const { publication } = room;
  const rawPlaces = args.places;
  if (Array.isArray(rawPlaces) && rawPlaces.length > 0) {
    if (rawPlaces.length > LIMITS.places) {
      throw new Refusal(`A post can go to ${LIMITS.places} channels at most.`);
    }
    const seen = new Set<string>();
    const destinations: PlaceInput[] = [];
    for (const item of rawPlaces) {
      if (typeof item === "string") {
        const parsed = parseStringPlace(item, publication);
        if (seen.has(parsed.channelId)) {
          throw new Refusal("Name each channel once.");
        }
        seen.add(parsed.channelId);
        destinations.push(parsed);
        continue;
      }
      if (typeof item !== "object" || item === null) {
        throw new Refusal("Each place needs a channel and a role.");
      }
      const entry = item as Values;
      const channelText = textIn(entry, "channel");
      if (!channelText) throw new Refusal("Each place needs a channel name.");
      const channel = findChannelByName(publication, channelText);
      if (seen.has(channel.id)) {
        throw new Refusal(
          `“${oneLine(channel.name)}” is listed twice. Name each channel once.`,
        );
      }
      seen.add(channel.id);
      const role = parsePlaceRole(entry.role);
      const mod = moduleById(channel.moduleId);
      if (mod && !mod.content.roles.includes(role)) {
        throw new Refusal(
          `${oneLine(channel.name)} can’t be used as ${PLACE_ROLE_WORD[role]}.`,
        );
      }
      const rawDelay =
        entry.delay_minutes === undefined || entry.delay_minutes === null
          ? 0
          : Number(entry.delay_minutes);
      if (!Number.isInteger(rawDelay) || rawDelay < 0) {
        throw new Refusal(
          "A delay has to be zero or a whole number of minutes.",
        );
      }
      destinations.push({
        channelId: channel.id,
        role,
        delayMinutes: rawDelay,
      });
    }
    const needsMain = destinations.some(
      (d) => d.role === "TEASER" || d.role === "COPY",
    );
    const hasMain = destinations.some((d) => d.role === "MAIN");
    if (needsMain && !hasMain) {
      throw new Refusal(
        "A teaser or copy needs a main place on the same post.",
      );
    }
    return destinations;
  }

  const presetName = textIn(args, "preset");
  if (presetName) {
    const target = same(presetName);
    const preset = publication.presets.find((p) => same(p.name) === target);
    if (!preset) {
      const names = publication.presets.map((p) => oneLine(p.name)).join(", ");
      throw new Refusal(
        `There is no preset called “${oneLine(presetName).slice(0, 40)}”. Presets: ${names || "none"}.`,
      );
    }
    return preset.destinations.map(({ channelId, role, delayMinutes }) => ({
      channelId,
      role,
      delayMinutes,
    }));
  }
  return [];
}

export function takenSlotTimes(
  room: Newsroom,
  excludePostIds: readonly string[] = [],
): Map<number, { postId: string; isSlot: boolean }> {
  const taken = new Map<number, { postId: string; isSlot: boolean }>();
  for (const post of room.posts) {
    if (excludePostIds.includes(post.id)) continue;
    const { schedule, status } = post.state;
    if (!schedule || status === "ARCHIVED") continue;
    const ms = Date.parse(schedule.slotAt);
    const prev = taken.get(ms);
    taken.set(ms, {
      postId: post.id,
      isSlot: (prev?.isSlot ?? false) || schedule.slotId !== null,
    });
  }
  return taken;
}

export function resolveSlot(
  args: Values,
  room: Newsroom,
  ctx: BotContext,
  extraTaken: Set<number>,
  excludePostIds: readonly string[] = [],
): SlotInput | null {
  const useFree = args.next_free_slot === true;
  const day = dayIn(args, "day");
  const time = timeIn(args, "time");

  if (!useFree && !day && !time) return null;
  if (useFree && (day || time)) {
    throw new Refusal(
      "Choose either the next free slot or a specific day and time, not both.",
    );
  }
  if (!useFree && (!day || !time)) {
    throw new Refusal("Give both “day” (YYYY-MM-DD) and “time” (HH:MM).");
  }

  const taken = takenSlotTimes(room, excludePostIds);
  if (useFree) {
    if (room.publication.slots.length === 0) {
      throw new Refusal(
        "This publication has no weekly slots set up. Give a specific day and time instead.",
      );
    }
    const usedDates = [
      ...[...taken.keys()].map((ms) => new Date(ms)),
      ...[...extraTaken].map((ms) => new Date(ms)),
    ];
    const [free] = nextFreeSlots(
      room.publication.slots,
      room.timezone,
      usedDates,
      new Date(ctx.now),
      1,
    );
    if (!free) {
      throw new Refusal("There is no free weekly slot in the next 26 weeks.");
    }
    extraTaken.add(free.at.getTime());
    return { slotAt: free.at.toISOString(), slotId: free.slotId };
  }

  const iso = localToIso(day!, time!, room.timezone);
  const ms = Date.parse(iso);
  if (ms <= ctx.now) {
    throw new Refusal("That time has already passed. Choose a later time.");
  }
  const matchedSlotId =
    slotAt(room.publication.slots, room.timezone, new Date(ms)) ?? null;
  const existing = taken.get(ms);
  if (
    (existing && (matchedSlotId !== null || existing.isSlot)) ||
    (matchedSlotId !== null && extraTaken.has(ms))
  ) {
    throw new Refusal(
      "Another post already has the weekly slot at that time. Choose another time or a free slot.",
    );
  }
  if (matchedSlotId !== null) extraTaken.add(ms);
  return { slotAt: iso, slotId: matchedSlotId };
}

function buildNewPost(
  args: Values,
  room: Newsroom,
  ctx: BotContext,
  extraTaken: Set<number>,
): NewPostTodo {
  const title = textIn(args, "title");
  if (!title) throw new Refusal("A new post needs a title.");
  if (title.length > LIMITS.title) {
    throw new Refusal(
      `The title is too long (up to ${LIMITS.title} characters).`,
    );
  }
  const brief = textIn(args, "brief");
  if (brief && brief.length > LIMITS.brief) {
    throw new Refusal(
      `The brief is too long (up to ${LIMITS.brief.toLocaleString("en-US")} characters).`,
    );
  }
  const body = textIn(args, "text");
  if (body && body.length > LIMITS.body) {
    throw new Refusal(
      `The text is too long (up to ${LIMITS.body.toLocaleString("en-US")} characters).`,
    );
  }
  // As in Masthead itself: an idea that has a text is a draft.
  const status = body ? "DRAFT" : parseFirstStatus(textIn(args, "status"));
  const destinations = resolvePlaces(args, room);
  const slot = resolveSlot(args, room, ctx, extraTaken);
  return { title: oneLine(title), brief, body, status, destinations, slot };
}

export function formatWhenWithSlot(
  room: Newsroom,
  slot: { slotAt: string; slotId?: string | null } | null | undefined,
): string {
  if (!slot) return "No time set";
  const label = slotLabelOf(room.publication, slot.slotId);
  const when = formatLocal(slot.slotAt, room.timezone);
  return label ? `${when} — ${label}` : when;
}

const CREATE_POST_MUTATION = `mutation MastheadBotCreatePost(
  $driveId: String!
  $origin: String!
  $title: String!
  $brief: String
  $body: String
  $aiAssisted: Boolean
  $status: MastheadFirstStatus!
  $destinations: [MastheadDestinationInput!]
  $slot: MastheadSlotInput
) {
  mastheadCreatePost(
    driveId: $driveId
    origin: $origin
    title: $title
    brief: $brief
    body: $body
    aiAssisted: $aiAssisted
    status: $status
    destinations: $destinations
    slot: $slot
  ) {
    postId
    slotAt
    withoutSlot { code message }
  }
}`;

/** What one new post is made with. */
const creationOf = (driveId: string, origin: string, todo: NewPostTodo) => ({
  driveId,
  origin,
  title: todo.title,
  brief: todo.brief,
  ...(todo.body ? { body: todo.body, aiAssisted: true } : {}),
  status: todo.status,
  ...(todo.destinations.length > 0 ? { destinations: todo.destinations } : {}),
  ...(todo.slot ? { slot: todo.slot } : {}),
});

/** The first lines, and how much there is besides: the post itself has it all. */
function beginningOf(text: string, most: number): string {
  if (text.length <= most) return text;
  const start = text.slice(0, most).toWellFormed().trimEnd();
  return `${start}… (${text.length.toLocaleString("en-US")} characters in all)`;
}

/** The button on the card that opens the post. */
export const postPage = (postId: string, label = "Open in Masthead") => [
  { label, at: hrefOf("post", postId) },
];

function originFrom(changeId: string, suffix = ""): string {
  // mastheadCreatePost requires origin of at least 16 chars
  return `bot-${hash([changeId, suffix]).slice(0, 32)}`;
}

const ADD_POST_FIELDS = {
  title: {
    type: "string",
    description: `Title of the post (up to ${LIMITS.title} characters).`,
  },
  status: {
    type: "string",
    enum: ["Idea", "Draft"],
    description:
      "Whether it starts as an Idea (default) or a Draft. With a text it is a Draft.",
  },
  brief: {
    type: "string",
    description: "Short planning note or brief (not published).",
  },
  text: {
    type: "string",
    description:
      "The text itself as Markdown, without the title. Give it when the person asked you to write the post; it then starts as a Draft for them to edit. Leave it out for a mere idea.",
  },
  preset: {
    type: "string",
    description: "Name of a publication preset to use for its places.",
  },
  places: {
    type: "array",
    description: "Channels the post will go to (overrides preset).",
    items: {
      type: "object",
      properties: {
        channel: { type: "string", description: "Channel name." },
        role: {
          type: "string",
          enum: ["Main place", "Teaser", "Copy", "Post"],
          description: "Role of this place.",
        },
        delay_minutes: {
          type: "integer",
          minimum: 0,
          description: "Minutes after the main place (default 0).",
        },
      },
      required: ["channel", "role"],
    },
  },
  day: {
    type: "string",
    description:
      "Optional scheduled day (YYYY-MM-DD in publication time zone; editors/admins only).",
  },
  time: {
    type: "string",
    description:
      "Optional scheduled time (HH:MM in publication time zone; editors/admins only).",
  },
  next_free_slot: {
    type: "boolean",
    description: "Assign the next free weekly slot (editors/admins only).",
  },
};

export const addPost: BotChange = {
  name: "masthead_add_post",
  label: "Add an idea or draft",
  about:
    "Create a new idea or draft with its title, text, brief, places and optional time.",
  description:
    "Propose adding one new idea or draft to Masthead, with its text if you were asked to write one. Nobody has approved it yet: people edit it, ask for review and approve it in Masthead.",
  parameters: {
    type: "object",
    properties: ADD_POST_FIELDS,
    required: ["title"],
  },
  careful: false,

  async plan(args, ctx): Promise<Plan> {
    requireTypeOpen(ctx, POST_TYPE, "Posts");
    const room = await loadNewsroom(ctx);
    requireOwnerRole(room, ctx, "createPost");
    const todo = buildNewPost(args, room, ctx, new Set());
    if (todo.slot) requireOwnerRole(room, ctx, "schedule");

    const lines: CardLine[] = [
      { label: "Title", after: todo.title },
      { label: "Status", after: STATUS_WORD[todo.status] },
      ...(todo.brief
        ? [{ label: "Brief", after: beginningOf(todo.brief, 1_500) }]
        : []),
      ...(todo.body
        ? [{ label: "Text", after: beginningOf(todo.body, 1_500) }]
        : []),
      ...(todo.destinations.length > 0
        ? [
            {
              label: "Places",
              after: formatPlaces(
                room.publication,
                todo.destinations.map((d) => ({
                  ...d,
                  text: null,
                  mediaId: null,
                  withoutMedia: false,
                })),
              ).join(", "),
            },
          ]
        : []),
      ...(todo.slot
        ? [{ label: "Time", after: formatWhenWithSlot(room, todo.slot) }]
        : []),
      {
        label: "Next step",
        after: todo.body
          ? "Read and edit it in Masthead, then ask for review. It doesn’t go out before somebody approves it."
          : "Open it in Masthead to write its text.",
      },
    ];

    return {
      title: `Add ${STATUS_WORD[todo.status].toLowerCase()}: “${shortTitle(todo.title, 50)}”`,
      lines,
      touches: [ctx.driveId],
      basis: hash({
        publicationId: room.publicationId,
        publicationRevision: room.publicationRevision,
        slotTaken: todo.slot
          ? takenSlotTimes(room).has(Date.parse(todo.slot.slotAt))
          : null,
        todo,
      }),
      todo,
    };
  },

  async run(rawTodo, ctx): Promise<Done> {
    const todo = rawTodo as NewPostTodo;
    const result = (await ctx.change(
      "masthead-api",
      CREATE_POST_MUTATION,
      creationOf(ctx.driveId, originFrom(ctx.changeId), todo),
    )) as {
      mastheadCreatePost: {
        postId: string;
        withoutSlot: { code: string; message: string } | null;
      };
    };
    const { postId, withoutSlot } = result.mastheadCreatePost;
    const note = withoutSlot
      ? ` Created without a time: ${withoutSlot.message}`
      : "";
    return {
      text: `Added ${STATUS_WORD[todo.status].toLowerCase()} “${shortTitle(todo.title)}”.${note}`,
      documents: [{ id: postId, title: todo.title }],
      links: postPage(postId),
    };
  },

  may(who, rawTodo, ctx) {
    const todo = rawTodo as NewPostTodo;
    return mayWithRole(who, ctx, todo.slot ? "schedule" : "createPost");
  },
};

const BATCH_POST_FIELDS = {
  ...ADD_POST_FIELDS,
  places: {
    type: "array",
    description:
      'Channels the post will go to, each as "Channel: Role" (e.g. "Blog: Main place", "Letter: Copy (+30)").',
    items: { type: "string" },
  },
};

export const addPosts: BotChange = {
  name: "masthead_add_posts",
  label: "Add several ideas or drafts",
  about: "Create a batch of ideas or drafts together on one approval card.",
  description: `Propose adding up to ${MOST_BATCH} ideas or drafts at once on a single card.`,
  parameters: {
    type: "object",
    properties: {
      posts: {
        type: "array",
        description: `Up to ${MOST_BATCH} posts to add.`,
        items: {
          type: "object",
          properties: BATCH_POST_FIELDS,
          required: ["title"],
        },
      },
    },
    required: ["posts"],
  },
  careful: false,

  async plan(args, ctx): Promise<Plan> {
    requireTypeOpen(ctx, POST_TYPE, "Posts");
    if (!Array.isArray(args.posts) || args.posts.length === 0) {
      throw new Refusal("Give at least one post to add.");
    }
    if (args.posts.length > MOST_BATCH) {
      throw new Refusal(
        `Add up to ${MOST_BATCH} posts on one card. Split larger lists into parts.`,
      );
    }
    const room = await loadNewsroom(ctx);
    requireOwnerRole(room, ctx, "createPost");
    const extraTaken = new Set<number>();
    const items: NewPostTodo[] = [];
    for (const raw of args.posts) {
      if (typeof raw !== "object" || raw === null) {
        throw new Refusal("Each entry in “posts” needs at least a title.");
      }
      items.push(buildNewPost(raw as Values, room, ctx, extraTaken));
    }
    if (items.some((item) => item.slot !== null)) {
      requireOwnerRole(room, ctx, "schedule");
    }

    const lines: CardLine[] = items.map((item, index) => {
      const parts = [STATUS_WORD[item.status]];
      if (item.destinations.length > 0) {
        parts.push(
          formatPlaces(
            room.publication,
            item.destinations.map((d) => ({
              ...d,
              text: null,
              mediaId: null,
              withoutMedia: false,
            })),
          ).join(", "),
        );
      }
      if (item.slot) parts.push(formatWhenWithSlot(room, item.slot));
      if (item.brief) parts.push(`Brief: ${shortTitle(item.brief, 120)}`);
      if (item.body)
        parts.push(`Text: ${beginningOf(oneLine(item.body), 300)}`);
      return {
        label: `${index + 1}. ${shortTitle(item.title, 48)}`,
        after: parts.join(" · "),
      };
    });

    const taken = takenSlotTimes(room);
    return {
      title: `Add ${items.length} ${items.length === 1 ? "post" : "posts"}`,
      lines,
      touches: [ctx.driveId],
      basis: hash({
        publicationId: room.publicationId,
        publicationRevision: room.publicationRevision,
        takenSlots: items.map((item) =>
          item.slot ? taken.has(Date.parse(item.slot.slotAt)) : null,
        ),
        items,
      }),
      todo: { items },
    };
  },

  async run(rawTodo, ctx): Promise<Done> {
    const { items } = rawTodo as { items: NewPostTodo[] };
    const documents: { id: string; title: string }[] = [];
    const warnings: string[] = [];
    for (const [index, item] of items.entries()) {
      const result = (await ctx.change(
        "masthead-api",
        CREATE_POST_MUTATION,
        creationOf(ctx.driveId, originFrom(ctx.changeId, String(index)), item),
      )) as {
        mastheadCreatePost: {
          postId: string;
          withoutSlot: { code: string; message: string } | null;
        };
      };
      documents.push({
        id: result.mastheadCreatePost.postId,
        title: item.title,
      });
      if (result.mastheadCreatePost.withoutSlot) {
        warnings.push(
          `“${shortTitle(item.title, 40)}”: ${result.mastheadCreatePost.withoutSlot.message}`,
        );
      }
    }
    const extra =
      warnings.length > 0 ? ` Without a time: ${warnings.join(" ")}` : "";
    return {
      text: `Added ${documents.length} ${documents.length === 1 ? "post" : "posts"} in Masthead.${extra}`,
      documents,
      links: [{ label: "Open Masthead", at: hrefOf("board") }],
    };
  },

  may(who, rawTodo, ctx) {
    const { items } = rawTodo as { items: NewPostTodo[] };
    const needsSchedule = items.some((item) => item.slot !== null);
    return mayWithRole(who, ctx, needsSchedule ? "schedule" : "createPost");
  },
};
