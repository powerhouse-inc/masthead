/**
 * A newsroom for the tests of the publisher, on the Switchboard in memory of
 * `../testing.ts`, with an engine that knows what has really arrived:
 *
 *     const world = await createWorld();
 *     const postId = await world.post({ to: [[world.x, "POST"]] });
 *     world.engine.say = () => ({ kind: "sent" });
 *     await world.at("09:00", postId);
 *     world.engine.arrived;
 */
import type { Action, GlobalStateOf, PHDocument } from "document-model";
import { fingerprint } from "../../../document-models/post/fingerprint.js";
import { Post } from "../../../document-models/post/index.js";
import { Publication } from "../../../document-models/publication/index.js";
import type { PublishInput } from "../../../integrations/types.js";
import { rulesOf } from "../../../lib/publication.js";
import type { SendResult } from "../engine/results.js";
import { AskLater } from "../engine/runtime.js";
import { switchboard } from "../permissions/switchboard.js";
import { createNewsroom, PEOPLE, testDatabase } from "../testing.js";
import type { BlogArticle, BlogPlace } from "./blog.js";
import { createCopier, wantForReview } from "./images.js";
import { relationalLedger, type FileRow } from "./ledger.js";
import { createPublisher, type PublisherParts } from "./publisher.js";
import { publishingTables } from "./tables.js";

type PostState = GlobalStateOf<typeof Post>;

export interface Try {
  channelId: string;
  deliveryId: string;
  input: Omit<PublishInput, "deliveryId">;
}

const EARLIER = {
  ...{ kind: "unclear" as const, reason: "An earlier try may have gone out." },
};

/** What a try comes to: whether it arrives, and what the engine says of it. */
export interface Fate {
  arrives: boolean;
  says: SendResult | "ask later";
}

export const SENT: Fate = {
  arrives: true,
  says: { kind: "sent", url: "https://social.example/1" },
};
export const NOT_SENT: Fate = {
  arrives: false,
  says: { kind: "not-sent", reason: "Nothing was sent. The engine was busy." },
};
export const REFUSED: Fate = {
  arrives: false,
  says: { kind: "refused", reason: "The text is too long." },
};
export const limited = (seconds: number): Fate => ({
  arrives: false,
  says: {
    ...{ kind: "refused", reason: "Too many posts." },
    retryAfterMs: seconds * 1000,
  },
});
export const unclear = (arrives: boolean): Fate => ({
  arrives,
  says: { kind: "unclear", reason: "The channel didn't answer." },
});
export const askLater = (arrives: boolean): Fate => ({
  arrives,
  says: "ask later",
});

interface Run {
  deliveryId: string;
  says: SendResult;
  isRepeat: boolean;
}

/** As the engine's journal has it: with the time at which the channel answered. */
export const answeredNow = (says: SendResult): SendResult =>
  says.kind === "running" || says.kind === "not-sent"
    ? says
    : { at: new Date().toISOString(), ...says };

/**
 * Answers as the bridge promises, see "What the publisher has to know" in
 * `docs/engine-notes.md`. Its journal survives the end of a process.
 */
export class FakeEngine {
  isOn = true;
  /** What comes of the next try. */
  fate: (one: Try) => Fate | Promise<Fate> = () => SENT;
  /** Resolves once it is a post's turn on its channel. */
  turn: () => Promise<void> = () => Promise.resolve();
  /** By channel. None for a name that can't be told. */
  readonly accounts = new Map<string, string>();
  /** By channel: another one after each new connection. */
  readonly connections = new Map<string, string>();
  /** Every call of `send`. */
  readonly tries: Try[] = [];
  /** What is really out there. */
  readonly arrived: Try[] = [];
  checks = 0;
  /** What a check of the connection finds. */
  onCheck: (channelId: string) => void = () => {};
  private readonly runs: Run[] = [];
  /** Deliveries that have called `send`, as the bridge notes them. */
  private readonly noted = new Set<string>();

