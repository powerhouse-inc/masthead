/**
 * The newsroom on the API, for the promises: the real API on a real reactor in
 * this process, with people who sign with keys of their own. Only the routes for
 * files are pretended.
 */
import type { Action } from "document-model";
import { createHash } from "node:crypto";
import { modules } from "../../../../integrations/registry.js";
import { afterChange } from "../../../../subgraphs/masthead-api/room/news.js";
import {
  createTestReactor,
  signed,
  type TestReactor,
} from "../../../../subgraphs/masthead-api/testing-reactor.js";
import { findPublication } from "../../../../subgraphs/masthead-api/permissions/find.js";
import {
  connectRooms,
  disconnectRooms,
} from "../../../../subgraphs/masthead-api/publishing/rooms.js";
import {
  partsOf,
  startPublishing,
  stopPublishing,
  type Host,
} from "../../../../subgraphs/masthead-api/publishing/runtime.js";
import {
  FakeBlog,
  FakeEngine,
  REFUSED,
  SENT,
  unclear,
} from "../../../../subgraphs/masthead-api/publishing/testing.js";
import {
  PEOPLE,
  testDatabase,
} from "../../../../subgraphs/masthead-api/testing.js";
import { Publication } from "../../../../document-models/publication/index.js";
import type { Desk, Fetch } from "../../lib/live/api.js";
import type { Put } from "../../lib/live/files.js";
import type { Keeping } from "../../lib/live/kept-copy.js";
import {
  createLiveNewsroom,
  type LiveNewsroom,
} from "../../lib/live/live-newsroom.js";
import { API_PATH, hashIn } from "../../../../lib/post-files.js";
import { introduceAttachments } from "../../../../subgraphs/masthead-api/publishing/files.js";
import { sendFile } from "../../../../subgraphs/masthead-api/room/files.js";
import { pretendAi } from "./pretend-ai.js";
import { pageOf, type Outside, type TestPage, type World } from "./world.js";

export const BASE = "http://switchboard.example";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

/** The API as a page reaches it, and the Switchboard's routes for files. */
export function switchboardOn(
  reactor: Pick<TestReactor, "execute" | "subgraph">,
) {
  const files = new Map<string, { type: string; bytes?: Blob }>();
  const callerOf = (init: RequestInit) =>
    new Headers(init.headers).get("authorization")?.replace(/^Bearer /, "");

  const answer: Fetch = async (url, init) => {
    const { pathname } = new URL(url);
    const caller = callerOf(init);
    if (pathname === "/graphql/masthead-api") {
      const { query, variables } = JSON.parse(init.body as string) as {
        query: string;
        variables: Record<string, unknown>;
      };
      return json(await reactor.execute(query, variables, caller));
    }
    if (pathname === "/attachments/reservations") {
      if (!caller) return json({ error: "Authentication required" }, 401);
      const { clientHash, mimeType } = JSON.parse(init.body as string) as {
        clientHash: string;
        mimeType: string;
      };
      if (files.get(clientHash)?.bytes) return json({}, 409);
      files.set(clientHash, { type: mimeType });
      return json({ reservationId: clientHash }, 201);
    }
    const [driveId, postId, hash] = pathname
      .slice(`${API_PATH}/files/`.length)
      .split("/")
      .map(decodeURIComponent);
    // The last page that asks is the one whose files are there.
    introduceAttachments({
      download({ ref }) {
        const file = files.get(hashIn(ref) ?? "")?.bytes;
        if (file) {
          const header = { sizeBytes: file.size };
          return Promise.resolve({ header, body: file.stream() });
        }
        const name = "AttachmentNotFound";
        return Promise.reject(Object.assign(new Error("gone"), { name }));
      },
    } as Parameters<typeof introduceAttachments>[0]);
    const user = caller
      ? { ...{ address: caller, chainId: 1 }, networkId: "eip155", appKey: "" }
      : undefined;
    return sendFile(reactor.subgraph, user, { driveId, postId, hash });
  };
  const put: Put = async (url, headers, bytes, onProgress, signal) => {
    const hash = url.split("/").at(-1)!;
    const isHere = new Headers(headers).has("authorization");
    for (const part of [0.25, 0.5, 0.75, 1]) {
      await new Promise((go) => setTimeout(go, 1));
      if (signal.aborted) throw new Error("aborted");
      onProgress(part);
    }
    const file = files.get(hash);
    const its = Buffer.from(await bytes.arrayBuffer());
    const is = createHash("sha256").update(its).digest("hex");
    if (!isHere || !file || is !== hash) return { status: 422 };
    file.bytes = new Blob([its], { type: file.type });
    return { status: 200 };
  };
  return { answer, put, files };
}
export type TestSwitchboard = ReturnType<typeof switchboardOn>;

