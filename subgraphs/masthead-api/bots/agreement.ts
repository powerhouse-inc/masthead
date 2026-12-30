/**
 * The contract shared by apps on this Switchboard so that a bot in another app
 * (such as Power Chat) can read and propose changes here. Neither package
 * imports the other, so Masthead keeps its own copies of the shapes.
 */

import type { Action } from "document-model";

export type Values = Record<string, unknown>;

/** A query or mutation as the owner or signing member. Rejects on any error. */
export type Call = (
  /** A subgraph by its name; null for the reactor's own. */
  subgraph: string | null,
  query: string,
  variables?: Values,
) => Promise<Values>;

export type BotContext = {
  driveId: string;
  /** The document types an admin opened to the bot; null for all. */
  types: readonly string[] | null;
  /**
   * The bot's owner first, then everybody else who will read the answer:
   * lowercase addresses, and an unknown id for anyone without one.
   */
  readers: readonly string[];
  now: number;
  signal: AbortSignal;
  ask: Call;
  /** What the chat calls these people, by lowercase address. */
  names(addresses: readonly string[]): Promise<ReadonlyMap<string, string>>;
  /** Kept for one question about one drive. */
  memory: Map<string, unknown>;
};

/** Whole actions, without context until the member signs in their browser. */
export type ToSign = { documentId: string; actions: Action[] };

export type ChangeContext = BotContext & {
  change: Call;
  signed?: {
    /** The lower-case address of the member who said yes. */
    by: string;
    documents: ToSign[];
    /** In that member’s name. */
    send: Call;
  };
  /** Names, not addresses. */
  by: { bot: string; owner: string; asker: string; decided: string };
  /** The same however often one change is carried out. */
  changeId: string;
};

/** `documents` are all that the text names, by their real ids. */
export type Answer = {
  text: string;
  documents: { id: string; title: string }[];
};

export type Done = Answer & {
  links?: { label: string; at: string }[];
};

export type BotTool = {
  name: string;
  description: string;
  parameters: object;
  reads: true;
  run(args: Values, ctx: BotContext): Promise<Answer>;
};

export type CardLine = { label: string; before?: string; after: string };

/** What a change would do; it is what people say yes to on the card. */
export type Plan = {
  title: string;
  lines: CardLine[];
  /** Every document it changes, and the drive when it adds one. */
  touches: string[];
  /** How those are now: while it stays the same, so does the plan. */
  basis: string;
  todo: unknown;
};

export type BotChange = {
  name: string;
  label: string;
  about: string;
  description: string;
  parameters: object;
  /** Can't be undone, or something could go out earlier or to more places. */
  careful: boolean;
  plan(args: Values, ctx: BotContext): Promise<Plan>;
  /** Reads only. Prepare the actions for the member who says yes. */
  sign?(todo: unknown, by: string, ctx: BotContext): Promise<ToSign[]>;
  run(todo: unknown, ctx: ChangeContext): Promise<Done>;
  /** Whether somebody may do this, by Masthead's roles. */
  may?(who: string, todo: unknown, ctx: BotContext): Promise<boolean>;
};

export type StoredRecord = {
  id: string;
  type: string;
  name: string;
  state: unknown;
};

export type Offer = {
  version: 1;
  editors: string[];
  types: string[];
  name: string;
  about: string;
  instructions: string;
  tools: BotTool[];
  changes: BotChange[];
  clean(
    records: readonly StoredRecord[],
    ctx: BotContext,
  ): Promise<Pick<StoredRecord, "id" | "name" | "state">[]>;
};

export const REGISTRY = Symbol.for("powerhouse.assistants");
export const PACKAGE = "@froid1911/masthead";

export function leaveOffer(from: string, offer: Offer): void {
  const shared = globalThis as Record<symbol, unknown>;
  const registry = (shared[REGISTRY] ??= new Map()) as Map<string, Offer>;
  registry.set(from, offer);
}

/**
 * A reason in plain words for people. Power Chat only repeats a plain `Error`
 * (by its constructor name), so this keeps the name `"Error"`.
 */
export class Refusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Error";
  }
}

/** For a signed change: refused as a whole when a card can't show it all. */
export function cardLines(lines: CardLine[]): CardLine[] {
  const most = 20_000;
  if (lines.length > 30) {
    throw new Refusal("A card can show 30 changes. Split them up.");
  }
  if (
    lines.some(
      ({ before = "", after }) => before.length > most || after.length > most,
    )
  ) {
    throw new Refusal(
      `This is too long to show on a card. Shorten it to ${most.toLocaleString("en")} characters or make the change in Masthead.`,
    );
  }
  return lines;
}
