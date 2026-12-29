/**
 * The reading tools Masthead offers to bots: an overview of the publication,
 * a filterable list/search of posts, and the full view of one post.
 */
import {
  approvalState,
  standingApprovals,
  reviewsOfText,
} from "../../../document-models/post/approval.js";
import { moduleById } from "../../../integrations/registry.js";
import { blocking, problems } from "../../../lib/compose.js";
import { channelsOf, modulesOf } from "../../../lib/publication.js";
import { nextFreeSlots } from "../../../lib/slots.js";
import {
  Refusal,
  type Answer,
  type BotContext,
  type BotTool,
  type Values,
} from "./agreement.js";
import {
  channelName,
  channelStateWord,
  cleanText,
  dayIn,
  deliveryWord,
  findChannelByName,
  findMemberByName,
  findPost,
  formatLocal,
  formatPlaces,
  HOW_TO_OPEN,
  isTypeOpen,
  loadNewsroom,
  localDay,
  oneLine,
  personName,
  PLACE_ROLE_WORD,
  POST_TYPE,
  PUBLICATION_TYPE,
  refOf,
  requireTypeOpen,
  ROLE_WORD,
  same,
  shortTitle,
  slotLabelOf,
  STATUS_WORD,
  textIn,
  weekdayName,
  type LoadedPost,
  type Newsroom,
  type PostState,
} from "./newsroom.js";

const MOST_ROWS = 50;
const DEFAULT_ROWS = 20;
const MOST_BODY = 12_000;
const MOST_COMMENTS = 30;
const MOST_NEXT = 10;
const DEFAULT_FREE_SLOTS = 6;
const MOST_FREE_SLOTS = 20;

const ALL_STATUSES: readonly PostState["status"][] = [
  "IDEA",
  "DRAFT",
  "IN_REVIEW",
  "CHANGES_REQUESTED",
  "APPROVED",
  "PUBLISHING",
  "PUBLISHED",
  "ARCHIVED",
];

const STATUS_WORDS = ALL_STATUSES.map((status) => STATUS_WORD[status]);

function parseStatus(given: string | null): PostState["status"] | null {
  if (!given) return null;
  const target = same(given);
  const found = ALL_STATUSES.find(
    (status) => same(STATUS_WORD[status]) === target || same(status) === target,
  );
  if (!found) {
    throw new Refusal(`Status must be one of: ${STATUS_WORDS.join(", ")}.`);
  }
  return found;
}

function docList(
  posts: readonly LoadedPost[],
): { id: string; title: string }[] {
  const seen = new Set<string>();
  const docs: { id: string; title: string }[] = [];
  for (const post of posts) {
    if (seen.has(post.id)) continue;
    seen.add(post.id);
    docs.push({ id: post.id, title: shortTitle(post.state.title, 80) });
  }
  return docs;
}

function postSummaryRow(room: Newsroom, post: LoadedPost) {
  const { state } = post;
  const { publication, timezone } = room;
  const when = state.schedule
    ? formatLocal(state.schedule.slotAt, timezone)
    : state.publishedAt
      ? `Out since ${formatLocal(state.publishedAt, timezone)}`
      : null;
  return {
    ref: refOf(post.id),
    title: cleanText(oneLine(state.title)) || "Untitled post",
    status: STATUS_WORD[state.status],
    author: personName(publication, state.author?.id),
    ...(when ? { when } : {}),
    places: formatPlaces(publication, state.destinations),
    hasText: state.body.trim().length > 0,
    hasBrief: state.brief.trim().length > 0,
    comments: state.comments.length,
  };
}

function channelLimitText(
  moduleId: string,
  settings: readonly { key: string; value: string }[],
): string | null {
  const mod = moduleById(moduleId);
  if (!mod) return null;
  const max = mod.content.maxLengthFor?.(settings) ?? mod.content.maxLength;
  if (max === undefined)
    return mod.content.shape === "article" ? "Long article" : null;
  const unit = mod.content.unit ?? "characters";
  return `Up to ${max.toLocaleString("en-US")} ${unit}`;
}

