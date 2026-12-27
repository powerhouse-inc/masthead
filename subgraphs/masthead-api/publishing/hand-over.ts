/**
 * What happens to a delivery outside the locks: it is handed over, once, or the
 * engine is asked what became of it.
 */
import { moduleById } from "../../../integrations/registry.js";
import { within } from "../../../processors/post-index/patience.js";
import type { SendResult } from "../engine/results.js";
import { AskLater } from "../engine/runtime.js";
import { logFailure } from "../errors.js";
import { findPublication, type DriveId } from "../permissions/find.js";
import { GRACE } from "../../../lib/deliveries.js";
import type { Copy } from "./copies.js";
import type { Decision } from "./release.js";
import { earlierOut, type Row } from "./ledger.js";
import type { Known } from "./results.js";
import {
  iso,
  NO_ANSWER,
  resultIn,
  SECOND,
  type At,
  type PublisherParts,
} from "./step.js";
import {
  BLOG_LATE,
  BLOG_SILENT,
  LOOK_FIRST,
  LOOKED_TOO_EARLY,
  NO_ANSWER_TEXT,
  NOT_READY,
  OTHERS_TOOK_LONG,
  STILL_WAITING,
  STOPPING,
  tooLate,
  troubleOf,
} from "./words.js";

/** All that is asked before a hand-over, together. */
const READY_LIMIT = 120 * SECOND;

const isOnBlog = ({ moduleId }: Copy) =>
  moduleById(moduleId)?.delivery.kind === "blog";

type Account = Pick<Row, "account" | "connection">;

/** A send that has begun and hasn't come back. */
export interface Begun {
  since: number;
  /** The post and the channel, whatever the round. */
  place: string;
}
const placeOf = ({ post_id, channel_id }: Row) => `${post_id} ${channel_id}`;

/**
 * Why a repeat would go somewhere else than the try before, if it would. Without
 * a name nobody can tell: somebody else can sign in on a channel's page, and the
 * connection stays the same. Only where there is no such page, another account
 * is another connection.
 */
function whyElsewhere(
  { moduleId }: Pick<Copy, "moduleId">,
  before: Account,
  now: Account,
): string | undefined {
  const isNameless = before.account === null && now.account === null;
  const isSame = isNameless
    ? !moduleById(moduleId)?.signIn && before.connection === now.connection
    : before.account === now.account;
  if (isSame) return undefined;
  return before.account === null || now.account === null
    ? "Masthead can't tell whether this channel still posts to the same account, so it doesn't send the post again. Mark it as posted, or leave this place out."
    : `The first try went to ${before.account}, and this channel posts to ${now.account} now. So Masthead doesn't send the post again. Mark it as posted, leave this place out, or connect the channel to ${before.account} again.`;
}