  readonly available = () =>
    Promise.resolve(
      this.isOn
        ? { ok: true as const }
        : { ok: false as const, reason: "Workflows aren't running." },
    );
  readonly accountOf = (channelId: string) =>
    Promise.resolve(this.accounts.get(channelId));
  readonly check = (channelId: string) => {
    this.checks++;
    this.onCheck(channelId);
    return Promise.resolve({ ok: true });
  };

  readonly send = async (
    channelId: string,
    deliveryId: string,
    input: Omit<PublishInput, "deliveryId">,
    stop?: () => Promise<string | undefined>,
  ): Promise<SendResult> => {
    this.noted.add(deliveryId);
    if (!this.isOn) throw new AskLater("off");
    const isRepeat = input.repeat ?? false;
    const known = this.known(deliveryId);
    if (
      known &&
      (known.kind === "sent" ||
        known.kind === "running" ||
        (known.kind !== "not-sent" && !isRepeat))
    ) {
      return known;
    }
    // The worst moment: it has looked for earlier runs already.
    await this.turn();
    const reason = await stop?.();
    if (reason !== undefined) return { kind: "not-sent", reason };
    const one: Try = { channelId, deliveryId, input: structuredClone(input) };
    this.tries.push(one);
    const run: Run = { deliveryId, isRepeat, says: { kind: "running" } };
    this.runs.unshift(run);
    const { arrives, says } = await this.fate(one);
    if (arrives) this.arrived.push(one);
    if (says === "ask later") {
      run.says = arrives
        ? answeredNow({ kind: "sent", url: "https://social.example/late" })
        : { kind: "unclear", reason: "The Switchboard stopped." };
      throw new AskLater("nobody can say");
    }
    run.says = answeredNow(says);
    return this.known(deliveryId)!;
  };

  readonly outcome = (
    _channelId: string,
    deliveryId: string,
  ): Promise<SendResult> => {
    if (!this.isOn) return Promise.reject(new AskLater("off"));
    const never: SendResult = this.noted.has(deliveryId)
      ? { kind: "not-sent", reason: "Nothing was sent. It never began." }
      : { kind: "unclear", reason: "Nobody has seen this delivery." };
    return Promise.resolve(this.known(deliveryId) ?? never);
  };

  /** The process is gone: what was running broke off, and nobody knows. */
  crash(): void {
    for (const run of this.runs) {
      if (run.says.kind === "running") {
        const reason = "The Switchboard stopped.";
        run.says = answeredNow({ kind: "unclear", reason });
      }
    }
  }

  private known(deliveryId: string): SendResult | undefined {
    const all = this.runs.filter((run) => run.deliveryId === deliveryId);
    const of = (kind: SendResult["kind"]) =>
      all.find(({ says }) => says.kind === kind)?.says;
    const known = of("sent") ?? of("running");
    if (known) return known;
    const unclear = of("unclear");
    const isUnsure = unclear || all.at(-1)?.isRepeat;
    const newest = all.at(0)?.says;
    return newest && isUnsure && newest.kind !== "unclear"
      ? { ...unclear, ...EARLIER }
      : newest;
  }
}

/** A blog whose articles answer as soon as they are asked for. */
export class FakeBlog implements BlogPlace {
  says: (article: BlogArticle) => SendResult = ({ copy }) => ({
    kind: "sent",
    url: `https://daily.example/${copy.facts.slug}`,
  });
  readonly asked: BlogArticle[] = [];
  readonly publish = (article: BlogArticle) => {
    this.asked.push(article);
    return Promise.resolve(this.says(article));
  };
}

export type Place = readonly [
  channelId: string,
  role: "MAIN" | "TEASER" | "COPY" | "POST",
  more?: { text?: string; delayMinutes?: number },
];

/** Monday, 5 January 2099. In Berlin it is an hour later than here. */
export const day = (time: string) => `2099-01-05T${time}:00.000Z`;

export type World = Awaited<ReturnType<typeof createWorld>>;

