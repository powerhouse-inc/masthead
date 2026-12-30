/**
 * Scheduling changes a bot may propose in Masthead (`mastheadSchedule`,
 * `mastheadUnschedule`, `mastheadSwapSlots`), plus the full `CHANGES` list.
 *
 * Text, briefs and comments go through mastheadSend with the signature of
 * the member who says yes. Places, reviews and archiving stay in Masthead.
 */
import { hrefOf } from "../../../editors/masthead/lib/place.js";
import {
  Refusal,
  type BotChange,
  type CardLine,
  type Done,
  type Plan,
} from "./agreement.js";
import {
  addPost,
  addPosts,
  formatWhenWithSlot,
  hash,
  mayWithRole,
  postPage,
  requireOwnerRole,
  resolveSlot,
  takenSlotTimes,
} from "./changes-add.js";
import { editPost, editBrief, commentOnPost } from "./changes-edit.js";
import {
  findPost,
  loadNewsroom,
  POST_TYPE,
  requireTypeOpen,
  shortTitle,
  STATUS_WORD,
  textIn,
  type LoadedPost,
  type PostState,
} from "./newsroom.js";

const FROZEN: readonly PostState["status"][] = [
  "PUBLISHING",
  "PUBLISHED",
  "ARCHIVED",
];

const SCHEDULE_MUTATION = `mutation MastheadBotSchedule(
  $postId: OID!
  $slotAt: DateTime!
  $slotId: OID
) {
  mastheadSchedule(postId: $postId, slotAt: $slotAt, slotId: $slotId) {
    postId
    status
  }
}`;

const UNSCHEDULE_MUTATION = `mutation MastheadBotUnschedule($postId: OID!) {
  mastheadUnschedule(postId: $postId) {
    postId
    status
  }
}`;

const SWAP_MUTATION = `mutation MastheadBotSwap(
  $postA: OID!
  $postB: OID!
  $seen: MastheadSeenTimesInput
) {
  mastheadSwapSlots(postA: $postA, postB: $postB, seen: $seen) {
    postId
    status
  }
}`;

function requireNotFrozen(post: LoadedPost): void {
  if (FROZEN.includes(post.state.status)) {
    throw new Refusal(
      `“${shortTitle(post.state.title)}” is ${STATUS_WORD[post.state.status].toLowerCase()}, so its time can’t be changed.`,
    );
  }
}

function approvalTimeWarning(
  post: LoadedPost,
  newSlotAt: string | null,
): string | null {
  const { status, schedule } = post.state;
  if (status === "APPROVED") {
    if (newSlotAt === null) {
      return "This post stays approved, but it won’t go out until somebody gives it a new time.";
    }
    if (!schedule) {
      return "This post is approved and stays approved. Giving it a time means it will go out by itself at that time.";
    }
    const earlier = Date.parse(newSlotAt) < Date.parse(schedule.slotAt);
    return earlier
      ? "This post is approved and stays approved. Moving it earlier means it will go out by itself sooner than agreed."
      : "This post is approved and stays approved. It will go out by itself at the new time.";
  }
  if (schedule && newSlotAt !== null) {
    return "This post isn’t approved yet, so it won’t go out until somebody approves it in Masthead.";
  }
  return null;
}

// ── Schedule or move a post ───────────────────────────────────────────────

interface ScheduleTodo {
  postId: string;
  title: string;
  slotAt: string;
  slotId: string | null;
}