async function runOverview(args: Values, ctx: BotContext): Promise<Answer> {
  requireTypeOpen(ctx, PUBLICATION_TYPE, "Publication details");
  const room = await loadNewsroom(ctx);
  const { publication, timezone } = room;
  const rawFree = Number(args.free_slots ?? DEFAULT_FREE_SLOTS);
  const freeCount = Number.isFinite(rawFree)
    ? Math.min(MOST_FREE_SLOTS, Math.max(1, Math.trunc(rawFree)))
    : DEFAULT_FREE_SLOTS;

  const inChat = await ctx.names(
    publication.members.map(({ id }) => id.toLowerCase()),
  );
  const team = publication.members.map((member) => {
    const name = cleanText(oneLine(member.name));
    const chat = inChat.get(member.id.toLowerCase());
    return {
      name,
      role: ROLE_WORD[member.role],
      ...(chat && same(chat) !== same(name)
        ? { inTheChat: cleanText(oneLine(chat)) }
        : {}),
    };
  });

  const channels = publication.channels.map((channel) => {
    const mod = moduleById(channel.moduleId);
    const limit = channelLimitText(channel.moduleId, channel.settings);
    return {
      name: oneLine(channel.name),
      service: mod?.name ?? channel.moduleId,
      state: channelStateWord(channel),
      roles: mod ? mod.content.roles.map((r) => PLACE_ROLE_WORD[r]) : [],
      ...(limit ? { limit } : {}),
    };
  });

  const presets = publication.presets.map((preset) => ({
    name: oneLine(preset.name),
    places: formatPlaces(
      publication,
      preset.destinations.map((d) => ({
        ...d,
        text: null,
        mediaId: null,
        withoutMedia: false,
      })),
    ),
  }));

  const weeklySlots = publication.slots.map((slot) => {
    const preset = slot.presetId
      ? publication.presets.find((p) => p.id === slot.presetId)?.name
      : undefined;
    return {
      weekday: weekdayName(slot.weekday),
      time: slot.time,
      ...(slot.label ? { label: oneLine(slot.label) } : {}),
      ...(preset ? { preset: oneLine(preset) } : {}),
    };
  });

  const header = {
    publication: cleanText(oneLine(publication.name ?? "Masthead")),
    ...(publication.tagline
      ? { tagline: cleanText(oneLine(publication.tagline)) }
      : {}),
    ...(publication.language ? { language: publication.language } : {}),
    timeZone: timezone,
    now: formatLocal(ctx.now, timezone),
    reviewRules: {
      requiredApprovals: room.rules.requiredApprovals,
      allowSelfApproval: room.rules.allowSelfApproval,
    },
    channels,
    presets,
    team,
    weeklySlots,
  };

  if (!isTypeOpen(ctx, POST_TYPE)) {
    return {
      text: JSON.stringify({
        ...header,
        note: `Posts aren’t open to this bot, so schedules and drafts aren’t shown. ${HOW_TO_OPEN}`,
      }),
      documents: [],
    };
  }

  const active = room.posts.filter(
    ({ state }) => state.status !== "PUBLISHED" && state.status !== "ARCHIVED",
  );
  const counts: Record<string, number> = {};
  for (const post of active) {
    const label = STATUS_WORD[post.state.status];
    counts[label] = (counts[label] ?? 0) + 1;
  }

  const mentioned: LoadedPost[] = [];
  const inReview = active
    .filter(({ state }) => state.status === "IN_REVIEW")
    .map((post) => {
      mentioned.push(post);
      const approval = approvalState(post.state, room.rules);
      return {
        ref: refOf(post.id),
        title: cleanText(oneLine(post.state.title)) || "Untitled post",
        author: personName(publication, post.state.author?.id),
        missingApprovals: approval.missing,
        ...(post.state.schedule
          ? { when: formatLocal(post.state.schedule.slotAt, timezone) }
          : {}),
      };
    });

  const changesAsked = active
    .filter(({ state }) => state.status === "CHANGES_REQUESTED")
    .map((post) => {
      mentioned.push(post);
      const approval = approvalState(post.state, room.rules);
      return {
        ref: refOf(post.id),
        title: cleanText(oneLine(post.state.title)) || "Untitled post",
        author: personName(publication, post.state.author?.id),
        askedBy: approval.changesRequestedBy.map((id) =>
          personName(publication, id),
        ),
      };
    });

  const deliveryNeeds = active
    .filter(
      ({ state }) =>
        state.status === "PUBLISHING" &&
        state.deliveries.some((d) =>
          ["FAILED", "UNCLEAR", "NEEDS_ACTION", "NEEDS_APPROVAL"].includes(
            d.status,
          ),
        ),
    )
    .map((post) => {
      mentioned.push(post);
      return {
        ref: refOf(post.id),
        title: cleanText(oneLine(post.state.title)) || "Untitled post",
        places: post.state.deliveries
          .filter((d) =>
            ["FAILED", "UNCLEAR", "NEEDS_ACTION", "NEEDS_APPROVAL"].includes(
              d.status,
            ),
          )
          .map((d) => ({
            channel: channelName(publication, d.channelId),
            status: deliveryWord(
              publication.channels.find((c) => c.id === d.channelId),
              d.status,
            ),
          })),
      };
    });

  const goingOutNext = active
    .filter(({ state }) => state.schedule !== null)
    .toSorted(
      (a, b) =>
        Date.parse(a.state.schedule!.slotAt) -
        Date.parse(b.state.schedule!.slotAt),
    )
    .slice(0, MOST_NEXT)
    .map((post) => {
      mentioned.push(post);
      return postSummaryRow(room, post);
    });

  const takenDates = active
    .filter(({ state }) => state.schedule !== null)
    .map(({ state }) => new Date(state.schedule!.slotAt));

  const freeSlots = nextFreeSlots(
    publication.slots,
    timezone,
    takenDates,
    new Date(ctx.now),
    freeCount,
  ).map(({ slotId, at }) => {
    const slot = publication.slots.find((s) => s.id === slotId);
    const preset = slot?.presetId
      ? publication.presets.find((p) => p.id === slot.presetId)?.name
      : undefined;
    return {
      when: formatLocal(at.toISOString(), timezone),
      ...(slot?.label ? { label: oneLine(slot.label) } : {}),
      ...(preset ? { preset: oneLine(preset) } : {}),
    };
  });

  return {
    text: JSON.stringify({
      ...header,
      activePostCounts: counts,
      waitsFor: {
        editorsToReview: inReview,
        authorsToRevise: changesAsked,
        editorsToHandleDelivery: deliveryNeeds,
      },
      goingOutNext,
      nextFreeSlots: freeSlots,
    }),
    documents: docList(mentioned),
  };
}

