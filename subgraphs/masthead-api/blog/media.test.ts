import { randomBytes } from "node:crypto";
import http from "node:http";
import { connect } from "node:net";
import { Post } from "../../../document-models/post/index.js";
import { createGate } from "../../../lib/blog/gate.js";
import { PEOPLE } from "../testing.js";
import type { Copy } from "../publishing/copies.js";
import { introduceAttachments } from "../publishing/files.js";
import { day, REFUSED, SENT, unclear } from "../publishing/testing.js";
import { mediaHandler, rangeOf } from "./media.js";
import { createBlogWorld, serve, type BlogWorld } from "./testing.js";

let world: BlogWorld;
let x: string;
let server: Awaited<ReturnType<typeof serve>>;
/** The files on the Switchboard, by their reference. */
const stored = new Map<string, () => ReadableStream<Uint8Array>>();
const sizes = new Map<string, number>();

const streamOf = (bytes: Uint8Array, piece = 7) => {
  let at = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (at >= bytes.length) controller.close();
      else controller.enqueue(bytes.subarray(at, (at += piece)));
    },
  });
};
function store(ref: string, bytes: Uint8Array) {
  stored.set(ref, () => streamOf(bytes));
  sizes.set(ref, bytes.length);
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(day("08:00")) });
  vi.spyOn(console, "error").mockImplementation(() => {});
  world = await createBlogWorld();
  x = await world.channel("x");
  stored.clear();
  introduceAttachments({
    download: ({ ref }: { ref: string }) => {
      const open = stored.get(ref);
      if (!open) {
        const gone = Object.assign(new Error("gone"), {
          name: "AttachmentNotFound",
        });
        return Promise.reject(gone);
      }
      const header = { sizeBytes: sizes.get(ref) };
      return Promise.resolve({ header, body: open() });
    },
  } as unknown as Parameters<typeof introduceAttachments>[0]);
  const { getFile } = world.parts;
  world.parts.getFile = async (wanted, postId) => {
    const file = await getFile(wanted, postId);
    const { media } = wanted;
    if (!media) return file;
    // As it is with a file of the post: its bytes stay where they are.
    const { mimeType: mime_type, bytes } = media;
    const extension = mime_type === "video/mp4" ? "mp4" : "png";
    const name = `${randomBytes(18).toString("base64url")}.${extension}`;
    return { ...file, name, data: null, mime_type, bytes };
  };
  server = await serve(mediaHandler(world));
});
afterEach(async () => {
  await server.stop();
  expect(server.failures).toEqual([]);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const PICTURE = randomBytes(1000);
type Ref = Parameters<typeof Post.actions.addMedia>[0]["ref"];
/** The steps that give a post a cover. */
const cover = (ref: Ref, size: number, mimeType = "image/png") => {
  const who = { by: { id: PEOPLE.author }, at: day("08:00") };
  const kind = mimeType === "video/mp4" ? ("VIDEO" as const) : "IMAGE";
  return [
    Post.actions.addMedia({
      ...{ id: "cover", ref, kind, alt: "A cat", mimeType, bytes: size },
      ...{ width: 4, height: 5, aiGenerated: false, ...who },
      ...(kind === "VIDEO" && { seconds: 9 }),
    }),
    Post.actions.setCover({ mediaId: "cover", ...who }),
  ];
};
const REF: Ref = `attachment://v1:${"ab".repeat(32)}`;

async function posted(
  slug: string,
  {
    to = [["blog", "MAIN"]],
    ...more
  }: Partial<Parameters<BlogWorld["post"]>[0]> = {},
) {
  store(REF, PICTURE);
  const steps = cover(REF, PICTURE.length);
  // Approved in time, whatever was posted before.
  world.clock("08:00");
  const id = await world.post({ to, slug, steps, ...more });
  await world.at("09:00", id);
  await world.at("09:01", id);
  return id;
}
const coverOf = async (slug: string) => {
  const blog = await world.blog();
  const article = blog && (await world.articles.one(blog, slug));
  return article?.cover?.url ?? "";
};
/** Under which a channel gets the post's file, as it was sealed. */
async function nameIn(postId: string, channelId: string): Promise<string> {
  const copies = await world.ledger.copiesOf(postId, 1);
  const sealed = copies.find(({ channel_id }) => channel_id === channelId)!;
  return (JSON.parse(sealed.copy) as Copy).media[0].name!;
}
const takeOff = (postId: string) =>
  world.api.run("mastheadTakeOffBlog", { postId }, PEOPLE.editor);
const status = async (address: string) => (await server.get(address)).status;

describe("a file of an article", () => {
  it("comes as what it is, to keep for a while, and can run nothing", async () => {
    await posted("hello");
    const url = await coverOf("hello");
    expect(url).toMatch(/\/media\/[\w-]{24}\.png$/);
    const answer = await server.get(url);
    expect(answer.status).toBe(200);
    expect(Object.fromEntries(answer.headers)).toMatchObject({
      "content-type": "image/png",
      "content-length": "1000",
      "accept-ranges": "bytes",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      // A reader keeps it for a day. Whatever serves many asks every minute.
      "cache-control": "public, max-age=86400, s-maxage=60",
      "cross-origin-resource-policy": "cross-origin",
    });
    expect(Buffer.from(await answer.arrayBuffer())).toEqual(PICTURE);
  });

  it("isn't sent again to whoever has it, nor to whoever asks for its head", async () => {
    await posted("hello");
    const url = await coverOf("hello");
    const etag = (await server.get(url)).headers.get("etag")!;
    const again = await server.get(url, {
      headers: { "if-none-match": `"other", W/${etag}` },
    });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe("");
    const head = await server.get(url, { method: "HEAD" });
    expect(head.headers.get("content-length")).toBe("1000");
    expect(await head.text()).toBe("");
  });

  it("that came from another server is served from Masthead's own copy", async () => {
    world.showing.at = () => PICTURE.toString("base64");
    const id = await world.post({
      ...{ to: [["blog", "MAIN"]], slug: "pictures" },
      body: "![cat](https://a.example/cat.png)",
    });
    await world.at("09:00", id);
    const article = await world.articles.one((await world.blog())!, "pictures");
    const [url] = /https:\/\/[^"]+\.png/.exec(article!.html)!;
    const answer = await server.get(url, { headers: { range: "bytes=1-" } });
    expect(answer.status).toBe(206);
    expect(Buffer.from(await answer.arrayBuffer())).toEqual(
      PICTURE.subarray(1),
    );
  });
});

describe("nobody gets a file", () => {
  const isGone = async (address: string) => {
    const answer = await server.get(address);
    expect(answer.status, address).toBe(404);
    expect(answer.headers.get("cache-control")).toBe("no-store");
    expect(await answer.text()).toBe("");
  };

  it("of a post whose time hasn't come, not even with its name", async () => {
    store(REF, PICTURE);
    const steps = cover(REF, PICTURE.length);
    const id = await world.post({ to: [["blog", "MAIN"]], slug: "a", steps });
    await world.ledger.addFile({
      ...world.file(id, `ref:${REF}`),
      name: `${"n".repeat(24)}.png`,
    });
    await world.at("08:59", id);
    await isGone(`${"n".repeat(24)}.png`);
  });

  it("with a name that only the publisher knows, as long as it went to the blog alone", async () => {
    const id = await posted("hello");
    expect(await status(await coverOf("hello"))).toBe(200);
    await isGone(await nameIn(id, "blog"));
  });

  it("with a name that is none", async () => {
    await posted("hello");
    for (const name of [
      ...["", "x", "..", "../../etc/passwd", "a\0b.png", "%", "'; drop"],
      ...[`${"a".repeat(24)}.png`, `${"a".repeat(24)}.svg`, "a".repeat(5000)],
    ]) {
      await isGone(name);
    }
  });

  it("of an article that was taken down", async () => {
    const id = await posted("hello");
    const url = await coverOf("hello");
    await takeOff(id);
    await isGone(url);
  });

  it("while the blog is switched off", async () => {
    await posted("hello");
    const url = await coverOf("hello");
    await world.enable("blog", false);
    await isGone(url);
  });

  it("that the Switchboard has lost, and hears no reason", async () => {
    await posted("hello");
    const url = await coverOf("hello");
    stored.clear();
    await isGone(url);
  });
});

describe("a file that may be out on a channel", () => {
  it("stays when the post is published anew, whatever becomes of that", async () => {
    world.engine.fate = () => unclear(true);
    const id = await posted("one", { to: [[x, "POST"]] });
    const url = world.engine.arrived[0].input.media[0].url;
    expect(await status(url)).toBe(200);
    // Nobody knows whether it is there, and it is left out.
    await world.says(id, x, "SKIPPED");
    const who = (by: string) => ({
      ...{ by: { id: by }, at: new Date().toISOString() },
    });
    await world.api.write(
      id,
      Post.actions.editContent({ body: "Better.", ...who(PEOPLE.author) }),
      Post.actions.setCover({ mediaId: null, ...who(PEOPLE.author) }),
      Post.actions.submit(who(PEOPLE.author)),
    );
    await world.approve(id);
    await world.schedule(id, day("09:10"));
    await world.at("09:10", id);
    expect(world.stateOf(id).publishRound).toBe(2);
    expect(await status(url)).toBe(200);
  });
});

describe("a file that is used twice", () => {
  it("stays for the other post when one is taken down", async () => {
    const [one, other] = [await posted("one"), await posted("other")];
    const [gone, stays] = [await coverOf("one"), await coverOf("other")];
    expect(gone).not.toBe(stays);
    expect(await status(stays)).toBe(200);
    await takeOff(one);
    expect(await status(gone)).toBe(404);
    expect(await status(stays)).toBe(200);
    expect(world.stateOf(other).offBlogAt).toBeNull();
  });

  it("stays for another channel of the post, under that one's name", async () => {
    const id = await posted("one", {
      to: [
        ["blog", "MAIN"],
        [x, "POST", { text: "Own words" }],
      ],
    });
    const channels = world.engine.arrived[0].input.media[0].url;
    const readers = await coverOf("one");
    expect(channels).not.toBe(readers);
    await takeOff(id);
    expect(await status(readers)).toBe(404);
    expect(await status(channels)).toBe(200);
    // It stays there for good, and nobody has to ask again.
    const { headers } = await server.get(channels);
    expect(headers.get("cache-control")).toBe(
      "public, max-age=31536000, immutable",
    );
  });

  it("goes to a channel only once that is handed the post", async () => {
    let name = "";
    const seen: number[] = [];
    world.engine.fate = async ({ input }) => {
      name = input.media[0].url;
      seen.push(await status(name));
      return SENT;
    };
    store(REF, PICTURE);
    const id = await world.post({
      to: [
        ["blog", "MAIN"],
        [x, "TEASER", { delayMinutes: 60 }],
      ],
      ...{ slug: "later", steps: cover(REF, PICTURE.length) },
    });
    await world.at("09:00", id);
    // The blog has it, and the teaser waits.
    const raw = await nameIn(id, x);
    expect(await status(raw)).toBe(404);
    await world.at("10:00", id);
    expect(name).toContain(raw);
    expect(seen).toEqual([200]);
  });

  it("is there for one that may be out, and not for one that was refused", async () => {
    world.engine.fate = () => unclear(true);
    const id = await posted("may-be", {
      to: [[x, "POST", { text: "Own words" }]],
    });
    expect(await status(await nameIn(id, x))).toBe(200);
    world.engine.fate = () => REFUSED;
    const other = await posted("refused", {
      to: [[x, "POST", { text: "Own words" }]],
    });
    expect(world.deliveryOf(other, x).status).toBe("FAILED");
    expect(await status(await nameIn(other, x))).toBe(404);
  });

  it("is there for whoever publishes by hand, once it is their turn", async () => {
    const letter = await world.channel("substack", "https://d.substack.com");
    const id = await posted("hand", {
      to: [
        ["blog", "MAIN"],
        [letter, "COPY", { delayMinutes: 60 }],
      ],
    });
    const name = await nameIn(id, letter);
    expect(world.deliveryOf(id, letter).status).toMatch(/QUEUED|WAITING/);
    expect(await status(name)).toBe(404);
    await world.at("10:02", id);
    expect(world.deliveryOf(id, letter).status).toBe("NEEDS_ACTION");
    expect(await status(name)).toBe(200);
    await world.says(id, letter, "SKIPPED");
    expect(await status(name)).toBe(404);
  });

  it("isn't there for a place whose turn comes after another's", async () => {
    const [letter, later] = [
      await world.channel("substack", "https://d.substack.com"),
      await world.channel("substack", "https://e.substack.com"),
    ];
    const OTHER: Ref = `attachment://v1:${"cd".repeat(32)}`;
    store(REF, PICTURE);
    store(OTHER, PICTURE);
    const [first] = cover(REF, PICTURE.length);
    const [second] = cover(OTHER, PICTURE.length);
    Object.assign(second.input as object, { id: "other" });
    const own = { delayMinutes: 60, mediaId: "other" };
    const id = await world.post({
      to: [
        [letter, "MAIN"],
        [later, "COPY", own],
      ],
      ...{ slug: "turns", steps: [first, second, cover(REF, 1)[1]] },
    });
    await world.at("09:00", id);
    await world.at("09:01", id);
    const names = [await nameIn(id, letter), await nameIn(id, later)];
    expect(names[0]).not.toBe(names[1]);
    expect(await Promise.all(names.map(status))).toEqual([200, 404]);
  });

  it("ends with a post that is a draft again", async () => {
    const letter = await world.channel("substack", "https://d.substack.com");
    const id = await posted("draft", { to: [[letter, "MAIN"]] });
    const name = await nameIn(id, letter);
    expect(await status(name)).toBe(200);
    await world.says(id, letter, "SKIPPED");
    expect(world.stateOf(id).status).toBe("DRAFT");
    expect(await status(name)).toBe(404);
  });
});

describe("a part of a file", () => {
  it("is what a player asks for", async () => {
    await posted("hello");
    const url = await coverOf("hello");
    for (const [range, from, to] of [
      ...([["bytes=0-0", 0, 1]] as const),
      ...([["bytes=0-499", 0, 500]] as const),
      ...([["bytes=500-", 500, 1000]] as const),
      ...([["bytes=-7", 993, 1000]] as const),
      ...([["bytes=990-5000", 990, 1000]] as const),
      ...([["bytes=-5000", 0, 1000]] as const),
    ]) {
      const answer = await server.get(url, { headers: { range } });
      expect(answer.status, range).toBe(206);
      expect(answer.headers.get("content-range")).toBe(
        `bytes ${from}-${to - 1}/1000`,
      );
      expect(answer.headers.get("content-length")).toBe(String(to - from));
      expect(Buffer.from(await answer.arrayBuffer())).toEqual(
        PICTURE.subarray(from, to),
      );
    }
  });

  it("isn't there after its end", async () => {
    await posted("hello");
    const headers = { range: "bytes=1000-" };
    const answer = await server.get(await coverOf("hello"), { headers });
    expect(answer.status).toBe(416);
    expect(answer.headers.get("content-range")).toBe("bytes */1000");
  });

  it("is all of it for a wish that is none, and for another version", async () => {
    await posted("hello");
    const url = await coverOf("hello");
    const wishes: Record<string, string>[] = [
      ...[{ range: "bytes=5-1" }, { range: "bytes=0-1,4-5" }],
      ...[{ range: "lines=1-2" }, { range: "bytes=-" }, { range: "bytes=a-" }],
      { range: "bytes=0-1", "if-range": '"other"' },
    ];
    for (const headers of wishes) {
      const answer = await server.get(url, { headers });
      expect(answer.status, JSON.stringify(headers)).toBe(200);
      expect((await answer.arrayBuffer()).byteLength).toBe(1000);
    }
  });

  it("is reckoned right for any wish", () => {
    for (let turn = 0; turn < 2000; turn++) {
      const size = 1 + Math.floor(Math.random() * 50);
      const [a, b] = [0, 0].map(() => Math.floor(Math.random() * 60));
      const all = Array.from({ length: size }, (_, i) => i);
      const wish = [`${a}-${b}`, `${a}-`, `-${b}`][turn % 3];
      const wanted =
        turn % 3 === 2
          ? all.slice(-b || size)
          : all.slice(a, turn % 3 === 0 ? b + 1 : size);
      const range = rangeOf(`bytes=${wish}`, size);
      if (turn % 3 === 0 && b < a) expect(range).toBeUndefined();
      else if (range === "none") expect(wanted).toEqual([]);
      else expect(all.slice(range!.start, range!.end + 1)).toEqual(wanted);
    }
  });
});

describe("a large video", () => {
  const MB = 1024 * 1024;
  const SIZE = 100 * MB;
  let pulled = 0;
  let isCancelled = false;

  async function video() {
    pulled = 0;
    isCancelled = false;
    sizes.set(REF, SIZE);
    const chunk = Buffer.alloc(64 * 1024, 7);
    stored.set(REF, () => {
      let left = SIZE;
      return new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            if (left === 0) return controller.close();
            left -= chunk.length;
            pulled += chunk.length;
            controller.enqueue(chunk);
          },
          cancel() {
            isCancelled = true;
          },
        },
        { highWaterMark: 0 },
      );
    });
    const id = await world.post({
      ...{ to: [["blog", "MAIN"]], slug: "film" },
      steps: cover(REF, SIZE, "video/mp4"),
    });
    await world.at("09:00", id);
    return coverOf("film");
  }

  it("is read no further than somebody watches", async () => {
    const url = await video();
    expect(url).toMatch(/\.mp4$/);
    await new Promise<void>((done) => {
      const path = `/${url.split("/").at(-1)}`;
      const request = http.get({ host: "127.0.0.1", port: server.port, path });
      request.on("response", (response) => {
        expect(response.headers["content-type"]).toBe("video/mp4");
        expect(response.headers["content-length"]).toBe(String(SIZE));
        response.once("data", () => {
          response.pause();
          setTimeout(() => {
            request.destroy();
            done();
          }, 300);
        });
      });
      request.on("error", () => {});
    });
    // What the connection holds, and by far not all.
    expect(pulled).toBeLessThan(20 * MB);
    await vi.waitFor(() => expect(isCancelled).toBe(true));
  });

  it("is sent whole without being held", async () => {
    const url = await video();
    const before = process.memoryUsage().rss;
    let most = 0;
    const answer = await server.get(url, {
      headers: { range: "bytes=-1048576" },
    });
    let length = 0;
    for await (const part of answer.body!) {
      length += (part as Uint8Array).length;
      most = Math.max(most, process.memoryUsage().rss - before);
    }
    expect(length).toBe(MB);
    expect(pulled).toBe(SIZE);
    expect(most).toBeLessThan(60 * MB);
  });
});