export function createHandOver(
  parts: PublisherParts,
  /** Whether this process still publishes. */
  isOn: () => boolean,
  /** The sends that have begun and haven't come back, by their claim's token. */
  begun: Map<string, Begun>,
) {
  const { ledger, engine } = parts;

  /** Writes a result down. It must not be lost, so this tries again. */
  async function know(row: Row, result: Known): Promise<boolean> {
    // This round has sent nothing, so what is out is from an earlier one.
    const isEarlier = result.kind === "sent" && row.sends === 0;
    const to: Partial<Row> = isEarlier
      ? earlierOut(row, result.at)
      : {
          ...{ state: "known", result: JSON.stringify(result) },
          ...{ known_at: iso(), noted: false },
        };
    for (let turn = 0; ; turn++) {
      try {
        return (await ledger.change(row, to)) !== undefined;
      } catch (error) {
        // The engine still has it, and is asked then.
        if (turn === 3) throw error;
        await parts.sleep(SECOND * 3 ** turn);
      }
    }
  }

  /**
   * Whether an earlier send of this post to this channel can still arrive: this
   * process waits for it, or the engine goes on with it.
   */
  async function isStillGoing(row: Row): Promise<boolean> {
    if (isWaitedFor(row)) return true;
    if (row.channel_id === "blog") return false;
    return (await askFor(row, row.claimed_at))?.kind === "running";
  }
  const isWaitedFor = (row: Row) =>
    [...begun.values()].some(({ place }) => place === placeOf(row));

  /**
   * What has to be known before a claimed delivery is handed over: that it still
   * may be, and whose account it goes to. Undefined if nobody can say yet.
   *
   * Everything that is sent passes here. So this is where nothing goes a second
   * time, in whatever round: not while an earlier send can still arrive, and not
   * without a word from after that if it may be out.
   */
  async function readyFor(
    driveId: DriveId,
    claim: Row,
    copy: Copy,
    due: number,
  ): Promise<Known | Account | undefined> {
    const { channel_id: channelId, unsure, word_at } = claim;
    if (isWaitedFor(claim)) return { kind: "unclear", reason: STILL_WAITING };
    if (unsure && word_at === null) {
      return { kind: "unclear", reason: LOOK_FIRST };
    }
    // Somebody may have switched it off since.
    const trouble = await troubleNow(driveId, channelId, due);
    if (trouble) return { kind: "stopped", reason: trouble };
    // The blog knows what it has, and asking it twice changes nothing.
    if (isOnBlog(copy)) return { account: null, connection: null };
    if (!unsure) return accountNow(channelId);
    const before = await askFor(claim, claim.claimed_at);
    if (before === undefined || before.kind === "sent") return before;
    if (before.kind === "running") {
      return { kind: "unclear", reason: STILL_WAITING };
    }
    // Whoever has looked can't have seen what arrived after that.
    const isOutdated =
      before.kind === "unclear" &&
      before.at !== undefined &&
      Date.parse(before.at) > Date.parse(word_at!);
    if (isOutdated) return { kind: "unclear", reason: LOOKED_TOO_EARLY };
    let now = await accountNow(channelId);
    if (now.account === null && claim.account !== null) {
      // A name can be old or missing until the connection is tried.
      await engine.check(channelId).catch(() => {});
      now = await accountNow(channelId);
    }
    const reason = whyElsewhere(copy, claim, now);
    // What was compared, and not what it may be a moment later.
    return reason === undefined ? now : { kind: "stopped", reason };
  }

  /** Hands a claimed delivery over, once. True if its result is known then. */
  async function handOver(
    { driveId, post, publication }: At,
    claim: Row,
    copy: Copy,
    { input, due }: Extract<Decision, { kind: "claim" }>,
  ): Promise<boolean> {
    const { channel_id: channelId, delivery_id: deliveryId, unsure } = claim;
    const isBlog = isOnBlog(copy);
    let ready: Awaited<ReturnType<typeof readyFor>>;
    try {
      ready = await within(readyFor(driveId, claim, copy, due), READY_LIMIT);
    } catch (error) {
      logFailure(`A delivery to ${channelId} can't be made ready`, error);
      // Certainly: it isn't handed over before all of that is known.
      const reason = `Nothing was sent. ${NOT_READY}`;
      return know(claim, { kind: "not-sent", reason });
    }
    if (ready === undefined) return false;
    if ("kind" in ready) return know(claim, ready);
    const handed = await ledger.change(claim, {
      ...{ state: "handed", handed_at: iso(), sends: claim.sends + 1 },
      word_at: null,
      ...ready,
    });
    // Somebody else has it: another process, or it is settled.
    if (!handed) return false;
    const place = placeOf(handed);
    /** The row as it is once the send begins. */
    let mine = handed;
    let stopped: Known | undefined;
    let result: SendResult;
    try {
      if (isBlog) {
        begun.set(mine.token!, { since: Date.now(), place });
        result = await parts.blog().publish({
          ...{ postId: post.header.id, copy },
          publicationId: publication.header.id,
          since: new Date(handed.handed_at!),
        });
      } else {
        result = await engine.send(
          ...([channelId, deliveryId] as const),
          { ...input, ...(unsure && { repeat: true }) },
          async () => {
            const token = crypto.randomUUID();
            // Before the row has it: from then on nobody may say "not sent".
            begun.set(token, { since: Date.now(), place });
            let last: Awaited<ReturnType<typeof lastLook>> | undefined;
            try {
              last = await lastLook(driveId, handed, copy, due, token);
            } finally {
              if (!last || last.over) begun.delete(token);
            }
            mine = last.row;
            stopped = last.over;
            return last.over?.reason;
          },
        );
      }
    } finally {
      begun.delete(mine.token!);
    }
    if (result.kind === "running") return false;
    // The engine can know of an earlier try that this row doesn't.
    const known = (result.kind === "not-sent" && stopped) || result;
    return (await know(mine, known)) || knowLate(mine, known);
  }

  /**
   * After an hour, nobody waits for a send any more, and it is unclear. If it
   * comes back all the same and the post is out, people should know, also in a
   * later round, which has the same delivery id.
   */
  async function knowLate(handed: Row, result: Known): Promise<boolean> {
    if (result.kind !== "sent") return false;
    const rows = await ledger.rowsOf(handed.post_id);
    const row = rows.find(
      ({ channel_id, delivery_id }) =>
        channel_id === handed.channel_id && delivery_id === handed.delivery_id,
    );
    if (row?.state !== "known") return false;
    return resultIn(row)?.kind === "unclear" && know(row, result);
  }

  /**
   * Whether a delivery that has waited for its turn, maybe for many minutes, is
   * over instead of being sent. If not, its row has the new token, so nobody who
   * has read it before that can end it as "not sent" any more.
   */
  async function lastLook(
    driveId: DriveId,
    row: Row,
    copy: Copy,
    due: number,
    token: string,
  ): Promise<{ row: Row; over?: Known & { reason: string } }> {
    const { channel_id } = row;
    const stops = { kind: "not-sent", reason: STOPPING } as const;
    if (!isOn()) return { row, over: stops };
    const now = await accountNow(channel_id);
    const reason =
      (await troubleNow(driveId, channel_id, due)) ??
      (row.unsure ? whyElsewhere(copy, row, now) : undefined);
    if (reason !== undefined) return { row, over: { kind: "stopped", reason } };
    // It goes to whoever is signed in by now. Only whoever has the row can note
    // that, and nobody else sends it.
    const mine = await ledger.change(row, { ...now, token });
    if (!mine) return { row, over: stops };
    // That can have taken its time, too.
    const late = await troubleNow(driveId, channel_id, due);
    return late === undefined
      ? { row: mine }
      : { row: mine, over: { kind: "stopped", reason: late } };
  }

  /** Why it can't go to its channel, as an admin has set that by now. */
  async function troubleNow(driveId: DriveId, channelId: string, due: number) {
    const publication = await findPublication(driveId);
    // Maybe only for a moment. So it is no answer, and is tried again.
    if (!publication) throw new Error("The publication can't be found");
    const { global } = publication.state;
    const isLate = Date.now() - due > GRACE;
    return (
      troubleOf(global, channelId) ??
      (isLate ? tooLate(global, due, OTHERS_TOOK_LONG) : undefined)
    );
  }

  /** What became of the last try. Undefined if nobody can say just now. */
  async function askFor(
    row: Row,
    since: string | null,
  ): Promise<SendResult | undefined> {
    try {
      const { channel_id, delivery_id } = row;
      return await engine.outcome(
        ...([channel_id, delivery_id] as const),
        new Date(since ?? 0),
      );
    } catch (error) {
      if (error instanceof AskLater) return undefined;
      throw error;
    }
  }

  /** What the blog or the engine says of a delivery that was handed over. */
  async function answerOn(
    row: Row,
    copy: Copy | undefined,
  ): Promise<SendResult | undefined> {
    if (!copy || !isOnBlog(copy)) return askFor(row, row.claimed_at);
    // Asking the blog puts the article there, and it can be days later by now.
    const due = Date.parse(row.due_at ?? row.handed_at ?? "");
    if (Date.now() - due > GRACE) return { kind: "unclear", reason: BLOG_LATE };
    return parts.blog().publish({
      ...{ postId: row.post_id, publicationId: row.publication_id, copy },
      since: new Date(row.handed_at ?? 0),
    });
  }

  /**
   * Asks about a delivery that was handed over, maybe by another process. After
   * an hour without an answer a person has to look, also if asking fails.
   */
  async function ask(row: Row): Promise<boolean> {
    const isOver =
      Date.now() - Date.parse(row.handed_at ?? "") >= NO_ANSWER ||
      row.handed_at === null;
    let copy: Copy | undefined;
    let result: SendResult | undefined;
    try {
      const copies = await ledger.copiesOf(row.post_id, row.round);
      const sealed = copies.find(({ id }) => id === row.copy_id);
      copy = sealed && (JSON.parse(sealed.copy) as Copy);
      result = await answerOn(row, copy);
    } catch (error) {
      if (!isOver) throw error;
      logFailure(`Nobody can say what became of ${row.delivery_id}`, error);
    }
    if (result && result.kind !== "running") return know(row, result);
    if (!isOver) return false;
    const reason = copy && isOnBlog(copy) ? BLOG_SILENT : NO_ANSWER_TEXT;
    return know(row, { kind: "unclear", reason });
  }

  /** Whose account the channel posts to, and by which connection. */
  const accountNow = async (channelId: string): Promise<Account> => ({
    connection: (await parts.connectionOf(channelId)) ?? null,
    account: (await engine.accountOf(channelId)) ?? null,
  });

  return { handOver, ask, isStillGoing };
}
