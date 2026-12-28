/**
 * A page of Masthead without any screen: what `docs/page-api.md` says, in code.
 * It keeps its copy with `mastheadRoom`, signs what the person does, and ends an
 * action only once the copy holds it. `scripts/test-engine/page.real.ts` lets two
 * of them work on one post, on a real Switchboard.
 */
import type { Action } from "document-model";
import {
  afterFailure,
  isUnanswered,
  withAnswer,
  type PageCopy,
  type PagePost,
  type PageStatus,
  type RoomAnswer,
} from "../../lib/page-copy.js";

/** Who works on it, and with which key. In Connect, Renown has both. */
export interface Desk {
  address: string;
  token: () => Promise<string>;
  /** Signs each action for this document and its branch `main`. */
  sign: (documentId: string, actions: Action[]) => Promise<Action[]>;
}

/** The API's no. `code` says what to do: see the table in the docs. */
export class Refused extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly more: Record<string, unknown>,
  ) {
    super(message);
  }
}

/** What a post is like after a change. */
export interface Change {
  postId: string;
  revision: number;
  madeOn: number;
  contentRevision: number;
  status: string;
}

/** What somebody had before them: what of it counts depends on the change. */
export interface Seen {
  expectedRevision?: number;
  seenReviews?: number;
  seenPlaces?: { channelId: string; delayMinutes?: number; at?: string }[];
  seenBrief?: string;
}

/** An action as it is to be done, before it has its date. */
export type Undated = Pick<Action, "type" | "input">;

const AI_USE = "model mayKeep privacy problem";
export const ROOM = `
  query Room($driveId: String!, $since: String, $from: DateTime) {
    mastheadRoom(driveId: $driveId, since: $since, from: $from) {
      mark isAll time from
      me { id name role }
      publication {
        id revision state
        rules { requiredApprovals allowSelfApproval reviewers }
      }
      around {
        ai {
          key missing ownKeyMissing
          text { ${AI_USE} } image { ${AI_USE} } video { ${AI_USE} }
          videosLostOnNewKey videosLostOnKeyRemoval
        }
        workflowsMissing workflowsNearby driveAddress blogAddress warning
      }
      posts {
        id revision changedAt state approved authors changedBy outside
        mayBeOut { channelId state at url }
      }
      gone
      here { postId personId isWriting }
    }
  }`;
export const SEND = `
  mutation Send(
    $postId: OID! $actions: [JSONObject!]!
    $expectedRevision: Int $seenReviews: Int
    $seenPlaces: [MastheadSeenPlaceInput!] $seenBrief: String
  ) {
    mastheadSend(
      postId: $postId actions: $actions
      expectedRevision: $expectedRevision seenReviews: $seenReviews
      seenPlaces: $seenPlaces seenBrief: $seenBrief
    ) { postId revision madeOn contentRevision status }
  }`;

/** So far behind the estimate of the server's clock an action is dated. */
const BEHIND = 250;
/** Longer than that nobody waits for a clock that was put back. */
const PATIENCE = 2000;

/** So long an action without an answer is sent again, and so often. */
const MINUTE = 60_000;
const AGAIN = 1000;

/** Before all posts, for a copy in which nothing was missing. */
const BEGINNING = new Date(0).toISOString();

const codeOf = (error: unknown) =>
  error instanceof Refused ? error.code : null;

const sleep = (ms: number) =>
  new Promise<void>((go) => {
    setTimeout(go, ms);
  });

export class Page {
  copy: PageCopy | null = null;
  status: PageStatus = "loading";
  online = true;
  /** The server's clock minus this one's. */
  offset = 0;
  private asking: Promise<unknown> = Promise.resolve();
  /** How far back its copy went before a restart, until it does again. */
  private goal?: string;

  constructor(
    private readonly server: string,
    private readonly driveId: string,
    readonly desk: Desk,
  ) {}

  get by() {
    return { id: this.desk.address };
  }

  post(postId: string): PagePost {
    const post = this.copy?.posts.get(postId);
    if (!post) throw new Error("This post isn't in the copy");
    return post;
  }

