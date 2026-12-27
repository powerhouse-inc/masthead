/** Changing a slot, or the time zone, together with the posts in the slots. */
import type {
  BaseSubgraph,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { Post } from "../../document-models/post/index.js";
import { Publication } from "../../document-models/publication/index.js";
import { SlotNotFound } from "../../document-models/publication/v1/errors.js";
import {
  clockOf,
  otherwise,
  plannedIn,
  type SeenPost,
} from "../../lib/planned.js";
import { rulesOf } from "../../lib/publication.js";
import { replanned } from "../../lib/replan.js";
import { note } from "./claims.js";
import { requireRoom, requireStorable } from "./door-checks.js";
import { problem } from "./errors.js";
import { requirePost } from "./post-access.js";
import { postTables } from "./post-tables.js";
import { clockText, moveAll, requireSettled, type Move } from "./replans.js";
import { roomFor } from "./room/rooms.js";
import {
  MastheadSeenPostInput,
  MastheadSettingsInput,
  MastheadSlotChangeInput,
} from "./schema.js";
import { savingSettings, settingsStep, type SettingsArgs } from "./settings.js";
import {
  actions,
  asMember,
  CALL,
  DONE,
  now,
  type Call,
  type PublicationAction,
} from "./shared.js";
import { savedId } from "./slots.js";
import { rehearse, write } from "./writes.js";

interface Replanning extends Call {
  args: {
    driveId: string;
    slot?: {
      id: string;
      weekday: number;
      time: string;
      label?: string | null;
      presetId?: string | null;
    } | null;
    settings?: SettingsArgs | null;
    seen: readonly { postId: string; at: string; to?: string | null }[];
  };
}

/** What nobody writes about a post: its title. The page has it. */
const refused = (postId: string, why: string) =>
  problem(
    "REFUSED",
    `One of the posts ${why.replaceAll("’", "'")}. Nothing was changed. Look at the list again.`,
    { postId },
  );

function replan(call: Replanning) {
  const { args, request, subgraph } = call;
  const { slot, settings } = args;
  const seen = args.seen.map(({ postId, at, to }): SeenPost => ({
    ...{ postId, at: new Date(at) },
    to: to == null ? null : new Date(to),
  }));
  const needs = settings ? "manageSettings" : "manageSlots";
  return asMember(call, needs, async ({ actor, drive, publication }) => {
    if ((slot == null) === (settings == null)) {
      throw problem(
        "INVALID",
        "The app has to send either a slot or settings. Reload the page and try again.",
      );
    }
    requireSettled(drive.id);
    const before = publication.state.global;
    let step: PublicationAction;
    if (slot) {
      const id = savedId(slot.id, before.slots, SlotNotFound);
      step = actions.saveSlot({ ...slot, id });
    } else step = settingsStep(settings!);
    // All that can be refused comes before the first post moves.
    requireStorable([step]);
    requireRoom([step]);
    const after = rehearse(Publication, publication, [step]).state.global;

    const room = await roomFor(drive.id);
    const posts = room.unfinished();
    const plan = plannedIn(posts, rulesOf(before), Date.now());
    const fates = replanned(
      ...([plan.posts, clockOf(before), clockOf(after)] as const),
      ...([Date.now(), plan.taken] as const),
    );
    const scheduleOf = (postId: string) =>
      posts.find(({ id }) => id === postId)?.state.schedule;
    const other = otherwise(seen, fates, scheduleOf);
    if (other) {
      const isDone =
        JSON.stringify(before) === JSON.stringify(after) &&
        seen.every(
          ({ postId, at, to }) =>
            scheduleOf(postId)?.slotAt === (to ?? at).toISOString(),
        );
      // Somebody has pressed twice, or the answer got lost.
      if (isDone) return true;
      throw refused(other.postId, other.why);
    }

    const db = await postTables(subgraph);
    const moves: Move[] = [];
    for (const { id: postId, to } of fates) {
      if (to === null) continue;
      const { post } = await requirePost({ request, subgraph }, postId);
      const from = post.state.global.schedule;
      if (!from) throw refused(postId, "has no time any more");
      const slotAt = new Date(to).toISOString();
      const { slotId } = from;
      const by = { id: actor.id };
      rehearse(Post, post, [
        Post.actions.schedule({ slotAt, slotId, by, at: now() }),
      ]);
      await note(db, {
        ...{ publicationId: publication.header.id, kind: "slot" },
        ...{ value: slotAt, postId },
      });
      moves.push({ postId, from, to: { slotAt, slotId } });
    }
    const move = () =>
      moveAll(
        drive.id,
        publication,
        { moves, after: clockText(after), by: actor.id },
        () => write(request, Publication, publication, [step]),
      );
    await (settings
      ? savingSettings(subgraph, settings, publication, move)
      : move());
    return true;
  });
}

export const replanEntries = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SubgraphSchemaEntry<TSubgraph>[] => [
  schema.mutation("mastheadReplan", {
    description:
      "Changes a slot, or settings with another time zone, and moves the planned posts along with their slots: all of it or nothing. The same call sent twice counts once.",
    args: {
      ...CALL,
      slot: ph.ref(MastheadSlotChangeInput, {
        description: "Either this or `settings`.",
      }),
      settings: ph.ref(MastheadSettingsInput),
      seen: ph.list(ph.ref(MastheadSeenPostInput, { required: true }), {
        required: true,
        description:
          "Every post in a slot that the change concerns, as the person has it before them: `seenIn` in `lib/planned.ts` gives them. If one of them isn't so any more, or another one has come, the answer is `REFUSED` with its `postId`.",
      }),
    },
    type: DONE,
    resolve: replan,
  }),
];
