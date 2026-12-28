/**
 * The newsroom in memory, for development and tests. The documents' reducers
 * and `lib/` decide what is allowed, as they do behind the API. Nothing that
 * ships may import this file; `imports.test.ts` sees to that.
 */
import type { Action } from "document-model";
import type { ReviewRules } from "../../../document-models/post/approval.js";
import { Publication } from "../../../document-models/publication/index.js";
import type { IntegrationModule } from "../../../integrations/types.js";
import type { ChannelOf } from "../../../lib/compose.js";
import type { ModuleOf } from "../../../lib/deliveries.js";
import { slotTimes } from "../../../lib/slots.js";
import { createAiServer, memoryAi, type SampleAi } from "./memory-ai.js";
import type { SampleIdea } from "./memory-suggestions.js";
import {
  answer,
  fail,
  reviewActions,
  writingActions,
} from "./memory-actions.js";
import { deliveryActions, planActions } from "./memory-plan.js";
import {
  applied,
  asDoc,
  emptyPost,
  played,
  type PublicationDocument,
  type PostStep,
  type StoredPost,
} from "./memory-posts.js";
import { createNotes } from "./memory-known.js";
import { createCopies } from "./memory-outside.js";
import { createSite } from "./memory-site.js";
import { finishSends, lookForDue } from "./memory-scheduler.js";
import { channelSteps, type Broken } from "./memory-channels.js";
import { publicationActions } from "./memory-settings.js";
import type {
  Actions,
  Answer,
  Answering,
  Channel,
  ConnectForm,
  HeldPost,
  Me,
  Newsroom,
  PostDoc,
  Presence,
  PublicationState,
  Ready,
} from "./newsroom.js";
import { refusalOf } from "./refusals.js";
import { rulesOf } from "./standing.js";

export interface MemoryOptions {
  publication: PublicationDocument;
  posts: readonly StoredPost[];
  /** The id of the member who is at the desk. */
  me: string;
  modules: readonly IntegrationModule[];
  /** The newsroom's clock minus this device's, in milliseconds. */
  offset?: number;
  /** How long the pretended server takes to answer, in milliseconds. */
  delay?: number;
  /** What the pretended AI finds, a few at a time. */
  ideas?: readonly (readonly SampleIdea[])[];
  /** Addresses of the images that the posts come with, by their `ref`. */
  images?: ReadonlyMap<string, string>;
  /** What connecting takes, by module. */
  forms?: Readonly<Record<string, ConnectForm>>;
  /** The models on offer and what was spent. */
  ai?: SampleAi;
  /** Where the pretended services let people sign in. */
  signInPage?: string;
  /** Addresses that blogs of other publications had before. */
  usedBefore?: readonly string[];
}

export type Fate = "sent" | "refused" | "unclear";

/** What the files beside this one work with. */
export interface Memory {
  me(): Me;
  /** Does it as this person, whoever is at the desk by now. */
  as<T>(personId: string, task: () => T): T;
  now(): number;
  iso(): string;
  wait(): Promise<void>;
  isOnline(): boolean;
  publication(): { id: string; driveId: string; state: PublicationState };
  rules(): ReviewRules;
  moduleOf: ModuleOf;
  /** One of the integrations, by its own id. */
  module(moduleId: string): IntegrationModule | undefined;
  channelState: ChannelOf;
  channel(channelId: string): Channel | undefined;
  /** Whether the weekly slot really falls on this time. */
  hasSlotAt(slotId: string, at: Date): boolean;
  posts(): readonly PostDoc[];
  post(postId: string): PostDoc;
  create(...steps: Action[]): string;
  save(postId: string, update: (stored: StoredPost) => StoredPost): PostDoc;
  changePublication(...steps: Action[]): void;
  /** The posts that were made with an origin, by it. */
  origins: Map<string, { postId: string; madeOn: number }>;
  /** Whether what was done just now is done, and nobody hears of it. */
  losesAnswer(): boolean;
  /** The publication as these would leave it. Throws if it refuses one. */
  tried(...steps: Action[]): PublicationState;
  /** Changes it and posts together. If one refuses, nothing is changed. */
  commit(
    steps: readonly Action[],
    onPosts: readonly { postId: string; step: PostStep }[],
  ): void;
  keepFile(ref: string, file: File): void;
  ideas(): readonly SampleIdea[];
  /** False while whoever runs the server has stopped publishing. */
  isPublishing(): boolean;
  /** Whether a channel says no this once, for a reason nobody could know. */
  isRefusing(channelId: string): boolean;
  /** What comes of a send, unless the channel is in the way. */
  fate(): Fate;
  /** Notes what has arrived at a channel. */
  arrive(channelId: string, text: string): void;
  /** Has an outside image copied again. False if the post doesn't show it. */
  copyAgain(postId: string, url: string): boolean;
  /** Whether an earlier send to this channel can still arrive. */
  isStillWaiting(channelId: string): boolean;
  /** Notes that the post may be there, whatever becomes of its places. */
  noteUnclear(postId: string, channelId: string, at: string): void;
  /** Where nobody knows of a send in an earlier round. */
  unclearBefore(postId: string): string[];
  /** The posts that aren't sent although they are due. */
  held(): readonly HeldPost[];
  publicAddressMissing(): string | null;
  /** Whether another publication's blog was there before. */
  wasUsed(slug: string): boolean;
  site: ReturnType<typeof createSite>;
  fileAddress(ref: string): string | undefined;
  /** Why channels with a service behind them don't work, or null. */
  workflowsMissing(): string | null;
  signInPage(channelId: string): string;
}

