/** Changes that only count with the signature of the member who says yes. */
import type { Action } from "document-model";
import { isDeepStrictEqual } from "node:util";
import { Post } from "../../../document-models/post/index.js";
import { SEND } from "../../../editors/masthead/lib/live/queries.js";
import { cleanText as withoutControls } from "../../../lib/blog/escape.js";
import { LIMITS, tooLongIn, WHAT_TO_DO } from "../../../lib/limits.js";
import {
  isCurrent,
  requireActions,
  requireSignatures,
} from "../door-checks.js";
import { existing } from "../permissions/by-id.js";
import { groupsIn, type PublicationDocument } from "../permissions/find.js";
import { lastChangeOf } from "../permissions/groups.js";
import { mayDo } from "../permissions/policy.js";
import {
  cardLines,
  Refusal,
  type BotChange,
  type BotContext,
  type CardLine,
  type ToSign,
  type Values,
} from "./agreement.js";
import { hash, postPage } from "./changes-add.js";
import {
  cleanText,
  findPost,
  loadNewsroom,
  memberById,
  oneLine,
  POST_TYPE,
  requireTypeOpen,
  shortTitle,
  STATUS_WORD,
  textIn,
  type Newsroom,
  type LoadedPost,
} from "./newsroom.js";

type Content = {
  title?: string;
  excerpt?: string;
  body?: string;
  aiAssisted: true;
};

type Edit =
  | { type: "EDIT_CONTENT"; fields: Content }
  | { type: "EDIT_BRIEF"; fields: { brief: string } }
  | { type: "ADD_COMMENT"; fields: { text: string } };

type Todo = Edit & {
  postId: string;
  title: string;
  expectedRevision: number;
  seenReviews: number;
  seenBrief?: string;
};

const roomFor = (ctx: BotContext) => {
  requireTypeOpen(ctx, POST_TYPE, "Posts");
  return loadNewsroom(ctx, { from: "1970-01-01T00:00:00.000Z" });
};

function allowed(
  room: Newsroom,
  who: string,
  type: Edit["type"],
  post: LoadedPost,
) {
  const member = memberById(room.publication, who);
  return (
    !!member && mayDo(member.role, type, post.state.author?.id === member.id)
  );
}

const labels = {
  title: "Title",
  excerpt: "Summary",
  body: "Text",
  brief: "Brief",
  text: "Comment",
};

function requireEditable({ state }: LoadedPost) {
  const { status } = state;
  if (!["IDEA", "DRAFT", "CHANGES_REQUESTED"].includes(status)) {
    const next =
      status === "IN_REVIEW" || status === "APPROVED"
        ? "Take it back in Masthead first."
        : status === "ARCHIVED"
          ? "Restore it in Masthead first."
          : "Make a new draft in Masthead.";
    throw new Refusal(
      `“${shortTitle(cleanText(state.title))}” is ${STATUS_WORD[status].toLowerCase()}. ${next}`,
    );
  }
}

function propose(
  type: Edit["type"],
  args: Values,
  post: LoadedPost,
  lines: CardLine[],
): Edit {
  const { state } = post;
  function field(key: keyof typeof labels, before: string) {
    const given = args[key];
    const label = labels[key];
    if (typeof given !== "string") {
      throw new Refusal(`Give the whole new ${label.toLowerCase()}.`);
    }
    // A bot reads "(email left out)" where an address is. Its new text would
    // put those words into the post, and the card would show no difference.
    if (cleanText(before) !== before) {
      throw new Refusal(
        `The ${label.toLowerCase()} holds an e-mail or wallet address, which a bot can’t see. Change it in Masthead.`,
      );
    }
    const after =
      key === "title" ? oneLine(given) : withoutControls(given).trim();
    if (after === before && key !== "text") return before;
    if (cleanText(after) !== after) {
      throw new Refusal(
        "A bot can’t write e-mail or wallet addresses. Leave them out and add them in Masthead.",
      );
    }
    if (!after && (key === "text" || key === "title")) {
      throw new Refusal(`The ${label.toLowerCase()} can’t be blank.`);
    }
    lines.push({ label, before, after });
    return after;
  }

  if (type === "ADD_COMMENT") {
    if (state.comments.length >= LIMITS.comments) {
      throw new Refusal(WHAT_TO_DO.comments);
    }
    return { type, fields: { text: field("text", "") } };
  }
  if (type === "EDIT_BRIEF") {
    return { type, fields: { brief: field("brief", state.brief) } };
  }
  requireEditable(post);
  const fields: Content = { aiAssisted: true };
  for (const key of ["title", "excerpt", "body"] as const) {
    if (args[key] === undefined) continue;
    const value = field(key, state[key]);
    if (value !== state[key]) fields[key] = value;
  }
  return { type, fields };
}

