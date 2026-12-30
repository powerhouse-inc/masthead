/** Shared in-process harness for Masthead bot tests. */
import { fingerprint } from "../../../document-models/post/fingerprint.js";
import { Post } from "../../../document-models/post/index.js";
import { rulesOf } from "../../../lib/publication.js";
import { forgetRooms } from "../room/rooms.js";
import { furnished, PEOPLE, type TestApi } from "../testing.js";
import { signed, type TestReactor } from "../testing-reactor.js";
import type { BotContext, ChangeContext, ToSign, Values } from "./agreement.js";
import { OFFER } from "./index.js";

const { actions } = Post;

/** Extracts the single root GraphQL field name from a query or mutation. */
function rootField(document: string): string {
  const match = document.match(/\{\s*(\w+)/);
  if (!match) throw new Error(`Cannot find root field in:\n${document}`);
  return match[1];
}

export function botCtx(
  api: Pick<TestApi, "run">,
  driveId: string,
  options: {
    owner?: string;
    readers?: string[];
    types?: readonly string[] | null;
    now?: number;
    chatNames?: Record<string, string>;
  } = {},
): BotContext {
  const owner = options.owner ?? PEOPLE.editor;
  const readers = options.readers ?? [owner];
  const chatNames = options.chatNames ?? {};
  return {
    driveId,
    types: options.types === undefined ? null : options.types,
    readers,
    now: options.now ?? Date.now(),
    signal: new AbortController().signal,
    async ask(subgraph, query, variables = {}) {
      if (subgraph !== "masthead-api") {
        throw new Error(`Unexpected subgraph: ${String(subgraph)}`);
      }
      const field = rootField(query);
      const result = await api.run(field, variables, owner);
      return { [field]: result };
    },
    names: (addresses) =>
      Promise.resolve(
        new Map(
          addresses.flatMap((addr) => {
            const name = chatNames[addr.toLowerCase()];
            return name ? [[addr.toLowerCase(), name] as const] : [];
          }),
        ),
      ),
    memory: new Map(),
  };
}

export function changeCtx(
  api: Pick<TestApi, "run">,
  driveId: string,
  options: Parameters<typeof botCtx>[2] & { changeId?: string } = {},
): ChangeContext {
  const owner = options.owner ?? PEOPLE.editor;
  const base = botCtx(api, driveId, options);
  return {
    ...base,
    async change(subgraph, mutation, variables = {}) {
      if (subgraph !== "masthead-api") {
        throw new Error(`Unexpected subgraph: ${String(subgraph)}`);
      }
      const field = rootField(mutation);
      const result = await api.run(field, variables, owner);
      return { [field]: result };
    },
    by: { bot: "NewsBot", owner: "Eli", asker: "Eli", decided: "Eli" },
    changeId: options.changeId ?? crypto.randomUUID(),
  };
}

/** The member signs in their browser. The mutation runs as that same member. */
export async function signedCtx(
  reactor: TestReactor,
  driveId: string,
  by: string,
  documents: ToSign[],
  signer = by,
) {
  const person = await reactor.person(signer);
  const send = vi.fn(
    async (
      subgraph: string | null,
      mutation: string,
      variables: Values = {},
    ) => {
      expect(subgraph).toBe("masthead-api");
      const { data, errors } = await reactor.execute(mutation, variables, by);
      if (errors) throw errors[0];
      return data as Values;
    },
  );
  return {
    ...changeCtx(reactor, driveId),
    change: vi.fn(() => Promise.reject(new Error("Sent as the owner"))),
    signed: {
      by,
      send,
      documents: await Promise.all(
        documents.map(async ({ documentId, actions }) => ({
          documentId,
          actions: await signed(person.signer, documentId, actions),
        })),
      ),
    },
  };
}

export function toolNamed(name: string) {
  const tool = OFFER.tools.find((t) => t.name === name);
  if (!tool) throw new Error(`Missing tool ${name}`);
  return tool;
}

export function changeNamed(name: string) {
  const change = OFFER.changes.find((c) => c.name === name);
  if (!change) throw new Error(`Missing change ${name}`);
  return change;
}

/** Creates a furnished newsroom and helpers for posts and approvals. */
export async function setupNewsroom() {
  forgetRooms();
  const base = await furnished();
  const { api, driveId } = base;

  const createPost = (args: Values = {}, person: string = PEOPLE.author) =>
    api.run<{ postId: string }>(
      "mastheadCreatePost",
      {
        driveId,
        origin: crypto.randomUUID(),
        title: "Launch note",
        status: "DRAFT",
        ...args,
      },
      person,
    );

  const postState = (postId: string) => {
    const doc = api
      .documents("masthead/post", driveId)
      .find(({ header }) => header.id === postId);
    if (!Post.utils.isDocumentOfType(doc)) throw new Error("Post not found");
    return doc.state.global;
  };

  const play = async (postId: string, by: string, ...steps: object[]) => {
    const at = new Date().toISOString();
    for (const step of steps) {
      const { type, input } = step as { type: string; input: object };
      const action = { ...step, type, input: { ...input, by: { id: by }, at } };
      await api.write(postId, action as never);
    }
  };

  const approvePost = async (postId: string, slug = "launch-note") => {
    const at = new Date().toISOString();
    const by = { id: PEOPLE.author };
    await play(
      postId,
      PEOPLE.author,
      actions.editContent({
        title: postState(postId).title || "Launch note",
        body: "Ready to read body text.",
        slug,
        by,
        at,
      }),
      actions.setDestinations({
        destinations: [{ channelId: "blog", role: "MAIN", delayMinutes: 0 }],
        by,
        at,
      }),
      actions.submit({ by, at }),
    );
    const rules = rulesOf(api.publication(driveId));
    await play(
      postId,
      PEOPLE.editor,
      actions.review({
        id: crypto.randomUUID(),
        verdict: "APPROVE",
        contentHash: fingerprint(postState(postId)),
        rules: { ...rules, reviewers: [...rules.reviewers] },
        by: { id: PEOPLE.editor },
        at,
      }),
    );
  };

  return { ...base, createPost, postState, play, approvePost };
}