/** What is the same for whoever asks. */
export type Server = Omit<Memory, "me" | "as" | "isOnline" | "losesAnswer">;

export interface MemoryNewsroom extends Newsroom {
  snapshot(): Ready;
  /** Another person at a desk of their own, in the same newsroom. */
  deskOf(memberId: string): MemoryNewsroom;
  /** Lets time pass by itself. Ends with the returned function. */
  start(): () => void;
  /** Does all that the server does in its next few seconds. */
  tick(): void;
  /** Sets the clock ahead. */
  skip(milliseconds: number): void;
  become(memberId: string): void;
  setOnline(online: boolean): void;
  setAi(hasAi: boolean): void;
  /** The next action is done, but its answer gets lost on the way. */
  loseNextAnswer(): void;
  setWorkflows(areOn: boolean): void;
  /** This channel refuses the next post that it gets. */
  refuseNext(channelId: string): void;
  /** What comes of every send from now on. */
  setFate(fate: Fate): void;
  arrived(): { channelId: string; text: string }[];
  /** Lets the last send to a channel hang, or ends it. */
  setWaiting(channelId: string, isWaiting: boolean): void;
  /** Lets nobody know what became of a send in an earlier round. */
  setMayBeOut(postId: string, channelId: string): void;
  /** What the server says of posts that it can't send, for admins. */
  setHeld(held: readonly HeldPost[]): void;
  /** Whether others can reach the pretended Switchboard. */
  setPublic(isPublic: boolean): void;
  /** Stops all publishing, or goes on with it, as whoever runs the server can. */
  setPublishing(isOn: boolean): void;
  /** The person has signed in on the page of a pretended service. */
  finishSignIn(channelId: string): void;
  /** Breaks a channel's connection. */
  breakChannel(channelId: string, what: Broken): void;
}

/** What an action broke on is for developers, and people get an answer. */
function neverThrowing(actions: Actions): Actions {
  const broken = (error: unknown): Answer<never> => {
    console.error(error);
    return { ok: false, error: refusalOf({ code: "FAILED" }) };
  };
  type Act = (...input: unknown[]) => Answering<unknown>;
  const safe = (act: Act): Act => {
    return async (...input) => {
      try {
        return await act(...input);
      } catch (error) {
        return broken(error);
      }
    };
  };
  return Object.fromEntries(
    Object.entries(actions).map(([name, act]) => [name, safe(act as Act)]),
  ) as unknown as Actions;
}

const NO_WORKFLOWS =
  "Workflows are switched off on this Switchboard, and they are what sends posts to other services. Ask whoever runs it to switch them on.";

const NOT_PUBLIC =
  "This Switchboard has no public https address. Links to the blog lead nowhere, teasers of blog posts don’t go out, and channels can’t load images. Whoever runs it has to set PUBLIC_URL to its public address, and restart it.";

/** So often the real server looks for what is due. */
const LOOK = 15_000;
/** So often the pretended channels answer. */
const BEAT = 250;