export async function createWorld() {
  const { api, driveId } = await createNewsroom({
    relationalDb: testDatabase,
  });
  const { admin, editor, author } = PEOPLE;
  const publicationId = api.documents("masthead/publication", driveId)[0].header
    .id;

  /** A channel that is connected. */
  async function channel(moduleId: string, address?: string): Promise<string> {
    const args = { driveId, moduleId, name: `My ${moduleId}`, address };
    const id = await api.run<string>("mastheadAddChannel", args, admin);
    if (!address) await connect(id, `@${moduleId}`);
    return id;
  }
  const connect = (
    id: string,
    accountLabel?: string,
    state: "CONNECTED" | "NEEDS_RECONNECT" = "CONNECTED",
  ) =>
    api.write(
      publicationId,
      Publication.actions.setChannelConnection({ id, state, accountLabel }),
    );
  const enable = (id: string, enabled: boolean) =>
    api.write(
      publicationId,
      Publication.actions.setChannelEnabled({ id, enabled }),
    );

  const stateOf = (postId: string): PostState => {
    const post = api
      .documents("masthead/post")
      .find(({ header }) => header.id === postId);
    if (!Post.utils.isDocumentOfType(post)) throw new Error("no such post");
    return post.state.global;
  };
  const deliveryOf = (postId: string, channelId: string) => {
    const found = stateOf(postId).deliveries.find(
      (one) => one.channelId === channelId,
    );
    if (!found) throw new Error("no such delivery");
    return found;
  };

  const rulesNow = () => {
    const rules = rulesOf(api.publication(driveId));
    return { ...rules, reviewers: [...rules.reviewers] };
  };
  const now = () => new Date().toISOString();

  /** `at` is when the person has pressed the button. */
  const approve = (postId: string, by: string = editor, at = now()) =>
    api.write(
      postId,
      Post.actions.review({
        ...{ id: crypto.randomUUID(), verdict: "APPROVE", rules: rulesNow() },
        contentHash: fingerprint(stateOf(postId)),
        ...{ by: { id: by }, at },
      }),
    );

  let count = 0;
  /** A post by the author, approved by the editor, for 09:00. */
  async function post({
    to,
    slotAt = day("09:00"),
    isApproved = true,
    hasCopies = true,
    steps = [],
    ...content
  }: {
    to: readonly Place[];
    slotAt?: string | null;
    isApproved?: boolean;
    /** Whether its images from other servers are copied. */
    hasCopies?: boolean;
    steps?: Action[];
    title?: string;
    body?: string;
    slug?: string;
  }): Promise<string> {
    const { postId } = await api.run<{ postId: string }>(
      "mastheadCreatePost",
      {
        ...{ driveId, origin: crypto.randomUUID(), title: "News" },
        status: "DRAFT",
      },
      author,
    );
    const who = { by: { id: author }, at: now() };
    await api.write(
      postId,
      Post.actions.editContent({
        ...{ title: "News", body: "Some news.", slug: `news-${++count}` },
        ...{ ...content, ...who },
      }),
      ...steps,
      Post.actions.setDestinations({
        destinations: to.map(([channelId, role, more]) => ({
          ...{ channelId, role, delayMinutes: 0 },
          text: role === "TEASER" ? "Read {link}" : undefined,
          ...more,
        })),
        ...who,
      }),
      Post.actions.submit(who),
    );
    if (hasCopies) await copyImages(postId);
    if (isApproved) await approve(postId);
    if (slotAt) await schedule(postId, slotAt);
    return postId;
  }
  const schedule = (postId: string, slotAt: string) =>
    api.write(
      postId,
      Post.actions.schedule({ slotAt, by: { id: editor }, at: now() }),
    );

  const engine = new FakeEngine();
  const blog = new FakeBlog();
  const history = vi.fn<PublisherParts["checkHistory"]>(() =>
    Promise.resolve({ ok: true }),
  );
  const ledger = relationalLedger(() => publishingTables(testDatabase));
  const file = (
    postId: string,
    source: string,
    rest: Partial<FileRow> = {},
  ) => ({
    ...{ name: `${crypto.randomUUID()}.png`, post_id: postId, source },
    ...{ mime_type: "image/png", bytes: 3, width: 1, height: 1 },
    ...{ data: "AAAA", problem: null, at: now(), ...rest },
  });
  /** What another server shows at an address right now, or an error. */
  const showing = {
    at: (address: string): string | Error => `the image at ${address}`,
  };
  const copier = createCopier({
    ledger,
    fetchImage: (address) => {
      const data = showing.at(address);
      if (data instanceof Error) return Promise.reject(data);
      const { post_id: _, source: __, at: ___, ...fetched } = file("", "");
      const bytes = Buffer.byteLength(data, "base64");
      return Promise.resolve({ ...fetched, data, bytes });
    },
    sleep: () => Promise.resolve(),
  });
  /** As the door has them copied for a post in review. */
  async function copyImages(postId: string): Promise<void> {
    const publication = api.publication(driveId);
    await wantForReview(ledger, postId, stateOf(postId), publication);
    await copier.copy(postId);
  }

  const parts: PublisherParts = {
    ...{ ledger, engine, blog: () => blog, checkHistory: history },
    connectionOf: (id) => Promise.resolve(engine.connections.get(id)),
    mediaBase: () => "https://switchboard.example/media",
    getFile: vi.fn<PublisherParts["getFile"]>(({ source }, postId) =>
      Promise.resolve(file(postId, source)),
    ),
    addressTakenBy: vi.fn<PublisherParts["addressTakenBy"]>(() =>
      Promise.resolve(undefined),
    ),
    settleSwap: vi.fn<PublisherParts["settleSwap"]>(() =>
      Promise.resolve(undefined),
    ),
    sleep: () => Promise.resolve(),
  };
  /** Sets the clock to a time of the day, or puts it forward by minutes. */
  const clock = (time: string | number) =>
    vi.setSystemTime(
      typeof time === "string" ? day(time) : Date.now() + time * 60_000,
    );

  const world = {
    ...{
      api,
      driveId,
      publicationId,
      channel,
      connect,
      enable,
    },
    ...{ stateOf, deliveryOf, approve, post, schedule, rulesNow, file, clock },
    ...{ engine, blog, history, ledger, parts },
    ...{ showing, copier, copyImages },
    publisher: createPublisher(parts),
    /** Sets the clock, looks at the post, and waits until nothing is going. */
    async at(time: string | number, postId: string): Promise<number | null> {
      clock(time);
      const next = await world.publisher.look(postId);
      await world.publisher.idle();
      return next;
    },
    /** The process is killed, whatever it was doing, and another one starts. */
    restart(): void {
      engine.crash();
      const lines = (globalThis as Record<symbol, unknown>)[
        Symbol.for("masthead.lines")
      ] as Map<string, unknown>;
      lines.clear();
      world.publisher = createPublisher(parts);
    },
    /** A person's word on a delivery, as the API writes it. */
    async says(
      postId: string,
      channelId: string,
      status: "QUEUED" | "SKIPPED" | "SENT",
      url?: string,
    ) {
      const rows = await ledger.rowsOf(postId);
      const row = rows.find(({ channel_id }) => channel_id === channelId);
      if (row && status === "QUEUED")
        await ledger.change(row, { due_at: now(), word_at: now() });
      await api.write(
        postId,
        Post.actions.recordDelivery({
          ...{ channelId, status, url, by: { id: editor }, at: now() },
          attempts: deliveryOf(postId, channelId).attempts,
        }),
      );
    },
    unfinished: async () =>
      (await ledger.unfinished()).map(({ post_id }) => post_id),
    row: async (postId: string, channelId: string) => {
      const rows = await ledger.rowsOf(postId);
      return rows.find(({ channel_id }) => channel_id === channelId)!;
    },
  };
  return world;
}

/**
 * What the reactor shows of a document while it reads its documents in again:
 * nothing, or `older`, an earlier state. Until the function that comes back is
 * called.
 */
export function unsettledRead(id: string, older?: PHDocument): () => void {
  const { read } = switchboard().client;
  const real = read.getMany.bind(read) as (
    ...args: unknown[]
  ) => Promise<PHDocument[]>;
  const spy = vi
    .spyOn(read, "getMany")
    .mockImplementation((async (...args: unknown[]) =>
      (await real(...args)).flatMap((one) =>
        one.header.id === id ? (older ?? []) : one,
      )) as never);
  return () => spy.mockRestore();
}
