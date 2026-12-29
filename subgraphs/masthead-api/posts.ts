/** Creating posts, and what was approved of them last. */
import type {
  BaseSubgraph,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph, type GlobalStateOf } from "document-model";
import { createHash } from "node:crypto";
import { Post } from "../../document-models/post/index.js";
import { lookAgain } from "../../processors/post-index/queries.js";
import { requireRole, withMember, type Member } from "./access.js";
import { lastApproved } from "./approved.js";
import { requireRoom, requireStorable } from "./door-checks.js";
import { isAnswer } from "./errors.js";
import { withLock } from "./locks.js";
import {
  createDocument,
  idOf,
  isMarked,
  place,
  type Origin,
} from "./permissions/create.js";
import { groupsIn } from "./permissions/find.js";
import { policyOf } from "./permissions/policy.js";
import { switchboard } from "./permissions/switchboard.js";
import {
  asItIs,
  POST_ID,
  postLock,
  requirePost,
  requirePostToRead,
  type Asking,
} from "./post-access.js";
import { postTables, type PostTables } from "./post-tables.js";
import { requireChannels } from "./ready.js";
import { beginsPost, hasPost } from "./room/news.js";
import {
  MastheadApprovedVersion,
  MastheadCreatedPost,
  MastheadDestinationInput,
  MastheadFirstStatus,
  MastheadSlotInput,
} from "./schema.js";
import { requireTime, take, type Time } from "./schedule.js";
import { CALL, checkedOrigin, now } from "./shared.js";
import { rehearse } from "./writes.js";

const { actions } = Post;
const TYPE = Post.documentModel.global.id;
type Place = GlobalStateOf<typeof Post>["destinations"][number];

interface NewPost {
  driveId: string;
  origin: string;
  title: string;
  brief?: string | null;
  body?: string | null;
  aiAssisted?: boolean | null;
  status: "IDEA" | "DRAFT";
  destinations?:
    | readonly Pick<Place, "channelId" | "role" | "delayMinutes">[]
    | null;
  slot?: Time | null;
}

/**
 * The post as it starts. Where it goes is a part of it, by the one who creates
 * it, and so is a text that they bring along. Every later word they sign.
 */
function firstState(
  { actor, drive, publication }: Member,
  { title, brief, body, aiAssisted, status, destinations }: NewPost,
) {
  const who = { by: { id: actor.id }, at: now() };
  const steps = [
    actions.setUp({
      publicationId: publication.header.id,
      driveId: drive.id,
      ...{ title, brief, status, ...who },
    }),
    ...(body ? [actions.editContent({ body, aiAssisted, ...who })] : []),
    ...(destinations?.length
      ? [actions.setDestinations({ destinations: [...destinations], ...who })]
      : []),
  ];
  const { global } = rehearse(Post, Post.utils.createDocument(), steps).state;
  requireChannels(global.destinations, publication.state.global);
  return global;
}

// ── once, however often it is asked for ───────────────────────────────────

/** A post, and the revision that it began with. */
interface Begun {
  postId: string;
  contentRevision: number;
}

/** The post that an earlier call with this key has made. */
async function madeBefore(
  db: PostTables,
  key: string,
  driveId: string,
): Promise<Begun | undefined> {
  const row = await db
    .selectFrom("creations")
    .select(["nonce", "created_at", "content_revision"])
    .where("key", "=", key)
    .executeTakeFirst();
  if (!row) return undefined;
  const { nonce, created_at: createdAtUtcIso } = row;
  const postId = await idOf(TYPE, { nonce, createdAtUtcIso });
  // What broke off in the middle can't be used, and nobody ever sees it.
  if (!(await isMarked(postId))) return undefined;
  await place(postId, TYPE, driveId, true);
  hasPost(driveId, postId);
  return { postId, contentRevision: row.content_revision };
}

async function begin(
  db: PostTables,
  key: string,
  contentRevision: number,
): Promise<Origin> {
  const nonce = crypto.randomUUID();
  const createdAtUtcIso = now();
  const row = {
    nonce,
    created_at: createdAtUtcIso,
    content_revision: contentRevision,
  };
  await db
    .insertInto("creations")
    .values({ key, ...row })
    .onConflict((conflict) => conflict.column("key").doUpdateSet(row))
    .execute();
  return { nonce, createdAtUtcIso };
}