const schedulePost: BotChange = {
  name: "masthead_schedule_post",
  label: "Schedule or move a post",
  about:
    "Give a post a time or a free weekly slot, or move it to another time.",
  description:
    "Propose setting or moving a post’s scheduled time (either a specific day and time in the publication’s time zone, or the next free weekly slot). Editors and admins only.",
  parameters: {
    type: "object",
    properties: {
      post: { type: "string", description: "The post’s ref or title." },
      day: {
        type: "string",
        description: "Day as YYYY-MM-DD in the publication’s time zone.",
      },
      time: {
        type: "string",
        description: "Time as HH:MM in the publication’s time zone.",
      },
      next_free_slot: {
        type: "boolean",
        description: "Use the next free weekly slot instead of day and time.",
      },
    },
    required: ["post"],
  },
  // Moving an approved post earlier makes it go out sooner than agreed.
  careful: true,

  async plan(args, ctx): Promise<Plan> {
    requireTypeOpen(ctx, POST_TYPE, "Posts");
    const room = await loadNewsroom(ctx, { from: "1970-01-01T00:00:00.000Z" });
    requireOwnerRole(room, ctx, "schedule");
    const post = findPost(room, textIn(args, "post") ?? "");
    requireNotFrozen(post);
    const slot = resolveSlot(args, room, ctx, new Set(), [post.id]);
    if (!slot) {
      throw new Refusal(
        "Say when it should go out: give “day” and “time”, or set “next_free_slot” to true.",
      );
    }
    if (
      post.state.schedule?.slotAt === slot.slotAt &&
      (post.state.schedule?.slotId ?? null) === slot.slotId
    ) {
      throw new Refusal("This post already has that time.");
    }

    const beforeWhen = formatWhenWithSlot(room, post.state.schedule);
    const afterWhen = formatWhenWithSlot(room, slot);
    const warning = approvalTimeWarning(post, slot.slotAt);
    const title = shortTitle(post.state.title);
    const lines: CardLine[] = [
      { label: "Post", after: title },
      { label: "Status", after: STATUS_WORD[post.state.status] },
      { label: "Time", before: beforeWhen, after: afterWhen },
      ...(warning ? [{ label: "What happens", after: warning }] : []),
    ];

    const todo: ScheduleTodo = {
      postId: post.id,
      title,
      slotAt: slot.slotAt,
      slotId: slot.slotId,
    };

    return {
      title: post.state.schedule
        ? `Move “${shortTitle(post.state.title, 50)}”`
        : `Schedule “${shortTitle(post.state.title, 48)}”`,
      lines,
      touches: [post.id],
      basis: hash({
        postId: post.id,
        revision: post.revision,
        status: post.state.status,
        schedule: post.state.schedule,
        targetTaken: takenSlotTimes(room, [post.id]).has(
          Date.parse(slot.slotAt),
        ),
        slot,
      }),
      todo,
    };
  },

  async run(rawTodo, ctx): Promise<Done> {
    const todo = rawTodo as ScheduleTodo;
    await ctx.change("masthead-api", SCHEDULE_MUTATION, {
      postId: todo.postId,
      slotAt: todo.slotAt,
      ...(todo.slotId ? { slotId: todo.slotId } : {}),
    });
    const room = await loadNewsroom(ctx, { checkReaders: false }).catch(
      () => null,
    );
    const when = room
      ? formatWhenWithSlot(room, { slotAt: todo.slotAt, slotId: todo.slotId })
      : todo.slotAt;
    return {
      text: `Scheduled “${todo.title}” for ${when}.`,
      documents: [{ id: todo.postId, title: todo.title }],
      links: postPage(todo.postId),
    };
  },

  may(who, _todo, ctx) {
    return mayWithRole(who, ctx, "schedule");
  },
};

// ── Take a post's time away ───────────────────────────────────────────────

interface UnscheduleTodo {
  postId: string;
  title: string;
}

const unschedulePost: BotChange = {
  name: "masthead_unschedule_post",
  label: "Take a post’s time away",
  about:
    "Remove the scheduled time from a post without changing its text or status.",
  description:
    "Propose removing the scheduled time from a post. Editors and admins only.",
  parameters: {
    type: "object",
    properties: {
      post: { type: "string", description: "The post’s ref or title." },
    },
    required: ["post"],
  },
  // An approved post would silently not go out.
  careful: true,

  async plan(args, ctx): Promise<Plan> {
    requireTypeOpen(ctx, POST_TYPE, "Posts");
    const room = await loadNewsroom(ctx, { from: "1970-01-01T00:00:00.000Z" });
    requireOwnerRole(room, ctx, "schedule");
    const post = findPost(room, textIn(args, "post") ?? "");
    requireNotFrozen(post);
    if (!post.state.schedule) {
      throw new Refusal("This post doesn’t have a scheduled time.");
    }

    const title = shortTitle(post.state.title);
    const warning = approvalTimeWarning(post, null);
    const lines: CardLine[] = [
      { label: "Post", after: title },
      { label: "Status", after: STATUS_WORD[post.state.status] },
      {
        label: "Time",
        before: formatWhenWithSlot(room, post.state.schedule),
        after: "No time set",
      },
      ...(warning ? [{ label: "What happens", after: warning }] : []),
    ];

    const todo: UnscheduleTodo = { postId: post.id, title };
    return {
      title: `Take time away from “${shortTitle(post.state.title, 42)}”`,
      lines,
      touches: [post.id],
      basis: hash({
        postId: post.id,
        revision: post.revision,
        status: post.state.status,
        schedule: post.state.schedule,
      }),
      todo,
    };
  },

  async run(rawTodo, ctx): Promise<Done> {
    const todo = rawTodo as UnscheduleTodo;
    await ctx.change("masthead-api", UNSCHEDULE_MUTATION, {
      postId: todo.postId,
    });
    return {
      text: `Took the scheduled time away from “${todo.title}”.`,
      documents: [{ id: todo.postId, title: todo.title }],
      links: postPage(todo.postId),
    };
  },

  may(who, _todo, ctx) {
    return mayWithRole(who, ctx, "schedule");
  },
};

