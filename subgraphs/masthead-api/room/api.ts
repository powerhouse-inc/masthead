/** What the page asks every few seconds, and who has which post open. */
import type {
  BaseSubgraph,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph, type GlobalStateOf } from "document-model";
import type { Publication } from "../../../document-models/publication/index.js";
import { rulesOf, SHARED_SETTINGS } from "../../../lib/publication.js";
import { can } from "../../../lib/roles.js";
import { problem } from "../errors.js";
import { MastheadRoom } from "../schema.js";
import { CALL, DONE, type Call } from "../shared.js";
import { aroundOf, hashOf } from "./around.js";
import type { Actor, RoomPost } from "./copy.js";
import { readMark, writeMark } from "./mark.js";
import { enter } from "./rooms.js";

type PublicationState = GlobalStateOf<typeof Publication>;

/** What was out before that comes only if somebody asks for it. */
const RECENT_MS = 28 * 24 * 60 * 60_000;

interface Asking extends Call {
  args: { driveId: string; since?: string | null; from?: string | null };
}

/** Without what of the channels is only for those who manage them. */
function stateFor(state: PublicationState, { role }: Actor): PublicationState {
  if (can(role, "manageChannels", false)) return state;
  const channels = state.channels.map((channel) => ({
    ...channel,
    settings: channel.settings.filter(({ key }) =>
      SHARED_SETTINGS.includes(key),
    ),
  }));
  return { ...state, channels };
}

/** A post in the form that GraphQL passes on as it is. */
const plain = ({ approved, authors, outside, ...post }: RoomPost) => ({
  ...post,
  approved: approved && { ...approved },
  authors: { ...authors },
  outside: outside.map((image) => ({ ...image })),
});

async function askRoom(call: Asking) {
  const { args, request, subgraph } = call;
  const had = readMark(args.since ?? "");
  const asked = args.from == null ? Infinity : Date.parse(args.from);
  // What somebody has of a copy from before a restart goes as far back as then.
  const wanted = Math.min(asked, had?.from ?? Date.now() - RECENT_MS);
  let inside = await enter(subgraph, request, args.driveId);
  for (;;) {
    const { room, me } = inside;
    const isKnown = had?.epoch === room.epoch && had.version <= room.version;
    const [version, before] = isKnown ? [had.version, had.from] : [0, Infinity];
    const actor = me();
    if (!actor) {
      // Out by now, or in the middle of a change of their role: it can tell.
      inside = await enter(subgraph, request, args.driveId);
      continue;
    }
    const around = await aroundOf(call, inside, actor);
    const from = room.reach(wanted, before);
    const missing = room.missing(version, before, from);
    if (missing.length > 0 || me()?.role !== actor.role) {
      if (missing.length > 0) await room.fetch(missing);
      await room.catchUp();
      // What it needs may be changing with others right now. They get their turn.
      await new Promise<void>((go) => {
        setImmediate(go);
      });
      continue;
    }
    // From here on nothing waits, so all of it was so at this moment.
    const { posts, gone, publication } = room.since(version, before, from);
    const { global: state } = room.publication.state;
    const { reviewers, ...rules } = rulesOf(state);
    const hash = hashOf(around);
    const answer = {
      mark: writeMark({
        ...{ epoch: room.epoch, version: room.version },
        ...{ from, around: hash },
      }),
      isAll: !isKnown,
      time: new Date().toISOString(),
      from: from === 0 ? null : new Date(from).toISOString(),
      me: actor,
      publication: publication && {
        id: publication.header.id,
        revision: publication.header.revision.global,
        state: stateFor(state, actor),
        rules: { ...rules, reviewers: [...reviewers] },
      },
      around: isKnown && had.around === hash ? null : around,
      posts: posts.map(plain),
      gone: isKnown ? gone : [],
      here: room.presence.others(actor.id, (id) => !!room.memberOf(id)),
    };
    if (posts.length > 0) room.forgetOld();
    return answer;
  }
}

interface LookingAt extends Call {
  args: {
    driveId: string;
    postId?: string | null;
    isWriting?: boolean | null;
    page?: string | null;
  };
}

async function lookAt({
  args,
  request,
  subgraph,
}: LookingAt): Promise<boolean> {
  const { postId = null, isWriting, page } = args;
  const { room, me } = await enter(subgraph, request, args.driveId);
  if (postId !== null && !room.isThere(postId)) {
    throw problem(
      "POST_NOT_FOUND",
      "This post isn't here, or you can't open it. Reload the page.",
    );
  }
  const actor = me();
  // Nothing depends on it, so nobody has to try again.
  if (!actor) return false;
  const name = (page ?? "").slice(0, 100);
  room.presence.look(actor.id, name, postId, isWriting ?? false);
  return true;
}

export const roomEntries = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SubgraphSchemaEntry<TSubgraph>[] => [
  schema.query("mastheadRoom", {
    description:
      "The publication and its posts, for its members: everything, or with `since` what has changed since that answer. Whatever was answered before this question is in it. Costs next to nothing if nothing has changed.",
    args: {
      ...CALL,
      since: ph.String({
        description:
          "The `mark` of the last answer. If the Switchboard doesn't know it any more, as after a restart, everything comes.",
      }),
      from: ph.DateTime({
        description:
          "For posts that were out, or put away, and rest: give those since then, too. Without it, those of the last four weeks come, and later the same as before. At most 500 come at once, so ask again while `from` in the answer is later.",
      }),
    },
    type: ph.ref(MastheadRoom, { required: true }),
    resolve: askRoom,
  }),

  schema.mutation("mastheadLookAt", {
    description:
      "Tells the other members which post the caller has open, and whether they are writing. It counts for half a minute, so say it again every ten seconds.",
    args: {
      ...CALL,
      postId: ph.OID({ description: "Null once it is closed." }),
      isWriting: ph.Boolean(),
      page: ph.String({
        description:
          "Something random for each open page, so that closing one doesn't speak for another.",
      }),
    },
    type: DONE,
    resolve: lookAt,
  }),
];
