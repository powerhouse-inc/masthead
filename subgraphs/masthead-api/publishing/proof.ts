/**
 * "It wasn't sent" is said, and written down, only with a proof. This file is the
 * only one that can make one, so the type system refuses whoever has none.
 *
 * There are two kinds of proof: the ledger shows that no call was ever begun, or
 * the engine has given its final answer for exactly that try. A time limit, a
 * restart and an answer that is missing, late or still being asked for are none.
 */
import type { SendResult } from "../engine/results.js";
import type { Row } from "./ledger.js";
import type { Known } from "./results.js";

const proof = Symbol("proof");

/** One try reached nobody, and can't any more. It says nothing of others. */
export interface TryEnded {
  readonly [proof]: "try";
}
/** The same of every try of the post on this channel, in whatever round. */
export interface NeverOut {
  readonly [proof]: "place";
}
/** It may be out, or is. It goes again only with a person's word, or it had one. */
export interface Guarded {
  readonly [proof]: "guarded";
}

/** The results that say that a try isn't out. */
export type NotOut = Extract<
  Known,
  { kind: "stopped" | "not-sent" | "refused" }
>;
const NOT_OUT = ["stopped", "not-sent", "refused"];
export const isNotOut = (result: Known): result is NotOut =>
  NOT_OUT.includes(result.kind);

const ENDED: TryEnded = { [proof]: "try" };
const NEVER: NeverOut = { [proof]: "place" };
const GUARDED: Guarded = { [proof]: "guarded" };

// ── of one try ────────────────────────────────────────────────────────────

/**
 * The ledger's word: claimed, and not handed over. It counts for a change of
 * exactly this row, which fails if it was handed over meanwhile.
 */
export function neverHanded({ state }: Row): TryEnded {
  if (state === "claimed") return ENDED;
  throw new Error(`Nobody can say that a row that is ${state} wasn't sent`);
}

/** The engine's final answer for the try. "Running" is none, and doesn't fit. */
export const saidByEngine = (
  _: Extract<SendResult, { kind: "not-sent" | "refused" }>,
): TryEnded => ENDED;

/**
 * The hand-overs of this process that wait for their turn, by the token of their
 * row. A send gives its row another token before it begins. So as long as the row
 * has this one, nothing has begun, and whoever changes the row keeps it from that.
 */
export function createLine() {
  const waiting = new Set<string>();
  return {
    enter: (token: string) => void waiting.add(token),
    leave: (token: string) => void waiting.delete(token),
    /** Undefined for whatever else is `handed`, as nobody knows of that. */
    proofFor: ({ state, token }: Row): TryEnded | undefined =>
      state === "handed" && waiting.has(token ?? "") ? ENDED : undefined,
  };
}
export type Line = ReturnType<typeof createLine>;

// ── of the place ──────────────────────────────────────────────────────────

/** With the result of the last try, which was written down with its proof. */
export const provedBy = (
  { unsure }: Pick<Row, "unsure">,
  result: Known,
): NeverOut | undefined => (!unsure && isNotOut(result) ? NEVER : undefined);

/**
 * What the row proves. `unsure` stays with it from round to round, so without
 * that no earlier try can be out either.
 */
export function proofOf(row: Row): NeverOut | undefined {
  if (row.unsure || row.state === "handed") return undefined;
  if (row.state !== "known") return NEVER;
  return row.result === null
    ? undefined
    : provedBy(row, JSON.parse(row.result) as Known);
}

/**
 * Whether the row may wait for its turn: nothing of it is out, or what may be is
 * known, and `readyFor` lets it go only with a person's word.
 */
export const standingOf = (row: Row): NeverOut | Guarded | undefined =>
  proofOf(row) ?? (row.unsure || row.word_at !== null ? GUARDED : undefined);

/** What the ledger has of a post whose rows are asked for. */
interface Notes {
  /** The rows of all rounds. */
  rows: readonly Row[];
  /** How many rounds have begun before this one. */
  roundsBefore: number;
}

/**
 * That a place without a row was never tried. Each round leaves a row for every
 * place, so a post that has been out before and has none has lost them.
 */
export const neverNoted = ({
  rows,
  roundsBefore,
}: Notes): NeverOut | undefined =>
  rows.length === 0 && roundsBefore > 0 ? undefined : NEVER;

// ── what is written down with it ──────────────────────────────────────────

/** The state of a row that can be claimed. */
export type Ready = "ready" & { readonly [proof]: "ready" };
export const ready = (_: TryEnded | NeverOut | Guarded): Ready =>
  "ready" as Ready;

/** A result as the row has it. */
export interface Noted {
  state: "known";
  result: string & { readonly [proof]: "noted" };
  known_at: string;
  /** Not until the post says it. */
  noted: boolean;
}
export function noted(result: Exclude<Known, NotOut>): Noted;
export function noted(result: NotOut, by: TryEnded): Noted;
export function noted(result: Known): Noted {
  return {
    state: "known",
    result: JSON.stringify(result) as Noted["result"],
    ...{ known_at: new Date().toISOString(), noted: false },
  };
}
