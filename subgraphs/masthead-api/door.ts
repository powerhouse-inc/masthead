/**
 * The one door through which people's signed actions reach a post. It refuses
 * what the reactor can't judge, and passes the rest on unchanged: it never signs
 * for anybody. All actions of a call get in, or none.
 */
import type {
  BaseSubgraph,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import {
  hostScalars,
  ph,
  type Action,
  type GlobalStateOf,
} from "document-model";
import { Post } from "../../document-models/post/index.js";
import type { Publication } from "../../document-models/publication/index.js";
import type { Problem } from "../../lib/compose.js";
import { LIMITS, tooMuchAfter } from "../../lib/limits.js";
import { rulesOf } from "../../lib/publication.js";
import { requireCaller } from "./access.js";
import { noteAccepted } from "./accepted.js";
import { keepApproved } from "./approved.js";
import { note, takenBy } from "./claims.js";
import {
  badAction,
  clockProblem,
  isCurrent,
  namesRules,
  requireActions,
  requireFew,
  requirePeoplesActions,
  requireRoom,
  requireRules,
  requireSignatures,
  requireStorable,
  signatureProblem,
  tooMuch,
} from "./door-checks.js";
import { isAnswer, logFailure, problem } from "./errors.js";
import { groupsIn } from "./permissions/find.js";
import { lastChangeOf } from "./permissions/groups.js";
import {
  changed,
  POST_ID,
  withPosts,
  type Asking,
  type AtPost,
} from "./post-access.js";
import { postTables, type PostTables } from "./post-tables.js";
import {
  missingImages,
  outsideImages,
  wantForReview,
} from "./publishing/images.js";
import type { Ledger } from "./publishing/ledger.js";
import { copyImages, ledgerOf, wake } from "./publishing/runtime.js";
import { requireChannels, requirePlaceReady, requireReady } from "./ready.js";
import { afterChange } from "./room/news.js";
import { MastheadPostChange, MastheadSeenPlaceInput } from "./schema.js";
import { noteSent, sentBefore } from "./sent.js";
import { apply, rehearse } from "./writes.js";

type State = GlobalStateOf<typeof Post>;

interface Sending extends Asking {
  args: {
    postId: string;
    actions: readonly unknown[];
    expectedRevision?: number | null;
    seenReviews?: number | null;
    seenPlaces?: readonly SeenPlace[] | null;
    seenBrief?: string | null;
  };
}

interface SeenPlace {
  channelId: string;
  delayMinutes?: number | null;
  at?: string | null;
}

async function send(call: Sending) {
  const { args, request, subgraph } = call;
  const { postId } = args;
  requireCaller(request, "work on this post");
  requireFew(args.actions);
  const seenPlaces = args.seenPlaces ?? [];
  if (seenPlaces.length > LIMITS.places) throw tooMuch("places");
  const alone = args.actions.some(dependsOnOthers) ? "publication" : "posts";
  const ledger = ledgerOf(subgraph);
  const images = { areWanted: false };
  const answer = await withPosts(call, [postId], alone, async ([at]) => {
    const actions = requireActions(args.actions);
    await requireSignatures(actions, at.actor.id, postId);
    requirePeoplesActions(actions);
    const { header, state } = at.post;
    const groups = groupsIn(at.publication);
    const roles = await lastChangeOf(groups);
    const moment = {
      now: Date.now(),
      after: [header.lastModifiedAtUtcIso, roles].sort()[1],
      slotAt: state.global.schedule?.slotAt ?? null,
    };
    const { contentRevision: madeOn } = state.global;
    const db = await postTables(subgraph);
    if (!isCurrent(actions, moment)) {
      const before = await sentBefore(db, postId, actions);
      if (!before) throw clockProblem(moment, madeOn);
      // All of it is in already, and only the answer got lost.
      return { ...(await changed(call, postId, before.madeOn)), ...before };
    }
    requireRules(actions, rulesOf(at.publication.state.global));
    requireSeen(actions, at, args);
    requireSeenPlaces(actions, at, seenPlaces);
    requireStorable(actions);
    requireRoom(actions);
    const states = await play(actions, at, db, ledger);
    const latest = states[states.length - 1];
    const { contentRevision } = latest;
    // Before the text is in, so that a crash can't forget them.
    const { global: publication } = at.publication.state;
    const wanted = [ledger, postId, latest, publication] as const;
    images.areWanted = await wantForReview(...wanted);
    await noteSent(db, postId, actions, { madeOn, contentRevision });
    // Before it changes, in case that failed the last time.
    await keepApproved(db, postId, [state.global]);
    const { timestampUtcMs: last } = actions[actions.length - 1];
    await noteAccepted(groups, Date.parse(last));
    await passOn(request.clients, postId, actions);
    try {
      // The pages may have asked already, and got the version of before.
      if (await keepApproved(db, postId, states)) afterChange(postId);
    } catch (error) {
      // The actions are in, and that is what the caller asks for.
      logFailure(`Post ${postId}: its approved version isn't kept yet`, error);
    }
    return changed(call, postId, madeOn);
  });
  // An approved change to a place goes out at once, and nobody has to be told any
  // more what holds back a post that was put away.
  if (["PUBLISHING", "ARCHIVED"].includes(answer.status)) wake(postId);
  if (images.areWanted) copyImages(postId);
  return answer;
}

/** Whether it needs the publication to stand still, by its rules or its posts. */
function dependsOnOthers(sent: unknown): boolean {
  const { type = "", input } = Object(sent) as Partial<Action>;
  return (
    namesRules({ type }) ||
    typeof (Object(input) as { slug?: unknown }).slug === "string"
  );
}

// ── what the caller has seen ──────────────────────────────────────────────

/**
 * Refuses what was made on another text, or before a review that has come in
 * since. Whoever takes a post back takes back its approval, too, so they always
 * have to say what they have seen.
 *
 * Reviews are counted, since they are never removed, and have no part in the
 * revision of the text. The number of operations would do for neither: it goes
 * up with every comment, and can be another one in the caller's own reactor.
 *
 * The brief is no part of the text, and is replaced as a whole. So whoever
 * changes it names the one that they have made theirs from.
 */
function requireSeen(
  actions: readonly Action[],
  { post }: AtPost,
  { expectedRevision, seenReviews, seenBrief }: Sending["args"],
): void {
  const { contentRevision, reviews, brief } = post.state.global;
  const has = (wanted: string) => actions.some(({ type }) => type === wanted);
  const saysNothing = expectedRevision == null || seenReviews == null;
  if (has("WITHDRAW") && saysNothing) throw badAction();
  // Nobody needs both at once, and it would take the post back, too.
  if (has("ARCHIVE") && has("RESTORE")) throw badAction();
  if (has("EDIT_BRIEF") && seenBrief == null) throw badAction();
  const now = { contentRevision, reviews: reviews.length };
  if (expectedRevision != null && expectedRevision !== contentRevision) {
    throw problem(
      "CONFLICT",
      "Somebody has changed this text at the same time, so nothing was changed. Compare both versions.",
      now,
    );
  }
  if (seenReviews != null && seenReviews !== reviews.length) {
    throw problem(
      "CONFLICT",
      "Somebody has reviewed this post at the same time, so nothing was changed. Read the review first.",
      now,
    );
  }
  if (seenBrief != null && seenBrief !== brief) {
    throw problem(
      "CONFLICT",
      "Somebody has changed the brief at the same time, so nothing was changed. Compare both.",
      { ...now, brief: true },
    );
  }
}

/**
 * Refuses what was made before a place has changed. Neither the revision nor the
 * number of reviews tells that: a place that a channel has refused has reviews of
 * its own, and before the post is out, taking a place away or another delay
 * changes no approved words.
 *
 * Whoever changes a refused place replaces the last change of it, and what
 * others said to that, so they always have to say what they have seen. The date
 * of its delivery is enough: such a place only gets back to being refused with a
 * new one.
 */
function requireSeenPlaces(
  actions: readonly Action[],
  { post }: AtPost,
  seen: readonly SeenPlace[],
): void {
  for (const { type, input } of actions) {
    if (type !== "REOPEN_DESTINATION") continue;
    const { channelId } = input as { channelId?: unknown };
    const isTheirs = (one: SeenPlace) => one.channelId === channelId;
    if (!seen.some((one) => isTheirs(one) && one.at != null)) throw badAction();
  }
  const { contentRevision, reviews, destinations, deliveries } =
    post.state.global;
  for (const { channelId, delayMinutes, at } of seen) {
    const isHere = (one: { channelId: string }) => one.channelId === channelId;
    const place = destinations.find(isHere);
    const delivery = deliveries.find(isHere);
    if (
      place &&
      (delayMinutes == null || delayMinutes === place.delayMinutes) &&
      (at == null || Date.parse(at) === Date.parse(delivery?.at ?? ""))
    ) {
      continue;
    }
    throw problem(
      "CONFLICT",
      "Somebody has changed or reviewed this place at the same time, so nothing was changed. Look at it again.",
      { contentRevision, reviews: reviews.length, channelId },
    );
  }
}

// ── what the actions would do ─────────────────────────────────────────────

/**
 * Plays the actions on a copy, and returns the post after each of them. The
 * reactor would keep a refused action in the history, and it could come back to
 * life there.
 */
async function play(
  actions: Action[],
  at: AtPost,
  db: PostTables,
  ledger: Ledger,
): Promise<State[]> {
  const publication = at.publication.state.global;
  const states: State[] = [];
  let { post } = at;
  for (const action of actions) {
    const before = post.state.global;
    if (action.type === "SUBMIT") requireReady(before, publication);
    post = rehearse(Post, post, [action]);
    const after = post.state.global;
    const over = tooMuchAfter(before, after);
    if (over) throw tooMuch(over);
    requireChannels(placesIn(action, after), publication);
    requireWorthApproving(action, after, publication);
    await requireImages(action, before, at, ledger);
    if (after.slug && after.slug !== before.slug) {
      await takeAddress(after.slug, at, db);
    }
    states.push(after);
  }
  return states;
}

/**
 * An approval says that this may go out. The post may have changed since it was
 * submitted, and then whoever approves it has to see that it can't.
 */
function requireWorthApproving(
  { type, input }: Action,
  post: State,
  publication: GlobalStateOf<typeof Publication>,
): void {
  const { verdict, channelId } = input as {
    verdict?: string;
    channelId: string;
  };
  if (!namesRules({ type }) || verdict !== "APPROVE") return;
  if (type === "REVIEW") requireReady(post, publication);
  else requirePlaceReady(post, publication, channelId);
}

/**
 * An approval is about the images, too, and people can only have seen
 * Masthead's copies of those from other servers. So each has to be there.
 */
async function requireImages(
  { type, input, timestampUtcMs }: Action,
  post: State,
  { post: { header }, publication }: AtPost,
  ledger: Ledger,
): Promise<void> {
  const { verdict, channelId } = input as {
    verdict?: string;
    channelId: string;
  };
  if (!namesRules({ type }) || verdict !== "APPROVE") return;
  const places =
    type === "REVIEW"
      ? post.destinations.map((place) => place.channelId)
      : [channelId];
  const { global } = publication.state;
  const images = outsideImages(post, global, places);
  const all = post.destinations.map((place) => place.channelId);
  const ofPost = outsideImages(post, global, all);
  const missing = await missingImages(
    ...([ledger, header.id, images, timestampUtcMs, ofPost] as const),
  );
  if (missing.length === 0) return;
  // Also if nobody has asked for them yet, or this text isn't saved.
  await ledger.wantImages(header.id, images);
  copyImages(header.id);
  const found = missing.map((message): Problem => ({
    ...{ channelId: type === "REVIEW" ? null : channelId, level: "stop" },
    ...{ code: "image-not-copied", message },
  }));
  throw problem(
    "PROBLEMS",
    "The images from other servers aren't all copied, and nobody can approve what they can't see. Look at what is missing, and try again.",
    { problems: found },
  );
}

/** The places that an action says something about. */
function placesIn(
  { type, input }: Action,
  { destinations }: State,
): State["destinations"] {
  if (type === "SET_DESTINATIONS") return destinations;
  if (type !== "EDIT_DESTINATION") return [];
  const { channelId } = input as { channelId: string };
  return destinations.filter((place) => place.channelId === channelId);
}

/** An address on the blog belongs to one post of the publication. */
async function takeAddress(
  slug: string,
  { post, publication }: AtPost,
  db: PostTables,
): Promise<void> {
  const claim = {
    publicationId: publication.header.id,
    kind: "slug" as const,
    value: slug,
    postId: post.header.id,
  };
  const other = await takenBy(db, claim);
  if (other !== undefined) {
    throw problem(
      "REFUSED",
      "Another post has this address already. Choose another one.",
      { postId: other },
    );
  }
  await note(db, claim);
}

// ── passing them on ───────────────────────────────────────────────────────

async function passOn(
  clients: Asking["request"]["clients"],
  postId: string,
  actions: Action[],
): Promise<void> {
  let result;
  try {
    result = await apply(clients, postId, actions);
  } catch (error) {
    throw reasonOf(error);
  }
  if (result?.allApplied) return;
  throw problem(
    "REFUSED",
    "Somebody else changed this post at the same moment. Reload the page and try again.",
  );
}

/**
 * The reactor's own refusals, for people. It goes by today's roles, as long as
 * nothing in the post is later than the actions. Its messages aren't for the log.
 */
function reasonOf(error: unknown): Error {
  if (isAnswer(error)) return error;
  const { job } = Object(error) as { job?: { error?: { name?: string } } };
  const errorName = job?.error?.name ?? (error as Error | undefined)?.name;
  switch (errorName) {
    case "AuthorizationDeniedError":
      return problem(
        "FORBIDDEN",
        "You may not do this to this post. Authors change their own posts, and editors all of them. Ask an editor or admin.",
        { errorName },
      );
    case "InvalidSignatureError":
      return signatureProblem({ errorName });
    default:
      return new Error(`The reactor didn't take it: ${errorName}`);
  }
}

// ── GraphQL ───────────────────────────────────────────────────────────────

export const doorEntries = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SubgraphSchemaEntry<TSubgraph>[] => [
  schema.mutation("mastheadSend", {
    description:
      "Passes on what the caller has signed for a post, all of it or nothing. The same call sent twice counts once, and gets the first answer. A post that can't go out can't be submitted or approved: `PROBLEMS` comes with the `problems`. An approval also needs a copy of each image from another server that was there before it: `PROBLEMS` then has the code `image-not-copied`, and `mastheadOutsideImages` shows the copies. `CLOCK` comes with the server's `time`, the date `after` which an action has to be, and the current `contentRevision`: date and sign them again then, by the server's clock and a little behind it, but later than `after`. A review keeps the hash of the text that the person has read, or they would approve one that they haven't.",
    args: {
      postId: POST_ID,
      actions: ph.list(hostScalars.JSONObject({ required: true }), {
        required: true,
        description:
          "Actions of the post document, each signed by the caller for this post and the branch main, with their address in lower case. `context.signer` has one signature and what `actionSignerIdentity` gives, and nothing else of the signed-in user. `at` in its input is the action's own date.",
      }),
      expectedRevision: ph.Int({
        description:
          "The post's `contentRevision` that the change was made on. If the text has changed since, the answer is `CONFLICT`, with the current `contentRevision` and the number of `reviews`.",
      }),
      seenReviews: ph.Int({
        description:
          "How many `reviews` the post had when the change was made. If one has come in since, the answer is `CONFLICT`, too. Name it with every change to a post that is in review or approved, or the change takes back an approval that nobody has seen. `WITHDRAW` isn't taken without this and `expectedRevision`.",
      }),
      seenBrief: ph.String({
        description:
          "The brief that the change was made from, exactly as it was. If there is another one by now, the answer is `CONFLICT` with `brief: true`. `EDIT_BRIEF` isn't taken without it.",
      }),
      seenPlaces: ph.list(ph.ref(MastheadSeenPlaceInput, { required: true }), {
        description:
          "The places as they were when the change was made. If one of them has changed since, the answer is `CONFLICT` with its `channelId`. `REOPEN_DESTINATION` isn't taken without the `at` of its place. With `SET_DESTINATIONS`, name all places with their delays, or the call can bring back what a colleague has just taken out, and name `expectedRevision` as well, or it can take out what a colleague has just added.",
      }),
    },
    type: ph.ref(MastheadPostChange, { required: true }),
    resolve: send,
  }),
];