async function make(
  db: PostTables,
  key: string,
  member: Member,
  input: NewPost,
): Promise<Begun> {
  const { drive, publication } = member;
  requireStorable([input.title, input.brief, input.body]);
  const global = firstState(member, input);
  if (input.slot) requireTime(input.slot, publication.state.global);
  const { contentRevision } = global;
  const origin = await begin(db, key, contentRevision);
  const begun = await idOf(TYPE, origin);
  await beginsPost(drive.id, publication.header.id, begun);
  const postId = await createDocument({
    origin,
    type: TYPE,
    policy: policyOf(TYPE, switchboard().host.key, groupsIn(publication)),
    global,
    driveId: drive.id,
    listed: true,
  });
  hasPost(drive.id, postId);
  lookAgain(postId);
  return { postId, contentRevision };
}

/** Gives the new post its time, or tells why it has none: it is there anyway. */
const takeSlot = (asking: Asking, postId: string, slot: Time) =>
  withLock(postLock(postId), async () => {
    const at = await requirePost(asking, postId);
    if (at.post.state.global.schedule) return null;
    try {
      await take(asking, at, slot);
      return null;
    } catch (error) {
      if (!isAnswer(error)) throw error;
      const { message, extensions } = error;
      return { code: String(extensions.code), message };
    }
  });

function create(call: Asking & { args: NewPost }) {
  const { args, request, subgraph } = call;
  requireRoom([{ type: "SET_UP", ...args }]);
  return withMember(subgraph, request, args.driveId, async (member) => {
    requireRole(member, "createPost");
    if (args.slot) requireRole(member, "schedule");
    const db = await postTables(subgraph);
    const key = createHash("sha256")
      .update(
        [member.actor.id, member.drive.id, checkedOrigin(args.origin)].join(),
      )
      .digest("hex");
    const { postId, contentRevision } =
      (await madeBefore(db, key, member.drive.id)) ??
      (await make(db, key, member, args));
    const withoutSlot = args.slot && (await takeSlot(call, postId, args.slot));
    // Others may have written in it since an earlier call, and given it another
    // time. The caller has only ever seen what it began with.
    const { revision, changedAt, schedule } = await asItIs(call, postId);
    return {
      ...{ postId, revision, changedAt },
      ...{ madeOn: contentRevision, contentRevision },
      ...{ slotAt: schedule?.slotAt, slotId: schedule?.slotId, withoutSlot },
    };
  });
}

// ── GraphQL ───────────────────────────────────────────────────────────────

export const postEntries = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SubgraphSchemaEntry<TSubgraph>[] => [
  schema.mutation("mastheadCreatePost", {
    description:
      "Creates a post by the caller. They change its text afterwards with `mastheadSend`, signed.",
    args: {
      ...CALL,
      origin: ph.String({
        required: true,
        description:
          "Something random that the app makes for each new post. Sent again, it never makes a second one: it finishes the first, or returns it.",
      }),
      title: ph.String({ required: true }),
      brief: ph.String(),
      body: ph.String({
        description:
          "The text to begin with, as Markdown. An idea that has one is a draft.",
      }),
      aiAssisted: ph.Boolean({
        description:
          "True if AI helped with this text. It can't be taken back.",
      }),
      status: ph.ref(MastheadFirstStatus, { required: true }),
      destinations: ph.list(
        ph.ref(MastheadDestinationInput, { required: true }),
      ),
      slot: ph.ref(MastheadSlotInput, {
        description:
          "When it goes out, for editors. If another post has got the slot meanwhile, this one is made without.",
      }),
    },
    type: ph.ref(MastheadCreatedPost, { required: true }),
    resolve: create,
  }),

  schema.query("mastheadApproved", {
    description:
      "The version of a post that was approved last, or nothing if there is none. For showing what is new since. Whether it still counts, today's rules say.",
    args: { postId: POST_ID },
    type: ph.ref(MastheadApprovedVersion),
    resolve: async (call) => {
      const { postId } = call.args;
      const { post } = await requirePostToRead(call, postId);
      const db = await postTables(call.subgraph);
      return (await lastApproved(db, postId, post.state.global)) ?? null;
    },
  }),
];