export function createMemoryNewsroom(options: MemoryOptions): MemoryNewsroom {
  let { publication, offset = 0 } = options;
  const { modules, delay = 0, ideas = [], forms = {} } = options;
  const { signInPage = "https://sign-in.example" } = options;
  const files = new Map(options.images);
  // The server's clock doesn't care what somebody does to this device's.
  let start = Date.now() + offset - performance.now();
  const stored = new Map(
    options.posts.map((post) => [post.document.header.id, post]),
  );
  let workflows = true;
  let publishing = true;
  const refusing = new Set<string>();
  const waiting = new Set<string>();
  let fate: Fate = "sent";
  const arrived: { channelId: string; text: string }[] = [];
  const usedBefore = new Set(options.usedBefore);
  let held: readonly HeldPost[] = [];
  let isPublic = true;
  let asked = 0;
  /** Goes up with every change, so each desk knows if its snapshot is old. */
  let version = 0;
  const listeners = new Set<() => void>();
  const changed = () => {
    version++;
    for (const listener of listeners) listener();
  };
  /** Which post each desk has open. */
  const open = new Map<object, Presence>();

  const state = () => publication.state.global;
  const channel = (id: string) =>
    state().channels.find((candidate) => candidate.id === id);
  const find = (postId: string) => {
    const post = stored.get(postId);
    if (!post) {
      throw fail("REFUSED", "This post isn’t there any more. Reload the page.");
    }
    return post;
  };

  const after = (steps: readonly Action[]) =>
    steps.reduce(
      (document, step) => applied(Publication.reducer, document, step),
      publication,
    );

  const copies = createCopies(() => shared.now());
  const notes = createNotes();
  const docOf = (one: StoredPost) => notes.with(copies.with(asDoc(one)));
  /** Looks if a copy is there by now, which nobody has done anything for. */
  let copied = "";
  function lookAtCopies() {
    const says = JSON.stringify(shared.posts().map(({ outside }) => outside));
    if (says !== copied) changed();
    copied = says;
  }

  const shared: Server = {
    now: () => Math.round(start + performance.now()),
    iso: () => new Date(shared.now()).toISOString(),
    wait: () => new Promise((resolve) => setTimeout(resolve, delay)),
    publication: () => ({
      id: publication.header.id,
      driveId: "drive",
      state: state(),
    }),
    rules: () => rulesOf(state()),
    moduleOf: (channelId) =>
      modules.find(({ id }) => id === channel(channelId)?.moduleId),
    module: (moduleId) => modules.find(({ id }) => id === moduleId),
    channelState(channelId) {
      const found = channel(channelId);
      if (!found) return undefined;
      const { enabled, settings, connectionState } = found;
      const connected = connectionState === "CONNECTED";
      const expired = connectionState === "NEEDS_RECONNECT";
      return { enabled, connected, expired, settings };
    },
    channel,
    hasSlotAt(slotId, at) {
      const { slots, timezone } = state();
      const end = new Date(at.getTime() + 1);
      return slotTimes(slots, timezone ?? "UTC", at, end).some(
        (time) => time.slotId === slotId,
      );
    },
    posts: () => [...stored.values()].map(docOf),
    post: (postId) => docOf(find(postId)),
    create(...steps) {
      const post = played(emptyPost(), ...steps);
      stored.set(post.document.header.id, post);
      changed();
      return post.document.header.id;
    },
    save(postId, update) {
      const post = update(find(postId));
      stored.set(postId, post);
      changed();
      // The copying begins when a post is sent for a review.
      return docOf(post);
    },
    changePublication: (...steps) => shared.commit(steps, []),
    tried: (...steps) => after(steps).state.global,
    commit(steps, onPosts) {
      const next = after(steps);
      const moved = onPosts.map(
        ({ postId, step }) => [postId, played(find(postId), step)] as const,
      );
      publication = next;
      for (const [postId, post] of moved) stored.set(postId, post);
      changed();
    },
    origins: new Map(),
    keepFile: (ref, file) => void files.set(ref, URL.createObjectURL(file)),
    ideas: () => ideas[asked++ % ideas.length] ?? [],
    isPublishing: () => publishing,
    isRefusing: (id) => refusing.delete(id) || fate === "refused",
    fate: () => fate,
    arrive: (channelId, text) => void arrived.push({ channelId, text }),
    copyAgain(postId, url) {
      const isShown = copies.again(shared.post(postId), url);
      changed();
      return isShown;
    },
    isStillWaiting: (id) => waiting.has(id),
    noteUnclear: (postId, id, at) => notes.note(postId, id, at),
    unclearBefore: (postId) => notes.of(postId),
    held: () => held,
    publicAddressMissing: () => (isPublic ? null : NOT_PUBLIC),
    wasUsed: (slug) => usedBefore.has(slug),
    site: createSite(() => shared.iso()),
    fileAddress: (ref) => files.get(ref),
    workflowsMissing: () => (workflows ? null : NO_WORKFLOWS),
    signInPage: (id) => `${signInPage}?channel=${encodeURIComponent(id)}`,
  };

  // One server for all desks: what one breaks or connects, the others see.
  const channels = channelSteps(shared, forms);
  const aiServer = createAiServer(
    ...([ideas.length > 0, options.ai] as const),
    () => state().monthlyBudgetUsd,
  );

  function deskOf(memberId: string): MemoryNewsroom {
    let myId = memberId;
    let online = true;
    let current: { version: number; ready: Ready } | null = null;
    const desk = {};
    /** Who asked for what is being done, if they aren't at the desk any more. */
    let asking: string | null = null;
    let isLosing = false;

    const memory: Memory = {
      ...shared,
      me() {
        const who = asking ?? myId;
        const member = state().members.find(({ id }) => id === who);
        if (!member) throw new Error(`${who} isn't a member.`);
        return { id: member.id, name: member.name, role: member.role };
      },
      as(personId, task) {
        const before = asking;
        asking = personId;
        try {
          return task();
        } finally {
          asking = before;
        }
      },
      isOnline: () => online,
      losesAnswer() {
        const loses = isLosing;
        isLosing = false;
        return loses;
      },
    };
    const ai = memoryAi(memory, changed, aiServer);
    const actions = neverThrowing({
      ...writingActions(memory),
      ...reviewActions(memory),
      ...planActions(memory),
      ...deliveryActions(memory),
      ...publicationActions(memory, channels),
      ...ai.actions,
    });
    const loadMedia = (ref: string) =>
      answer(memory, () => {
        const address = files.get(ref);
        if (address === undefined) {
          throw fail("FAILED", "This file couldn’t be loaded.");
        }
        return address;
      });
    const loadCopy = (postId: string, url: string) =>
      answer(memory, () => {
        const address = copies.load(memory.post(postId), url);
        if (address === null) {
          throw fail("FAILED", "There is no copy of this image yet.");
        }
        return address;
      });
    function syncTime() {
      const next = memory.now() - Date.now();
      if (Math.abs(next - offset) < 1000) return;
      offset = next;
      changed();
    }
    function lookAt(postId: string | null, isWriting = false) {
      const before = open.get(desk);
      const isSame =
        (before?.postId ?? null) === postId &&
        (before?.isWriting ?? false) === isWriting;
      if (isSame) return;
      if (postId === null) open.delete(desk);
      else open.set(desk, { postId, personId: myId, isWriting });
      changed();
    }
    const read = (): Ready => ({
      status: "ready",
      publication: { id: publication.header.id, state: state() },
      posts: memory.posts(),
      // Not of whoever asked for the action that is being done.
      me: memory.as(myId, () => memory.me()),
      rules: memory.rules(),
      offset,
      online,
      modules,
      hasAi: ai.state().key !== null,
      // Not of whoever asked for the action that is being done.
      ai: memory.as(myId, () => ai.state()),
      warning: null,
      driveAddress: "https://switchboard.example/d/put-right",
      blogAddress: memory.site.blogAt(state().slug ?? ""),
      workflowsMissing: memory.workflowsMissing(),
      workflowsNearby: workflows,
      rolesByMastheadOnly: false,
      loadMedia,
      loadCopy,
      syncTime,
      here: [...open].flatMap(([other, seen]) => (other === desk ? [] : seen)),
      lookAt,
      actions,
    });

    return {
      deskOf,
      snapshot() {
        if (current?.version !== version) current = { version, ready: read() };
        return current.ready;
      },
      subscribe(onChange) {
        listeners.add(onChange);
        return () => listeners.delete(onChange);
      },
      start() {
        const timers = [
          setInterval(() => lookForDue(memory), LOOK),
          setInterval(() => finishSends(memory), BEAT),
          setInterval(lookAtCopies, BEAT),
        ];
        return () => timers.forEach(clearInterval);
      },
      tick() {
        finishSends(memory);
        lookForDue(memory);
        lookAtCopies();
      },
      skip(milliseconds) {
        start += milliseconds;
        offset += milliseconds;
        changed();
      },
      become(id) {
        myId = id;
        changed();
      },
      setOnline(next) {
        online = next;
        changed();
      },
      setAi: (hasAi) => ai.setSwitchboardKey(hasAi),
      finishSignIn: (id) => channels.finishSignIn(id),
      breakChannel: (id, what) => channels.break(id, what),
      refuseNext: (id) => void refusing.add(id),
      setFate: (next) => void (fate = next),
      arrived: () => [...arrived],
      setWaiting(id, isWaiting) {
        if (isWaiting) waiting.add(id);
        else waiting.delete(id);
        changed();
      },
      setMayBeOut(postId, id) {
        notes.note(postId, id, memory.iso());
        changed();
      },
      setHeld(next) {
        held = next;
        changed();
      },
      setPublic(next) {
        isPublic = next;
        changed();
      },
      setPublishing(next) {
        publishing = next;
        changed();
      },
      setWorkflows(next) {
        workflows = next;
        changed();
      },
      loseNextAnswer() {
        isLosing = true;
      },
    };
  }
  return deskOf(options.me);
}
