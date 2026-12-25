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
import { reviewActions, writingActions } from "./memory-actions.js";
import { deliveryActions, planActions } from "./memory-plan.js";
import {
  applied,
  asDoc,
  emptyPost,
  played,
  type PublicationDocument,
  type StoredPost,
} from "./memory-posts.js";
import { sendDue } from "./memory-scheduler.js";
import { aiActions, publicationActions } from "./memory-settings.js";
import type {
  Channel,
  Me,
  Newsroom,
  PostDoc,
  PublicationState,
  Ready,
} from "./newsroom.js";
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
}

/** What the files beside this one work with. */
export interface Memory {
  me(): Me;
  now(): number;
  iso(): string;
  wait(): Promise<void>;
  isOnline(): boolean;
  publication(): { id: string; driveId: string; state: PublicationState };
  rules(): ReviewRules;
  moduleOf: ModuleOf;
  channelState: ChannelOf;
  channel(channelId: string): Channel | undefined;
  posts(): readonly PostDoc[];
  post(postId: string): PostDoc;
  create(...steps: Action[]): string;
  save(postId: string, update: (stored: StoredPost) => StoredPost): PostDoc;
  changePublication(...steps: Action[]): void;
  ideas(): readonly string[];
  /** Sends what is due. */
  tick: () => void;
}

export interface MemoryNewsroom extends Newsroom {
  snapshot(): Ready;
  /** Lets time pass by itself. Ends with the returned function. */
  start(): () => void;
  /** Does what is due by now, such as sending a post. */
  tick(): void;
  /** Sets the clock ahead. */
  skip(milliseconds: number): void;
  become(memberId: string): void;
  setOnline(online: boolean): void;
  setAi(hasAi: boolean): void;
}

const BEAT = 250;

export function createMemoryNewsroom(options: MemoryOptions): MemoryNewsroom {
  let { publication, me: myId, offset = 0 } = options;
  const { modules, delay = 0, ideas = [] } = options;
  const stored = new Map(
    options.posts.map((post) => [post.document.header.id, post]),
  );
  let online = true;
  let hasAi = ideas.length > 0;
  let asked = 0;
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
    if (!post) throw new Error(`There is no post ${postId}.`);
    return post;
  };

  const memory: Memory = {
    me() {
      const member = state().members.find(({ id }) => id === myId);
      if (!member) throw new Error(`${myId} isn't a member.`);
      return { id: member.id, name: member.name, role: member.role };
    },
    now: () => Date.now() + offset,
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
    channelState(channelId) {
      const found = channel(channelId);
      if (!found) return undefined;
      const connected = found.connectionState === "CONNECTED";
      return { enabled: found.enabled, connected };
    },
    channel,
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
    ideas: () => ideas[asked++ % ideas.length] ?? [],
    tick: () => sendDue(memory),
  };

  const actions = {
    ...writingActions(memory),
    ...reviewActions(memory),
    ...planActions(memory),
    ...deliveryActions(memory),
    ...publicationActions(memory),
    ...aiActions(memory),
  };

  return {
    snapshot: () =>
      (current ??= {
        status: "ready",
        publication: { id: publication.header.id, state: state() },
        posts: memory.posts(),
        me: memory.me(),
        rules: memory.rules(),
        offset,
        online,
        modules,
        hasAi,
        warning: null,
        actions,
      }),
    subscribe(onChange) {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    start() {
      const timer = setInterval(memory.tick, BEAT);
      return () => clearInterval(timer);
    },
    tick: memory.tick,
    skip(milliseconds) {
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
  };
}