const clock =
  "The signing time doesn’t match Masthead’s clock. Try again on a fresh card.";
const mismatch = "What was signed doesn’t match this card. Ask for a new card.";

async function toSign(todo: Todo, by: string, ctx: BotContext) {
  const room = await roomFor(ctx);
  const post = room.posts.find(({ id }) => id === todo.postId);
  if (!post) {
    throw new Refusal(
      "This post isn’t here any more. Look it up again in Masthead.",
    );
  }
  if (todo.type === "EDIT_CONTENT") requireEditable(post);
  // The room gives us the publication's real id, but only its groups know
  // when the reactor began judging actions by the current roles.
  const publication = await existing<PublicationDocument>(room.publicationId);
  const roles = await lastChangeOf(groupsIn(publication));
  const after = roles > post.changedAt ? roles : post.changedAt;
  const now = Date.now();
  const at = new Date(Math.max(now, Date.parse(after) + 1)).toISOString();
  const who = { by: { id: by }, at };
  const { actions } = Post;
  const made =
    todo.type === "EDIT_CONTENT"
      ? actions.editContent({ ...todo.fields, ...who })
      : todo.type === "EDIT_BRIEF"
        ? actions.editBrief({ ...todo.fields, ...who })
        : actions.addComment({
            ...todo.fields,
            ...who,
            id: crypto.randomUUID(),
          });
  const action = { ...made, timestampUtcMs: at };
  const slotAt = post.state.schedule?.slotAt ?? null;
  if (!isCurrent([action], { now, after, slotAt })) throw new Refusal(clock);
  return [{ documentId: post.id, actions: [action] }];
}

function matches(todo: Todo, by: string, action: Action) {
  if (action.scope !== "global" || action.type !== todo.type) return false;
  const expected = {
    ...todo.fields,
    by: { id: by },
    at: action.timestampUtcMs,
  };
  if (todo.type !== "ADD_COMMENT") {
    return isDeepStrictEqual(action.input, expected);
  }
  // Only the comment's new id wasn't on the card.
  const { id } = action.input as { id?: unknown };
  return (
    typeof id === "string" &&
    !!id &&
    isDeepStrictEqual(action.input, { ...expected, id })
  );
}

async function checkedActions(todo: Todo, by: string, documents: ToSign[]) {
  if (
    !by ||
    by !== by.toLowerCase() ||
    !Array.isArray(documents) ||
    documents.length !== 1 ||
    documents[0]?.documentId !== todo.postId
  ) {
    throw new Refusal(mismatch);
  }
  try {
    const actions = requireActions(documents[0].actions);
    if (actions.length === 1 && matches(todo, by, actions[0])) {
      await requireSignatures(actions, by, todo.postId);
      return actions;
    }
  } catch {
    // The door's errors are for GraphQL. A card needs a plain sentence.
  }
  throw new Refusal(mismatch);
}