/** Somebody's key and token. The token is their address. */
export async function deskOf(
  reactor: TestReactor,
  address: string,
): Promise<Desk> {
  const { signer } = await reactor.person(address);
  return {
    address,
    token: () => Promise.resolve(address),
    sign: (documentId, actions: Action[]) =>
      signed(signer, documentId, actions),
    recheck: () => Promise.resolve(),
  };
}

export interface ApiPage extends TestPage {
  newsroom: LiveNewsroom;
  /** Every request that has left. */
  requests: { url: string; body: string }[];
  close: () => void;
}

/** Opens the page of one person, and waits until it has everything. */
export async function openPage(options: {
  switchboard: Pick<TestSwitchboard, "answer" | "put">;
  desk: Desk;
  driveId: string;
  now?: () => number;
  keeping?: Keeping;
  /** Without a network from the start. */
  isCut?: boolean;
}): Promise<ApiPage> {
  const { switchboard, desk, driveId, now, keeping, isCut } = options;
  const requests: ApiPage["requests"] = [];
  let isOnline = !isCut;
  const assertOnline = () => {
    if (!isOnline) throw new TypeError("Failed to fetch");
  };
  let isBack = () => {};
  let isLosing = false;
  let heard = 0;
  const newsroom = createLiveNewsroom({
    ...{ base: BASE, driveId, desk, modules, now, keeping },
    put: switchboard.put,
    measure: (_, kind) =>
      Promise.resolve(kind === "IMAGE" ? { width: 4, height: 3 } : {}),
    attention: {
      isHidden: () => false,
      subscribe(onBack) {
        isBack = onBack;
        return () => undefined;
      },
    },
    signIn: () => undefined,
    async fetch(url, init) {
      const body = typeof init.body === "string" ? init.body : "";
      const number = requests.push({ url, body });
      assertOnline();
      const response = await switchboard.answer(url, init);
      assertOnline();
      if (isLosing && body.includes("mastheadAi")) {
        isLosing = false;
        throw new TypeError("Failed to fetch");
      }
      if (body.includes("mastheadRoom(")) heard = number;
      return response;
    },
  });
  const unsubscribe = newsroom.subscribe(() => undefined);
  const settled = async (isIt: () => boolean) => {
    for (let looks = 0; !isIt(); looks++) {
      if (looks > 2000) throw new Error("The page doesn't get there");
      await new Promise((go) => setTimeout(go, 5));
    }
    // What was heard goes into the page right after.
    await new Promise((go) => setTimeout(go, 0));
  };
  await settled(() => newsroom.snapshot().status !== "loading");
  const first = newsroom.snapshot();
  if (first.status !== "ready") {
    newsroom.close();
    throw new Error(`It is ${JSON.stringify(first)}`);
  }
  return {
    ...pageOf({
      ...{ address: desk.address, newsroom },
      setOnline(next) {
        isOnline = next;
        if (next) isBack();
      },
      loseNextAnswer: () => void (isLosing = true),
      async catchUp() {
        const { length } = requests;
        isBack();
        await settled(() => heard > length);
      },
    }),
    ...{ newsroom, requests },
    close() {
      unsubscribe();
      newsroom.close();
    },
  };
}