async function runListPosts(args: Values, ctx: BotContext): Promise<Answer> {
  requireTypeOpen(ctx, POST_TYPE, "Posts");
  const status = parseStatus(textIn(args, "status"));
  const from = dayIn(args, "from");
  const until = dayIn(args, "until");
  if (from && until && until < from) {
    throw new Refusal("“until” is before “from”.");
  }
  const query = textIn(args, "query");
  const includeArchived =
    args.include_archived === true || status === "ARCHIVED";
  const needsOlder =
    from !== null ||
    query !== null ||
    includeArchived ||
    status === "PUBLISHED";

  const room = await loadNewsroom(ctx, {
    ...(needsOlder ? { from: "1970-01-01T00:00:00.000Z" } : {}),
  });
  const { publication, timezone } = room;

  const channelFilter = textIn(args, "channel")
    ? findChannelByName(publication, textIn(args, "channel")!)
    : null;
  const personFilter = textIn(args, "person")
    ? await findMemberByName(room, ctx, textIn(args, "person")!)
    : null;

  const needle = query ? same(query) : null;
  const rawLimit = Number(args.limit ?? DEFAULT_ROWS);
  const limit = Number.isFinite(rawLimit)
    ? Math.min(MOST_ROWS, Math.max(1, Math.trunc(rawLimit)))
    : DEFAULT_ROWS;

  const matching = room.posts.filter((post) => {
    const { state } = post;
    if (!includeArchived && state.status === "ARCHIVED") return false;
    if (status && state.status !== status) return false;
    if (
      channelFilter &&
      !state.destinations.some((d) => d.channelId === channelFilter.id)
    ) {
      return false;
    }
    if (personFilter) {
      const id = personFilter.id.toLowerCase();
      const isAuthor = state.author?.id.toLowerCase() === id;
      const isContributor = state.contributors.some(
        (c) => c.id.toLowerCase() === id,
      );
      if (!isAuthor && !isContributor) return false;
    }
    if (from || until) {
      const moment = state.schedule?.slotAt ?? state.publishedAt;
      if (!moment) return false;
      const day = localDay(moment, timezone);
      if (from && day < from) return false;
      if (until && day > until) return false;
    }
    if (needle) {
      const haystack = [
        state.title,
        state.brief,
        state.excerpt,
        state.body,
        ...state.destinations.map((d) => d.text ?? ""),
      ]
        .map(same)
        .join("\n");
      if (!haystack.includes(needle)) return false;
    }
    return true;
  });

  const sorted =
    from || until
      ? matching.toSorted((a, b) => {
          const timeA = Date.parse(
            a.state.schedule?.slotAt ?? a.state.publishedAt ?? a.changedAt,
          );
          const timeB = Date.parse(
            b.state.schedule?.slotAt ?? b.state.publishedAt ?? b.changedAt,
          );
          return timeA - timeB;
        })
      : matching.toSorted(
          (a, b) => Date.parse(b.changedAt) - Date.parse(a.changedAt),
        );

  const shown = sorted.slice(0, limit);
  const isTruncated = sorted.length > shown.length;
  const olderOmitted = room.from !== null;
  const notes: string[] = [];
  if (isTruncated) {
    notes.push(
      `Showing ${shown.length} of ${sorted.length} matching posts. Narrow by status, channel, person, time or query to see the rest.`,
    );
  }
  if (olderOmitted) {
    notes.push(
      `Published and archived posts older than ${localDay(room.from!, timezone)} may not all be included.`,
    );
  }

  return {
    text: JSON.stringify({
      publication: cleanText(oneLine(publication.name ?? "Masthead")),
      timeZone: timezone,
      now: formatLocal(ctx.now, timezone),
      matching: sorted.length,
      shown: shown.length,
      isWhole: !isTruncated && !olderOmitted,
      ...(notes.length > 0 ? { note: notes.join(" ") } : {}),
      posts: shown.map((post) => postSummaryRow(room, post)),
    }),
    documents: docList(shown),
  };
}