describe("many readers at once", () => {
  const MB = 1024 * 1024;
  /** Long enough for all to have asked, also on a busy computer. */
  const IDLE = 9000;
  const PATIENT = { most: 300, stalled: 60_000, idle: IDLE };

  /** An article with a picture that was copied from another server. */
  async function copied(size: number): Promise<string> {
    const data = randomBytes(size).toString("base64");
    world.showing.at = () => data;
    const id = await world.post({
      ...{ to: [["blog", "MAIN"]], slug: "large" },
      body: "![cat](https://a.example/cat.png)",
    });
    await world.at("09:00", id);
    const article = await world.articles.one((await world.blog())!, "large");
    return /[\w-]{24}\.png/.exec(article!.html)![0];
  }
  /** Asks for the file and reads nothing. */
  function deaf(name: string) {
    const socket = connect(server.port, "127.0.0.1");
    let status = "";
    socket.on("error", () => {});
    socket.once("readable", () => {
      status = String(socket.read(12) ?? "").slice(9);
    });
    socket.write(`GET /${name} HTTP/1.0\r\nHost: x\r\n\r\n`);
    return { socket, status: () => status };
  }

  it("who read nothing hold one picture in memory, and are let go in time", async () => {
    await server.stop();
    server = await serve(mediaHandler(world, { answers: PATIENT }));
    const name = await copied(8 * MB);
    const held = () => {
      const { external, arrayBuffers } = process.memoryUsage();
      return Math.max(external, arrayBuffers);
    };
    const before = held();
    const from = performance.now();
    const all = Array.from({ length: 500 }, () => deaf(name));
    await vi.waitFor(
      () => expect(all.every((one) => one.status() !== "")).toBe(true),
      { timeout: IDLE },
    );
    const answered = performance.now() - from;
    // One picture, and what the connections have on their way.
    expect(held() - before).toBeLessThan(120 * MB);
    const statuses = all.map((one) => one.status());
    expect(statuses.filter((one) => one === "200")).toHaveLength(300);
    expect(statuses.filter((one) => one === "503")).toHaveLength(200);
    await vi.waitFor(async () => expect(await server.connected()).toBe(0), {
      timeout: 2 * IDLE,
    });
    expect(performance.now() - from).toBeLessThan(answered + IDLE + 1000);
    for (const { socket } of all) socket.destroy();
    // Whoever reads gets it, and the time limit doesn't count for them.
    const answer = await server.get(name);
    expect((await answer.arrayBuffer()).byteLength).toBe(8 * MB);
  }, 40_000);

  it("don't keep others from a file while they stand still", async () => {
    await server.stop();
    const answers = { most: 5, stalled: 2000, idle: 60_000 };
    server = await serve(mediaHandler(world, { answers }));
    const name = await copied(8 * MB);
    const all = Array.from({ length: 5 }, () => deaf(name));
    await vi.waitFor(() =>
      expect(all.every((one) => one.status() === "200")).toBe(true),
    );
    const early = await server.get(name);
    expect(early.status).toBe(503);
    expect(early.headers.get("retry-after")).toBe("5");
    await new Promise((go) => setTimeout(go, 2100));
    const answer = await server.get(name);
    expect((await answer.arrayBuffer()).byteLength).toBe(8 * MB);
    for (const { socket } of all) socket.destroy();
  });

  it("leave nothing behind if they are gone before the answer, or it is too late", async () => {
    await server.stop();
    const gate = createGate({ atOnce: 1, waiting: 5, limit: 60 });
    const answers = { most: 1, stalled: 60_000, idle: 60_000 };
    server = await serve(mediaHandler(world, { gate, answers }));
    await posted("hello");
    const url = await coverOf("hello");
    const open = stored.get(REF)!;
    let cancelled = 0;
    stored.set(REF, () => {
      return new ReadableStream({
        async pull(controller) {
          await new Promise((go) => setTimeout(go, 120));
          controller.enqueue(PICTURE);
        },
        cancel: () => void cancelled++,
      });
    });
    expect(await status(url)).toBe(503);
    await vi.waitFor(() => expect(cancelled).toBe(1));
    // Its place is free again.
    stored.set(REF, open);
    expect(await status(url)).toBe(200);
    const name = `/${url.split("/").at(-1)}`;
    const request = http.get({
      ...{ host: "127.0.0.1", port: server.port, path: name },
    });
    request.on("error", () => {});
    request.on("socket", (socket) => setTimeout(() => socket.destroy(), 1));
    await new Promise((go) => setTimeout(go, 100));
    expect(await status(url)).toBe(200);
  });

  it("wait at the gate for the search, and are turned away if it is full", async () => {
    await server.stop();
    const gate = createGate({ atOnce: 1, waiting: 0 });
    server = await serve(mediaHandler(world, { gate }));
    await posted("hello");
    const url = await coverOf("hello");
    let go = () => {};
    const busy = gate.run(() => new Promise<void>((resolve) => (go = resolve)));
    const answer = await server.get(url);
    expect(answer.status).toBe(503);
    expect(answer.headers.get("retry-after")).toBe("5");
    go();
    await busy;
    expect(await status(url)).toBe(200);
  });
});
