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
  type StoredPost,
} from "./memory-posts.js";
import { finishSends, lookForDue } from "./memory-scheduler.js";
import { aiActions, publicationActions } from "./memory-settings.js";
import type {
  Actions,
  Answer,
  Answering,
  Channel,
  Me,
  Newsroom,
  PostDoc,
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
  /** Titles that the pretended AI finds, a few at a time. */
  ideas?: readonly (readonly string[])[];
  /** Addresses of the images that the posts come with, by their `ref`. */
  images?: ReadonlyMap<string, string>;
}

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
  keepFile(ref: string, file: File): void;
  ideas(): readonly string[];
}

export interface MemoryNewsroom extends Newsroom {
  snapshot(): Ready;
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

/** So often the real server looks for what is due. */
const LOOK = 15_000;
/** So often the pretended channels answer. */
const BEAT = 250;

export function createMemoryNewsroom(options: MemoryOptions): MemoryNewsroom {
  let { publication, me: myId, offset = 0 } = options;
  const { modules, delay = 0, ideas = [] } = options;
  const files = new Map(options.images);
  // The server's clock doesn't care what somebody does to this device's.
  let start = Date.now() + offset - performance.now();
  const stored = new Map(
    options.posts.map((post) => [post.document.header.id, post]),
  );
  let online = true;
  let hasAi = ideas.length > 0;
  let asked = 0;
  let isLosing = false;
  let asking: string | null = null;
  let current: Ready | null = null;
  const listeners = new Set<() => void>();
  const changed = () => {
    current = null;
    for (const listener of listeners) listener();
  };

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

  const memory: Memory = {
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
    now: () => Math.round(start + performance.now()),
    iso: () => new Date(memory.now()).toISOString(),
    wait: () => new Promise((resolve) => setTimeout(resolve, delay)),
    isOnline: () => online,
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
      const connected = found.connectionState === "CONNECTED";
      return { enabled: found.enabled, connected };
    },
    channel,
    hasSlotAt(slotId, at) {
      const { slots, timezone } = state();
      const end = new Date(at.getTime() + 1);
      return slotTimes(slots, timezone ?? "UTC", at, end).some(
        (time) => time.slotId === slotId,
      );
    },
    posts: () => [...stored.values()].map(asDoc),
    post: (postId) => asDoc(find(postId)),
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
      return asDoc(post);
    },
    changePublication(...steps) {
      publication = steps.reduce(
        (document, step) => applied(Publication.reducer, document, step),
        publication,
      );
      changed();
    },
    origins: new Map(),
    losesAnswer() {
      const loses = isLosing;
      isLosing = false;
      return loses;
    },
    keepFile: (ref, file) => void files.set(ref, URL.createObjectURL(file)),
    ideas: () => ideas[asked++ % ideas.length] ?? [],
  };
  const tick = () => {
    finishSends(memory);
    lookForDue(memory);
  };

  const actions = neverThrowing({
    ...writingActions(memory),
    ...reviewActions(memory),
    ...planActions(memory),
    ...deliveryActions(memory),
    ...publicationActions(memory),
    ...aiActions(memory),
  });

  return {
    snapshot: () =>
      (current ??= {
        status: "ready",
        publication: { id: publication.header.id, state: state() },
        posts: memory.posts(),
        // Not of whoever asked for the action that is being done.
        me: memory.as(myId, () => memory.me()),
        rules: memory.rules(),
        offset,
        online,
        modules,
        hasAi,
        warning: null,
        loadMedia: (ref) =>
          answer(memory, () => {
            const address = files.get(ref);
            if (address === undefined) {
              throw fail("FAILED", "This file couldn’t be loaded.");
            }
            return address;
          }),
        syncTime() {
          const next = memory.now() - Date.now();
          if (Math.abs(next - offset) < 1000) return;
          offset = next;
          changed();
        },
        actions,
      }),
    subscribe(onChange) {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    start() {
      const timers = [
        setInterval(() => lookForDue(memory), LOOK),
        setInterval(() => finishSends(memory), BEAT),
      ];
      return () => timers.forEach(clearInterval);
    },
    tick,
    skip(milliseconds) {
      start += milliseconds;
      offset += milliseconds;
      changed();
    },
    become(memberId) {
      myId = memberId;
      changed();
    },
    setOnline(next) {
      online = next;
      changed();
    },
    setAi(next) {
      hasAi = next;
      changed();
    },
    loseNextAnswer() {
      isLosing = true;
    },
  };
}
