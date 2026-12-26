/**
 * What happens to a delivery outside the locks: it is handed over, once, or the
 * engine is asked what became of it.
 */
import { moduleById } from "../../../integrations/registry.js";
import { within } from "../../../processors/post-index/patience.js";
import { AskLater } from "../engine/runtime.js";
import { logFailure } from "../errors.js";
import { findPublication, type DriveId } from "../permissions/find.js";
import { GRACE } from "../../../lib/deliveries.js";
import type { Copy } from "./copies.js";
import type { Decision } from "./release.js";
import type { Row } from "./ledger.js";
import type { Known } from "./results.js";
import {
  iso,
  NO_ANSWER,
  SECOND,
  type At,
  type PublisherParts,
} from "./step.js";
import {
  BLOG_SILENT,
  NO_ANSWER_TEXT,
  NOT_READY,
  NOTHING_POSTED,
  OTHERS_TOOK_LONG,
  STOPPING,
  tooLate,
  troubleOf,
} from "./words.js";

/** All that is asked before a hand-over, together. */
const READY_LIMIT = 120 * SECOND;

const isOnBlog = ({ moduleId }: Copy) =>
  moduleById(moduleId)?.delivery.kind === "blog";

type Account = Pick<Row, "account" | "connection">;

/** Why a repeat would go somewhere else than the try before, if it would. */
function whyElsewhere(
  before: Account,
  now: Account,
  /** Their names were compared a moment ago, and one can be missing since. */
  isInLine = false,
): string | undefined {
  const isSame =
    before.account === null || now.account === null
      ? (before.account === null || isInLine) &&
        before.connection === now.connection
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
) {
  const { ledger, engine } = parts;

  /** Writes a result down. It must not be lost, so this tries again. */
  async function know(row: Row, result: Known): Promise<boolean> {
    for (let turn = 0; ; turn++) {
      try {
        const known = await ledger.change(row, {
          ...{ state: "known", result: JSON.stringify(result) },
          known_at: iso(),
        });
        return known !== undefined;
      } catch (error) {
        // The engine still has it, and is asked then.
        if (turn === 3) throw error;
        await parts.sleep(SECOND * 3 ** turn);
      }
    }
  }

  /**
   * What has to be known before a claimed delivery is handed over: that it still
   * may be, and whose account it goes to. Undefined if nobody can say yet.
   */
  async function readyFor(
    driveId: DriveId,
    claim: Row,
    { isBlog, due }: { isBlog: boolean; due: number },
  ): Promise<Known | Account | undefined> {
    const { channel_id: channelId, unsure } = claim;
    // Somebody may have switched it off since.
    const trouble = await troubleNow(driveId, channelId, due);
    if (trouble) return { kind: "stopped", reason: trouble };
    // The blog knows what it has, and asking it twice changes nothing.
    if (isBlog) return { account: null, connection: null };
    if (!unsure) return accountNow(channelId);
    const before = await askFor(claim, claim.claimed_at);
    if (before === undefined || before.kind === "sent") return before;
    let now = await accountNow(channelId);
    if (now.account === null && claim.account !== null) {
      // A name can be old or missing until the connection is tried.
      await engine.check(channelId).catch(() => {});
      now = await accountNow(channelId);
    }
    const reason = whyElsewhere(claim, now);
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
      ready = await within(
        readyFor(driveId, claim, { isBlog, due }),
        READY_LIMIT,
      );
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
      ...ready,
    });
    // Somebody else has it: another process, or it is settled.
    if (!handed) return false;
    if (isBlog) {
      const answer = await parts.blog().publish({
        ...{ postId: post.header.id, copy },
        publicationId: publication.header.id,
        since: new Date(handed.handed_at!),
      });
      return answer.kind === "running" ? false : know(handed, answer);
    }
    let stopped: Known | undefined;
    const result = await engine.send(
      ...([channelId, deliveryId] as const),
      { ...input, ...(unsure && { repeat: true }) },
      async () => {
        stopped = await whyNot(driveId, handed, due);
        return stopped && "reason" in stopped ? stopped.reason : undefined;
      },
    );
    if (result.kind === "running") return false;
    // The engine can know of an earlier try that this row doesn't.
    return know(handed, (result.kind === "not-sent" && stopped) || result);
  }

  /**
   * Why a delivery that has waited for its turn isn't to be sent any more. It can
   * have waited for many minutes.
   */
  async function whyNot(
    driveId: DriveId,
    row: Row,
    due: number,
  ): Promise<Known | undefined> {
    const { post_id, channel_id, delivery_id, token } = row;
    if (!isOn()) return { kind: "not-sent", reason: STOPPING };
    const rows = await ledger.rowsOf(post_id);
    const isMine = rows.some(
      (one) =>
        one.channel_id === channel_id &&
        one.delivery_id === delivery_id &&
        one.state === "handed" &&
        one.token === token,
    );
    // Then nobody notes this result either.
    if (!isMine) return { kind: "not-sent", reason: STOPPING };
    const reason =
      (await troubleNow(driveId, channel_id, due)) ??
      (row.unsure
        ? whyElsewhere(row, await accountNow(channel_id), true)
        : undefined);
    return reason === undefined ? undefined : { kind: "stopped", reason };
  }

  /** Why it can't go to its channel, as an admin has set that by now. */
  async function troubleNow(driveId: DriveId, channelId: string, due: number) {
    const publication = await findPublication(driveId);
    if (!publication)
      return `The publication can't be found. ${NOTHING_POSTED}`;
    const { global } = publication.state;
    const isLate = Date.now() - due > GRACE;
    return (
      troubleOf(global, channelId) ??
      (isLate ? tooLate(global, due, OTHERS_TOOK_LONG) : undefined)
    );
  }

  /**
   * What became of the last try. Undefined while it is on its way, or nobody
   * can say.
   */
  async function askFor(
    row: Row,
    since: string | null,
  ): Promise<Known | undefined> {
    try {
      const { channel_id, delivery_id } = row;
      const result = await engine.outcome(
        ...([channel_id, delivery_id] as const),
        new Date(since ?? 0),
      );
      return result.kind === "running" ? undefined : result;
    } catch (error) {
      if (error instanceof AskLater) return undefined;
      throw error;
    }
  }

  /** What the blog or the engine says of a delivery that was handed over. */
  async function answerOn(
    row: Row,
    copy: Copy | undefined,
  ): Promise<Known | undefined> {
    if (!copy || !isOnBlog(copy)) return askFor(row, row.claimed_at);
    const answer = await parts.blog().publish({
      ...{ postId: row.post_id, publicationId: row.publication_id, copy },
      since: new Date(row.handed_at ?? 0),
    });
    return answer.kind === "running" ? undefined : answer;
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
    let result: Known | undefined;
    try {
      const copies = await ledger.copiesOf(row.post_id, row.round);
      const sealed = copies.find(
        ({ channel_id, number }) =>
          channel_id === row.channel_id && number === row.copy_number,
      );
      copy = sealed && (JSON.parse(sealed.copy) as Copy);
      result = await answerOn(row, copy);
    } catch (error) {
      if (!isOver) throw error;
      logFailure(`Nobody can say what became of ${row.delivery_id}`, error);
    }
    if (result) return know(row, result);
    if (!isOver) return false;
    const reason = copy && isOnBlog(copy) ? BLOG_SILENT : NO_ANSWER_TEXT;
    return know(row, { kind: "unclear", reason });
  }

  /** Whose account the channel posts to, and by which connection. */
  const accountNow = async (channelId: string): Promise<Account> => ({
    connection: (await parts.connectionOf(channelId)) ?? null,
    account: (await engine.accountOf(channelId)) ?? null,
  });

  return { handOver, ask };
}