async function runGetPost(args: Values, ctx: BotContext): Promise<Answer> {
  requireTypeOpen(ctx, POST_TYPE, "Posts");
  const ref = textIn(args, "post");
  if (!ref) {
    throw new Refusal("Say which post is meant, by its ref or title.");
  }
  const room = await loadNewsroom(ctx, { from: "1970-01-01T00:00:00.000Z" });
  const post = findPost(room, ref);
  const { state } = post;
  const { publication, timezone } = room;

  const approval = approvalState(state, room.rules);
  const approvedBy = standingApprovals(reviewsOfText(state)).map((review) => ({
    by: personName(publication, review.reviewer.id),
    at: formatLocal(review.at, timezone),
  }));
  const changesRequestedBy = approval.changesRequestedBy.map((id) =>
    personName(publication, id),
  );

  const foundProblems = problems(
    state,
    modulesOf(publication),
    channelsOf(publication),
  );
  const stops = blocking(foundProblems).map((p) =>
    p.channelId
      ? `${channelName(publication, p.channelId)}: ${p.message}`
      : p.message,
  );
  const outsideNotReady = post.outside
    .filter((img) => img.state !== "COPIED")
    .map((img) =>
      img.why
        ? `Outside image not ready: ${img.why}`
        : `Outside image is still copying.`,
    );

  const places = state.destinations.map((dest) => {
    const channel = publication.channels.find((c) => c.id === dest.channelId);
    const delivery = state.deliveries.find(
      (d) => d.channelId === dest.channelId,
    );
    const isOffBlog = dest.channelId === "blog" && state.offBlogAt !== null;
    return {
      channel: channelName(publication, dest.channelId),
      role: PLACE_ROLE_WORD[dest.role],
      ...(dest.delayMinutes > 0 ? { delayMinutes: dest.delayMinutes } : {}),
      ...(dest.text ? { ownText: cleanText(dest.text).slice(0, 2_000) } : {}),
      ...(delivery
        ? {
            deliveryStatus: deliveryWord(channel, delivery.status),
            ...(delivery.url && !isOffBlog ? { link: delivery.url } : {}),
            ...(delivery.error ? { note: cleanText(delivery.error) } : {}),
          }
        : {}),
    };
  });

  const bodyClean = cleanText(state.body);
  const bodyCut = bodyClean.length > MOST_BODY;

  const comments = state.comments.slice(-MOST_COMMENTS).map((comment) => ({
    author: personName(publication, comment.author.id),
    at: formatLocal(comment.at, timezone),
    text: cleanText(comment.text),
  }));

  const slotLabel = slotLabelOf(publication, state.schedule?.slotId);
  const when = state.schedule
    ? {
        at: formatLocal(state.schedule.slotAt, timezone),
        ...(slotLabel ? { slot: slotLabel } : {}),
      }
    : state.missedAt
      ? {
          missed: formatLocal(state.missedAt, timezone),
          reason:
            state.missedReason === "TOO_LATE"
              ? "Too late after its slot"
              : "Not approved in time",
        }
      : "No time set";

  return {
    text: JSON.stringify({
      publication: cleanText(oneLine(publication.name ?? "Masthead")),
      timeZone: timezone,
      ref: refOf(post.id),
      title: cleanText(oneLine(state.title)) || "Untitled post",
      status: STATUS_WORD[state.status],
      author: personName(publication, state.author?.id),
      ...(state.slug ? { address: state.slug } : {}),
      ...(state.excerpt ? { summary: cleanText(state.excerpt) } : {}),
      ...(state.tags.length > 0 ? { tags: state.tags } : {}),
      ...(state.brief ? { brief: cleanText(state.brief) } : {}),
      body: bodyCut
        ? `${bodyClean.slice(0, MOST_BODY)}… (cut off here)`
        : bodyClean,
      when,
      ...(state.publishedAt
        ? { outSince: formatLocal(state.publishedAt, timezone) }
        : {}),
      places,
      approvals: {
        required: room.rules.requiredApprovals,
        approved: approval.approved,
        approvedCount: approval.count,
        missing: approval.missing,
        approvedBy,
        ...(changesRequestedBy.length > 0 ? { changesRequestedBy } : {}),
        ...(state.approvedAt
          ? { approvedAt: formatLocal(state.approvedAt, timezone) }
          : {}),
        ...(state.returnReason
          ? { returnReason: cleanText(state.returnReason) }
          : {}),
        ...(post.approved
          ? {
              lastApprovedAt: formatLocal(post.approved.approvedAt, timezone),
              changedSinceApproved:
                post.approved.contentRevision !== state.contentRevision,
            }
          : {}),
      },
      comments,
      ...(state.comments.length > MOST_COMMENTS
        ? {
            commentsNote: `Showing the latest ${MOST_COMMENTS} of ${state.comments.length} comments.`,
          }
        : {}),
      missingBeforeGoingOut: [...stops, ...outsideNotReady],
    }),
    documents: docList([post]),
  };
}