function signedChange(
  type: Edit["type"],
  details: Pick<
    BotChange,
    "name" | "label" | "about" | "description" | "parameters"
  >,
): BotChange {
  return {
    ...details,
    careful: false,
    async plan(args, ctx) {
      const room = await roomFor(ctx);
      const post = findPost(room, textIn(args, "post") ?? "");
      if (!allowed(room, ctx.readers[0], type, post)) {
        throw new Refusal(
          "The bot’s owner can’t change this post. Authors can edit their own posts, and editors can edit any post.",
        );
      }
      const lines: CardLine[] = [];
      const edit = propose(type, args, post, lines);
      if (!lines.length) {
        throw new Refusal("Nothing would change. Give different wording.");
      }
      const over = tooLongIn(type, edit.fields);
      if (over) throw new Refusal(WHAT_TO_DO[over]);
      if (type === "ADD_COMMENT") {
        lines.push({ label: "Signed by", after: "Whoever says yes" });
      }
      const { state } = post;
      const title = cleanText(oneLine(state.title)) || "Untitled post";
      const todo: Todo = {
        ...edit,
        postId: post.id,
        title,
        expectedRevision: state.contentRevision,
        seenReviews: state.reviews.length,
        ...(type === "EDIT_BRIEF" && { seenBrief: state.brief }),
      };
      return {
        title: `${details.label} — “${shortTitle(title, 48)}”`,
        lines: cardLines(lines),
        touches: [post.id],
        basis: hash({ todo, status: state.status }),
        todo,
      };
    },
    async may(who, raw, ctx) {
      try {
        const room = await roomFor(ctx);
        const post = room.posts.find(({ id }) => id === (raw as Todo).postId);
        return !!post && allowed(room, who, type, post);
      } catch {
        return false;
      }
    },
    async sign(raw, by, ctx) {
      const todo = raw as Todo;
      if (todo.type !== type || !by || by !== by.toLowerCase()) {
        throw new Refusal(mismatch);
      }
      try {
        return await toSign(todo, by, ctx);
      } catch (error) {
        if (error instanceof Refusal) throw error;
        throw new Refusal(
          "Masthead couldn’t prepare this change for signing. Try again.",
        );
      }
    },
    async run(raw, ctx) {
      const { signed } = ctx;
      if (!signed) throw new Refusal("This needs a newer Power Chat.");
      const todo = raw as Todo;
      const { postId, expectedRevision, seenReviews } = todo;
      const { documents, by } = signed;
      if (todo.type !== type) throw new Refusal(mismatch);
      const actions = await checkedActions(todo, by, documents);
      try {
        await signed.send("masthead-api", SEND, {
          postId,
          actions,
          expectedRevision,
          seenReviews,
          ...(type === "EDIT_BRIEF" && { seenBrief: todo.seenBrief }),
        });
      } catch (error) {
        const { extensions, code, message } = Object(error) as {
          extensions?: { code?: string };
          code?: string;
          message?: string;
        };
        switch (extensions?.code ?? code ?? message ?? error) {
          case "CONFLICT":
            throw new Refusal(
              "The post changed since this card was made. Read it again and ask for a new card.",
            );
          case "CLOCK":
            throw new Refusal(clock);
          case "FORBIDDEN":
          case "POST_NOT_FOUND":
            throw new Refusal(
              "You may not do this to this post. Ask an editor or admin.",
            );
          default:
            throw error;
        }
      }
      const title =
        todo.type === "EDIT_CONTENT"
          ? (todo.fields.title ?? todo.title)
          : todo.title;
      const what =
        type === "ADD_COMMENT"
          ? "Commented on"
          : type === "EDIT_BRIEF"
            ? "Changed the brief for"
            : "Edited";
      return {
        text: `${what} “${title}”.`,
        documents: [{ id: postId, title }],
        links: postPage(postId),
      };
    },
  };
}

const post = { type: "string", description: "The post’s ref or title." };

export const editPost = signedChange("EDIT_CONTENT", {
  name: "masthead_edit_post",
  label: "Edit a post’s text",
  about:
    "Change the title, summary or text of an idea, draft or post sent back for changes.",
  description:
    "Propose new wording for an idea, draft or post sent back for changes. Give the complete new value of each field to change. Leave the others out.",
  parameters: {
    type: "object",
    properties: {
      post,
      title: { type: "string" },
      excerpt: { type: "string", description: "The summary." },
      body: {
        type: "string",
        description: "The post’s text in Markdown, without the title.",
      },
    },
    required: ["post"],
  },
});

export const editBrief = signedChange("EDIT_BRIEF", {
  name: "masthead_edit_brief",
  label: "Edit a post’s brief",
  about: "Replace the whole brief for a post.",
  description: "Propose replacing a post’s brief with the full new brief.",
  parameters: {
    type: "object",
    properties: { post, brief: { type: "string" } },
    required: ["post", "brief"],
  },
});

export const commentOnPost = signedChange("ADD_COMMENT", {
  name: "masthead_comment_on_post",
  label: "Comment on a post",
  about: "Add a comment in the name of the member who says yes.",
  description:
    "Propose a comment on a post. The member who says yes signs it in their own name.",
  parameters: {
    type: "object",
    properties: { post, text: { type: "string" } },
    required: ["post", "text"],
  },
});