// ── Swap two posts' times ─────────────────────────────────────────────────

interface SwapTodo {
  postA: string;
  titleA: string;
  seenA: string | null;
  postB: string;
  titleB: string;
  seenB: string | null;
}

const swapSlots: BotChange = {
  name: "masthead_swap_slots",
  label: "Swap two posts’ times",
  about: "Trade the scheduled times of two posts at once.",
  description:
    "Propose trading the scheduled times of two posts (if one has no time, it gets the other’s). Editors and admins only.",
  parameters: {
    type: "object",
    properties: {
      first_post: { type: "string", description: "First post’s ref or title." },
      second_post: {
        type: "string",
        description: "Second post’s ref or title.",
      },
    },
    required: ["first_post", "second_post"],
  },
  // One of the posts may be approved and move earlier.
  careful: true,

  async plan(args, ctx): Promise<Plan> {
    requireTypeOpen(ctx, POST_TYPE, "Posts");
    const room = await loadNewsroom(ctx, { from: "1970-01-01T00:00:00.000Z" });
    requireOwnerRole(room, ctx, "schedule");
    const first = findPost(room, textIn(args, "first_post") ?? "");
    const second = findPost(room, textIn(args, "second_post") ?? "");
    if (first.id === second.id) {
      throw new Refusal("Choose two different posts to swap.");
    }
    requireNotFrozen(first);
    requireNotFrozen(second);
    if (!first.state.schedule && !second.state.schedule) {
      throw new Refusal(
        "Neither post has a scheduled time to swap. Schedule one first.",
      );
    }

    const titleA = shortTitle(first.state.title);
    const titleB = shortTitle(second.state.title);
    const lines: CardLine[] = [
      {
        label: titleA,
        before: formatWhenWithSlot(room, first.state.schedule),
        after: formatWhenWithSlot(room, second.state.schedule),
      },
      {
        label: titleB,
        before: formatWhenWithSlot(room, second.state.schedule),
        after: formatWhenWithSlot(room, first.state.schedule),
      },
    ];
    for (const [post, nextSlot] of [
      [first, second.state.schedule?.slotAt ?? null],
      [second, first.state.schedule?.slotAt ?? null],
    ] as const) {
      if (post.state.status === "APPROVED") {
        const warning = approvalTimeWarning(post, nextSlot);
        if (warning) {
          lines.push({
            label: `Approved: ${shortTitle(post.state.title, 36)}`,
            after: warning,
          });
        }
      }
    }

    const todo: SwapTodo = {
      postA: first.id,
      titleA,
      seenA: first.state.schedule?.slotAt ?? null,
      postB: second.id,
      titleB,
      seenB: second.state.schedule?.slotAt ?? null,
    };

    return {
      title: `Swap times of “${shortTitle(first.state.title, 24)}” and “${shortTitle(second.state.title, 24)}”`,
      lines,
      touches: [first.id, second.id],
      basis: hash({
        a: {
          id: first.id,
          revision: first.revision,
          status: first.state.status,
          schedule: first.state.schedule,
        },
        b: {
          id: second.id,
          revision: second.revision,
          status: second.state.status,
          schedule: second.state.schedule,
        },
      }),
      todo,
    };
  },

  async run(rawTodo, ctx): Promise<Done> {
    const todo = rawTodo as SwapTodo;
    await ctx.change("masthead-api", SWAP_MUTATION, {
      postA: todo.postA,
      postB: todo.postB,
      seen: { a: todo.seenA, b: todo.seenB },
    });
    return {
      text: `Swapped the scheduled times of “${todo.titleA}” and “${todo.titleB}”.`,
      documents: [
        { id: todo.postA, title: todo.titleA },
        { id: todo.postB, title: todo.titleB },
      ],
      links: [{ label: "Open the calendar", at: hrefOf("calendar") }],
    };
  },

  may(who, _todo, ctx) {
    return mayWithRole(who, ctx, "schedule");
  },
};

export const CHANGES: BotChange[] = [
  addPost,
  addPosts,
  editPost,
  editBrief,
  commentOnPost,
  schedulePost,
  unschedulePost,
  swapSlots,
];