/** Lets posts really go out, to channels that are pretended. */
async function startOutside(
  settled: () => Promise<unknown>,
): Promise<{ outside: Outside; stop: () => Promise<void> }> {
  const engine = new FakeEngine();
  const blog = new FakeBlog();
  const host = {
    relationalDb: testDatabase,
    http: { baseUrl: "https://switchboard.example/api/@froid1911/masthead" },
  } as unknown as Host;
  connectRooms(host);
  const scheduler = await startPublishing(host, {
    ...{ ...partsOf(host), engine, blog: () => blog },
  });
  const fates = {
    ...{ sent: () => SENT, refused: () => REFUSED },
    unclear: () => unclear(true),
  };
  return {
    outside: {
      connect: () => Promise.reject(new Error("Open a publication first")),
      says(what) {
        engine.fate = fates[what];
      },
      setPublishing(isOn) {
        process.env.MASTHEAD_PUBLISHING = isOn ? "on" : "off";
      },
      async settle() {
        // What was woken by a result begins only after it.
        for (let round = 0; round < 3; round++) {
          await scheduler.idle();
          await new Promise((go) => setTimeout(go, 50));
        }
        await settled();
      },
      arrived: () =>
        engine.arrived.map(({ channelId, input: { text } }) => ({
          ...{ channelId, text },
        })),
    },
    async stop() {
      delete process.env.MASTHEAD_PUBLISHING;
      await stopPublishing();
      disconnectRooms();
    },
  };
}

export async function startOnApi({
  isPublishing = false,
}: { isPublishing?: boolean } = {}): Promise<World & { reactor: TestReactor }> {
  const reactor = await createTestReactor(
    isPublishing ? { relationalDb: testDatabase } : {},
  );
  const switchboard = switchboardOn(reactor);
  const ai = await pretendAi(switchboard.files);
  const pages: ApiPage[] = [];
  const caughtUp = () => Promise.all(pages.map((page) => page.catchUp()));
  const world = isPublishing ? await startOutside(caughtUp) : undefined;
  return {
    reactor,
    outside: world?.outside,
    async usedBefore() {
      const { driveId } = await reactor.create(PEOPLE.stranger);
      const used = `daily-${crypto.randomUUID().slice(0, 8)}`;
      for (const slug of [used, `${used}-now`]) {
        const change = { driveId, slug };
        await reactor.run("mastheadUpdateSettings", change, PEOPLE.stranger);
      }
      return used;
    },
    finishVideos: () => ai.finishVideos(),
    async open() {
      // Those of the test before would go on asking until the end.
      for (const page of pages.splice(0)) page.close();
      const { driveId } = await reactor.create(PEOPLE.admin);
      if (world) {
        world.outside.connect = async (id) => {
          const publication = await findPublication(driveId);
          const connected = { id, state: "CONNECTED" as const };
          const handle = await reactor.client.write.execute(
            ...([publication!.header.id, "main"] as const),
            [Publication.actions.setChannelConnection(connected)],
          );
          await handle.readable;
          // As the engine does it once a connection has changed.
          afterChange(publication!.header.id);
          await caughtUp();
        };
      }
      for (const [id, name, role] of [
        [PEOPLE.editor, "Eli", "EDITOR"],
        [PEOPLE.author, "Bo", "AUTHOR"],
        [PEOPLE.reader, "Rae", "AUTHOR"],
      ]) {
        const member = { driveId, id, name, role };
        await reactor.run("mastheadAddMember", member, PEOPLE.admin);
      }
      const page = async (address: string) => {
        const desk = await deskOf(reactor, address);
        const opened = await openPage({ switchboard, desk, driveId });
        pages.push(opened);
        return opened;
      };
      const [ada, eli, bo, rae] = await Promise.all(
        [PEOPLE.admin, PEOPLE.editor, PEOPLE.author, PEOPLE.reader].map(page),
      );
      return { ada, eli, bo, rae };
    },
    async stop() {
      for (const page of pages) page.close();
      await world?.stop();
      await ai.stop();
      await reactor.stop();
    },
  };
}