function wrapTool(
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[],
  fn: (args: Values, ctx: BotContext) => Promise<Answer>,
): BotTool {
  return {
    name,
    description,
    parameters: { type: "object", properties, required },
    reads: true,
    async run(args, ctx) {
      try {
        return await fn(args, ctx);
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        return {
          text: JSON.stringify({ problem: error.message }),
          documents: [],
        };
      }
    },
  };
}

export const TOOLS: BotTool[] = [
  wrapTool(
    "masthead_overview",
    "Overview of the Masthead publication: its channels and their limits, presets, team roles (names only), weekly slots, what waits for review or changes, what goes out next, and the next free weekly slots.",
    {
      free_slots: {
        type: "integer",
        minimum: 1,
        maximum: MOST_FREE_SLOTS,
        description: `How many upcoming free weekly slots to list (default ${DEFAULT_FREE_SLOTS}).`,
      },
    },
    [],
    runOverview,
  ),
  wrapTool(
    "masthead_posts",
    "List or search posts in this publication. Filter by status, channel, person, time range (from/until in publication time zone), or text in titles, briefs and bodies. Always says whether the list is whole.",
    {
      status: {
        type: "string",
        enum: STATUS_WORDS,
        description: "Only posts with this status.",
      },
      channel: {
        type: "string",
        description: "Only posts going to this channel (by name).",
      },
      person: {
        type: "string",
        description: "Only posts written or edited by this member (by name).",
      },
      from: {
        type: "string",
        description:
          "Start day (inclusive), as YYYY-MM-DD in the publication’s time zone.",
      },
      until: {
        type: "string",
        description:
          "End day (inclusive), as YYYY-MM-DD in the publication’s time zone.",
      },
      query: {
        type: "string",
        description:
          "Search in titles, briefs, summaries, body texts and channel texts.",
      },
      include_archived: {
        type: "boolean",
        description:
          "Include archived posts (false by default unless status is Archived).",
      },
      limit: {
        type: "integer",
        minimum: 1,
        maximum: MOST_ROWS,
        description: `How many posts to return (default ${DEFAULT_ROWS}, up to ${MOST_ROWS}).`,
      },
    },
    [],
    runListPosts,
  ),
  wrapTool(
    "masthead_post",
    "Read one post in full: its text, brief, where it goes and when, its status in Masthead’s words, what was approved, open comments, and what is missing before it can go out.",
    {
      post: {
        type: "string",
        description:
          "The post’s ref (from masthead_posts or masthead_overview) or its title.",
      },
    },
    ["post"],
    runGetPost,
  ),
];
