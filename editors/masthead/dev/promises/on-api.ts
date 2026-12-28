/**
 * The newsroom on the API, for the promises: the real API on a real reactor in
 * this process, with people who sign with keys of their own. Only the routes for
 * files are pretended.
 */
import type { Action } from "document-model";
import { createHash } from "node:crypto";
import { modules } from "../../../../integrations/registry.js";
import {
  createTestReactor,
  signed,
  type TestReactor,
} from "../../../../subgraphs/masthead-api/testing-reactor.js";
import { PEOPLE } from "../../../../subgraphs/masthead-api/testing.js";
import type { Desk, Fetch } from "../../lib/live/api.js";
import type { Put } from "../../lib/live/files.js";
import type { Keeping } from "../../lib/live/kept-copy.js";
import {
  createLiveNewsroom,
  type LiveNewsroom,
} from "../../lib/live/live-newsroom.js";
import { pretendAi } from "./pretend-ai.js";
import { pageOf, type TestPage, type World } from "./world.js";

export const BASE = "http://switchboard.example";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

/** The API as a page reaches it, and the Switchboard's routes for files. */
export function switchboardOn(reactor: Pick<TestReactor, "execute">) {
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
    const [, hash = "", isTarget] =
      /^\/attachments\/([a-f0-9]{64})(\/download-target)?$/.exec(pathname) ??
      [];
    const file = files.get(hash);
    if (!file?.bytes) return json({ error: "Attachment not found" }, 404);
    if (!isTarget) return new Response(file.bytes);
    return json({
      ...{ kind: "switchboard", method: "GET", headers: {} },
      url: `http://elsewhere/attachments/${hash}?signature=s`,
    });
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
  const { status } = newsroom.snapshot();
  if (status !== "ready") {
    newsroom.close();
    throw new Error(`It is ${status}`);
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

export async function startOnApi(): Promise<World & { reactor: TestReactor }> {
  const reactor = await createTestReactor();
  const switchboard = switchboardOn(reactor);
  const ai = await pretendAi(switchboard.files);
  const pages: ApiPage[] = [];
  return {
    reactor,
    finishVideos: () => ai.finishVideos(),
    async open() {
      // Those of the test before would go on asking until the end.
      for (const page of pages.splice(0)) page.close();
      const { driveId } = await reactor.create(PEOPLE.admin);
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
      await ai.stop();
      await reactor.stop();
    },
  };
}
