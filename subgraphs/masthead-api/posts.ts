/** Creating posts, and what was approved of them last. */
import type {
  BaseSubgraph,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph, type GlobalStateOf } from "document-model";
import { createHash } from "node:crypto";
import { Post } from "../../document-models/post/index.js";
import { requireRole, withMember, type Member } from "./access.js";
import { lastApproved } from "./approved.js";
import { requireStorable } from "./door-checks.js";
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
import { postPolicy } from "./permissions/policy.js";
import { switchboard } from "./permissions/switchboard.js";
import {
  asItIs,
  POST_ID,
  postLock,
  requirePost,
  type Asking,
} from "./post-access.js";
import { postTables, type PostTables } from "./post-tables.js";
import { requireChannels } from "./ready.js";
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
  status: "IDEA" | "DRAFT";
  destinations?:
    | readonly Pick<Place, "channelId" | "role" | "delayMinutes">[]
    | null;
  slot?: Time | null;
}

/**
 * The post as it starts. Where it goes is a part of it, by the one who creates
 * it. Their words come afterwards, and they sign them.
 */
function firstState(
  { actor, drive, publication }: Member,
  { title, brief, status, destinations }: NewPost,
) {
  const who = { by: { id: actor.id }, at: now() };
  const steps = [
    actions.setUp({
      publicationId: publication.header.id,
      driveId: drive.id,
      ...{ title, brief, status, ...who },
    }),
    ...(destinations?.length
      ? [actions.setDestinations({ destinations: [...destinations], ...who })]
      : []),
  ];
  const { global } = rehearse(Post, Post.utils.createDocument(), steps).state;
  requireChannels(global.destinations, publication.state.global);
  return global;
}

// ── once, however often it is asked for ───────────────────────────────────

/** The post that an earlier call with this key has made. */
async function madeBefore(
  db: PostTables,
  key: string,
  driveId: string,
): Promise<string | undefined> {
  const row = await db
    .selectFrom("creations")
    .select(["nonce", "created_at"])
    .where("key", "=", key)
    .executeTakeFirst();
  if (!row) return undefined;
  const { nonce, created_at: createdAtUtcIso } = row;
  const id = await idOf(TYPE, { nonce, createdAtUtcIso });
  // What broke off in the middle can't be used, and nobody ever sees it.
  if (!(await isMarked(id))) return undefined;
  await place(id, TYPE, driveId, true);
  return id;
}

async function begin(db: PostTables, key: string): Promise<Origin> {
  const nonce = crypto.randomUUID();
  const createdAtUtcIso = now();
  const row = { nonce, created_at: createdAtUtcIso };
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
): Promise<string> {
  const { drive, publication } = member;
  requireStorable([input.title, input.brief]);
  const global = firstState(member, input);
  if (input.slot) requireTime(input.slot, publication.state.global);
  return createDocument({
    origin: await begin(db, key),
    type: TYPE,
    policy: postPolicy(switchboard().host.key, groupsIn(publication)),
    global,
    driveId: drive.id,
    listed: true,
  });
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
  return withMember(subgraph, request, args.driveId, async (member) => {
    requireRole(member, "createPost");
    if (args.slot) requireRole(member, "schedule");
    const db = await postTables(subgraph);
    const key = createHash("sha256")
      .update(
        [member.actor.id, member.drive.id, checkedOrigin(args.origin)].join(),
      )
      .digest("hex");
    const postId =
      (await madeBefore(db, key, member.drive.id)) ??
      (await make(db, key, member, args));
    const withoutSlot = args.slot && (await takeSlot(call, postId, args.slot));
    const post = await asItIs(call, postId);
    // Nobody has had it open before.
    return { ...post, madeOn: post.contentRevision, withoutSlot };
  });
}

// ── GraphQL ───────────────────────────────────────────────────────────────

export const postEntries = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SubgraphSchemaEntry<TSubgraph>[] => [
  schema.mutation("mastheadCreatePost", {
    description:
      "Creates a post by the caller. They write its text afterwards, with `mastheadSend`.",
    args: {
      ...CALL,
      origin: ph.String({
        required: true,
        description:
          "Something random that the app makes for each new post. Sent again, it never makes a second one: it finishes the first, or returns it.",
      }),
      title: ph.String({ required: true }),
      brief: ph.String(),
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
      const { post } = await requirePost(call, postId);
      const db = await postTables(call.subgraph);
      const version = await lastApproved(db, postId, post.state.global);
      if (!version) return null;
      // One that was kept before there was such a choice doesn't say it.
      const destinations = version.destinations.map((place) => ({
        withoutMedia: false,
        ...place,
      }));
      return { ...version, destinations };
    },
  }),
];