  /** Calls one field of the API, and gives what it gives. */
  async call<T>(query: string, variables: object = {}): Promise<T> {
    const response = await fetch(`${this.server}/graphql/masthead-api`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${await this.desk.token()}`,
      },
      body: JSON.stringify({
        query,
        variables: { driveId: this.driveId, ...variables },
      }),
    });
    const { data, errors } = (await response.json()) as {
      data?: Record<string, T> | null;
      errors?: { message: string; extensions?: Record<string, unknown> }[];
    };
    // Something else has answered, or a 401 that says nothing of the person.
    if (!data && !errors) throw new Error("This isn't Masthead's answer");
    const error = errors?.at(0);
    if (error) {
      const { code = "FAILED", ...more } = error.extensions ?? {};
      throw new Refused(error.message, String(code), more);
    }
    return Object.values(data ?? {})[0];
  }

  /**
   * Asks for what has changed, and puts it in. One question at a time: whoever
   * asks while another is on its way comes after it, so that the answer has what
   * the server has said until now.
   */
  ask(from?: string): Promise<PageCopy> {
    const next = this.asking.then(async () => {
      let copy = await this.askOnce(from ?? this.goal);
      // After a restart, older posts come in parts again.
      while (this.goal) copy = await this.askOnce(this.goal);
      return copy;
    });
    this.asking = next.catch(() => undefined);
    return next;
  }

  private async askOnce(from?: string): Promise<PageCopy> {
    const sent = Date.now();
    const answer = await this.call<RoomAnswer>(ROOM, {
      ...{ since: this.copy?.mark, from },
    }).catch((error: unknown) => {
      const isReady = this.status === "ready";
      Object.assign(this, afterFailure(codeOf(error), isReady));
      throw error;
    });
    // Half of the way there and back is as good as one can tell.
    this.offset = Date.parse(answer.time) - (sent + Date.now()) / 2;
    if (answer.isAll && this.copy) this.goal ??= this.copy.from ?? BEGINNING;
    if (!answer.from || (this.goal && answer.from <= this.goal)) {
      this.goal = undefined;
    }
    this.copy = withAnswer(this.copy, answer);
    [this.status, this.online] = ["ready", true];
    return this.copy;
  }

  /** Does something with a call, and ends once the copy holds it. */
  async run<T>(query: string, variables: object = {}): Promise<T> {
    const value = await this.call<T>(query, variables);
    await this.patiently(() => this.ask());
    return value;
  }

  /** Tries for a minute while nobody answers. Only for what counts once. */
  private async patiently<T>(task: () => Promise<T>): Promise<T> {
    for (const until = Date.now() + MINUTE; ;) {
      try {
        return await task();
      } catch (error) {
        if (!isUnanswered(codeOf(error)) || Date.now() >= until) throw error;
        this.online = false;
        await sleep(AGAIN);
      }
    }
  }

  /**
   * Signs what the person does to a post, and sends it. The steps are what the
   * person meant, with the words and the hash that they had before them: signed
   * again, only the dates are others.
   */
  async send(
    postId: string,
    steps: readonly Undated[],
    seen: Seen = {},
  ): Promise<Change> {
    const last = Date.parse(this.post(postId).changedAt);
    let first = Math.max(Date.now() + this.offset - BEHIND, last + 1);
    for (let tries = 1; ; tries++) {
      const actions = await this.desk.sign(postId, dated(steps, first));
      try {
        const variables = { postId, actions, ...seen };
        return await this.patiently(() => this.run<Change>(SEND, variables));
      } catch (error) {
        const isLate = error instanceof Refused && error.code === "CLOCK";
        if (!isLate || tries === 5) throw error;
        const time = Date.parse(String(error.more.time));
        const after = Date.parse(String(error.more.after));
        this.offset = time - Date.now();
        // The server's clock was put back. The message says until when.
        if (after - time > PATIENCE) throw error;
        if (after > time) await sleep(after - time);
        first = Math.max(time - BEHIND, after + 1);
      }
    }
  }
}

/** Each a millisecond after the one before, the same date in both places. */
function dated(steps: readonly Undated[], first: number): Action[] {
  return steps.map(({ type, input }, index) => {
    const at = new Date(first + index).toISOString();
    return {
      ...{ id: crypto.randomUUID(), type, scope: "global" },
      ...{ timestampUtcMs: at, input: { ...(input as object), at } },
    };
  });
}
