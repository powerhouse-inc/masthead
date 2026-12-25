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
  type Operation,
} from "document-model";
import { Post } from "../../document-models/post/index.js";
import type { Publication } from "../../document-models/publication/index.js";
import { rulesOf } from "../../lib/publication.js";
import { keepApproved } from "./approved.js";
import { note, takenBy } from "./claims.js";
import {
  clockProblem,
  isCurrent,
  namesRules,
  requireActions,
  requirePeoplesActions,
  requireRules,
  requireSignatures,
  requireStorable,
  signatureProblem,
  timeOf,
} from "./door-checks.js";
import { isAnswer, logFailure, problem } from "./errors.js";
import { WRITE_POST } from "./permissions/policy.js";
import { switchboard } from "./permissions/switchboard.js";
import {
  changed,
  POST_ID,
  withPosts,
  type Asking,
  type AtPost,
} from "./post-access.js";
import { postTables, type PostTables } from "./post-tables.js";
import { requireChannels, requirePlaceReady, requireReady } from "./ready.js";
import { MastheadPostChange } from "./schema.js";
import { rehearse } from "./writes.js";

type State = GlobalStateOf<typeof Post>;

interface Sending extends Asking {
  args: {
    postId: string;
    actions: readonly unknown[];
    expectedRevision?: number | null;
  };
}

async function send(call: Sending) {
  const { args, request, subgraph } = call;
  const { postId, expectedRevision = null } = args;
  const alone = args.actions.some(dependsOnOthers) ? "publication" : "posts";
  return withPosts(call, [postId], alone, async ([at]) => {
    const actions = requireActions(args.actions);
    await requireSignatures(actions, at.actor.id, postId);
    requirePeoplesActions(actions);
    const { header, state } = at.post;
    const moment = {
      now: Date.now(),
      after: header.lastModifiedAtUtcIso,
      slotAt: state.global.schedule?.slotAt ?? null,
    };
    if (!isCurrent(actions, moment)) {
      const later = await sinceSent(actions, postId);
      if (!later) throw clockProblem(moment);
      // All of it is in already, and only the answer got lost.
      if (later.some(changesText)) requireRevision(at, expectedRevision);
      return changed(call, postId);
    }
    requireRules(actions, rulesOf(at.publication.state.global));
    requireRevision(at, expectedRevision);
    requireStorable(actions.map(({ input }) => input));
    const db = await postTables(subgraph);
    const states = await play(actions, at, db);
    // Before it changes, in case that failed the last time.
    await keepApproved(db, postId, [state.global]);
    await passOn(request.clients.write, postId, actions);
    try {
      await keepApproved(db, postId, states);
    } catch (error) {
      // The actions are in, and that is what the caller asks for.
      logFailure(`Post ${postId}: its approved version isn't kept yet`, error);
    }
    return changed(call, postId);
  });
}

/** Whether it needs the publication to stand still, by its rules or its posts. */
function dependsOnOthers(sent: unknown): boolean {
  const { type = "", input } = Object(sent) as Partial<Action>;
  return (
    namesRules({ type }) ||
    typeof (Object(input) as { slug?: unknown }).slug === "string"
  );
}

// ── sent twice ────────────────────────────────────────────────────────────

/**
 * What came after these very actions, if all of them are in the post already.
 * Somebody on a slow connection sends the same thing again when no answer comes.
 */
async function sinceSent(
  actions: Action[],
  postId: string,
): Promise<Operation[] | undefined> {
  const { read } = switchboard().client;
  const dates = actions.map(({ timestampUtcMs }) => timestampUtcMs);
  // With any other date it can't have got in.
  if (dates.some((date) => timeOf(date) === undefined)) return undefined;
  const [timestampFrom] = dates.toSorted();
  const found: Operation[] = [];
  let cursor: string | undefined = "";
  while (cursor !== undefined) {
    const page = await read.getOperations(
      postId,
      { scopes: ["global"] },
      { timestampFrom },
      { cursor, limit: 200 },
    );
    found.push(...page.results);
    cursor = page.nextCursor;
  }
  const signatureOf = ({ context }: Action) =>
    context?.signer?.signatures.at(-1)?.at(-1);
  const isIn = (action: Action) =>
    found.some(
      ({ action: stored, error, deniedReason }) =>
        stored.id === action.id &&
        signatureOf(stored) === signatureOf(action) &&
        !error &&
        !deniedReason,
    );
  if (!actions.every(isIn)) return undefined;
  const ids = new Set(actions.map(({ id }) => id));
  return found.filter(({ action }) => !ids.has(action.id));
}

const TEXT_CHANGES = new Set([...WRITE_POST, "RECORD_DELIVERY"]);
const changesText = ({ action }: Operation) => TEXT_CHANGES.has(action.type);

// ── revision ──────────────────────────────────────────────────────────────

function requireRevision({ post }: AtPost, expected: number | null): void {
  const { contentRevision } = post.state.global;
  if (expected === null || expected === contentRevision) return;
  throw problem(
    "CONFLICT",
    "Somebody has changed this text at the same time, so nothing was changed. Compare both versions.",
    { contentRevision },
  );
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
): Promise<State[]> {
  const publication = at.publication.state.global;
  const states: State[] = [];
  let { post } = at;
  for (const action of actions) {
    const before = post.state.global;
    if (action.type === "SUBMIT") requireReady(before, publication);
    post = rehearse(Post, post, [action]);
    const after = post.state.global;
    requireChannels(placesIn(action, after), publication);
    requireWorthApproving(action, after, publication);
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
  write: Asking["request"]["clients"]["write"],
  postId: string,
  actions: Action[],
): Promise<void> {
  let result;
  try {
    const handle = await write.execute(postId, "main", actions);
    result = (await handle.readable).job.result;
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
      "Passes on what the caller has signed for a post, all of it or nothing. The same call sent twice counts once. A post that can't go out can't be submitted or approved: `PROBLEMS` comes with the `problems`. `CLOCK` comes with the server's `time` and the date `after` which an action has to be: date and sign them again then.",
    args: {
      postId: POST_ID,
      actions: ph.list(hostScalars.JSONObject({ required: true }), {
        required: true,
        description:
          "Actions of the post document, each signed by the caller for this post and the branch main, with their address in lower case. `context.signer` has one signature and what `actionSignerIdentity` gives, and nothing else of the signed-in user. `at` in its input is the action's own date.",
      }),
      expectedRevision: ph.Int({
        description:
          "The post's `contentRevision` that the change was made on. If the text has changed since, the answer is `CONFLICT`.",
      }),
    },
    type: ph.ref(MastheadPostChange, { required: true }),
    resolve: send,
  }),
];
