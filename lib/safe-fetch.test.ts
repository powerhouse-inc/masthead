import { execFileSync } from "node:child_process";
import type * as Dns from "node:dns";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { RequestListener } from "node:http";
import { createServer } from "node:https";
import type { AddressInfo, Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";
import { isPublicAddress, safeFetch } from "./safe-fetch.js";

/** What each name resolves to, instead of asking the network. */
const names = vi.hoisted(() => new Map<string, string[][]>());
/** Names that the name server can't look up right now. */
const busy = vi.hoisted(() => new Set<string>());

vi.mock("node:dns", async (original) => {
  const real = await original<typeof Dns>();
  const lookup = (
    name: string,
    _options: unknown,
    done: (error: Error | null, found?: unknown) => void,
  ) => {
    if (busy.has(name)) {
      done(
        Object.assign(new Error(`EAI_AGAIN ${name}`), { code: "EAI_AGAIN" }),
      );
      return;
    }
    const answers = names.get(name);
    // The next question gets the next answer, as with a name that changes.
    const answer =
      answers && answers.length > 1 ? answers.shift() : answers?.[0];
    if (!answer) {
      done(
        Object.assign(new Error(`ENOTFOUND ${name}`), { code: "ENOTFOUND" }),
      );
      return;
    }
    done(
      null,
      answer.map((address) => ({
        address,
        family: address.includes(":") ? 6 : 4,
      })),
    );
  };
  return { ...real, default: { ...real, lookup }, lookup };
});

const seen: string[] = [];
let port = 0;
let answerWith: RequestListener = (_request, response) => response.end("hello");
const server = createServer({}, (request, response) => {
  seen.push(`${request.method} ${request.headers.host} ${request.url}`);
  answerWith(request, response);
});

beforeAll(async () => {
  // Made for this run only, so that no key lies in the project.
  const folder = mkdtempSync(join(tmpdir(), "masthead-cert-"));
  const [key, cert] = [join(folder, "key.pem"), join(folder, "cert.pem")];
  execFileSync(
    "openssl",
    [
      ...[
        "req",
        "-x509",
        "-newkey",
        "ec",
        "-pkeyopt",
        "ec_paramgen_curve:P-256",
      ],
      ...["-nodes", "-days", "2", "-subj", "/CN=example.test"],
      ...["-addext", "subjectAltName=DNS:example.test,DNS:other.test"],
      ...["-keyout", key, "-out", cert],
    ],
    { stdio: "ignore" },
  );
  server.setSecureContext({ key: readFileSync(key), cert: readFileSync(cert) });
  tls.setDefaultCACertificates([
    ...tls.getCACertificates("default"),
    readFileSync(cert, "utf8"),
  ]);
  rmSync(folder, { recursive: true });
  await new Promise<void>((go) => server.listen(0, "127.0.0.1", go));
  ({ port } = server.address() as AddressInfo);
});
afterAll(() => new Promise((go) => server.close(go)));

beforeEach(() => {
  seen.length = 0;
  names.clear();
  names.set("example.test", [["127.0.0.1"]]);
  answerWith = (_request, response) => response.end("hello");
});

/** The bare connections, by the port of the other side. */
const connections = new Map<number | undefined, Socket>();
server.on("connection", (socket: Socket) =>
  connections.set(socket.remotePort, socket),
);
/** Ends a connection as a machine does that goes down. */
const reset = ({ remotePort }: Socket) =>
  connections.get(remotePort)?.resetAndDestroy();

/** Sends exactly these bytes, whatever HTTP says of them. */
const raw =
  (text: string, then: "ends" | "resets" | "stays"): RequestListener =>
  (request) => {
    const { socket } = request;
    // The other side may be gone already.
    socket.on("error", () => undefined);
    socket.write(Buffer.from(text, "latin1"), () => {
      if (then === "ends") socket.end();
      // What was sent arrives first.
      if (then === "resets") setTimeout(() => reset(socket), 20);
    });
  };

const here = (path = "/") => `https://example.test:${port}${path}`;
const allowPrivate = { allowPrivate: true };

describe("an address that somebody pasted", () => {
  it("is fetched over https", async () => {
    answerWith = (_request, response) =>
      response.writeHead(404, { "x-extra": "yes" }).end("not here");
    const answer = await safeFetch(here("/post?a=1"), {}, allowPrivate);
    expect(answer.status).toBe(404);
    expect(answer.headers.get("x-extra")).toBe("yes");
    expect(await answer.text()).toBe("not here");
    expect(seen).toEqual([`GET example.test:${port} /post?a=1`]);
  });

  it.each([
    "http://example.test/",
    "ftp://example.test/",
    "file:///etc/passwd",
    "example.test",
    "",
    "https://ada:hunter2@example.test/",
  ])("is refused unless it is plain https: %s", async (url) => {
    const failure = await safeFetch(url, {}, allowPrivate).catch(String);
    expect(failure).toMatch(/^UnsafeAddress: /);
    expect(failure).not.toContain("hunter2");
    expect(seen).toEqual([]);
  });

  it.each([
    ["127.0.0.1"],
    ["127.1.2.3"],
    ["2130706433"],
    ["0x7f.1"],
    ["0.0.0.0"],
    ["169.254.169.254"],
    ["10.0.0.1"],
    ["172.16.0.1"],
    ["192.168.1.1"],
    ["100.64.0.1"],
    ["198.18.0.1"],
    ["224.0.0.1"],
    ["255.255.255.255"],
    ["[::1]"],
    ["[::]"],
    ["[::ffff:127.0.0.1]"],
    ["[::ffff:a9fe:a9fe]"],
    ["[::7f00:1]"],
    ["[64:ff9b::7f00:1]"],
    ["[2002:7f00:1::]"],
    ["[2001::1]"],
    ["[fd00::1]"],
    ["[fe80::1]"],
    ["[fec0::1]"],
    ["[ff02::1]"],
  ])("isn't fetched from a private one, %s", async (host) => {
    await expect(safeFetch(`https://${host}:${port}/`)).rejects.toMatchObject({
      name: "UnsafeAddress",
      message: expect.stringMatching(/private/) as string,
    });
    expect(seen).toEqual([]);
  });

  it.each([
    [["127.0.0.1"]],
    [["::1"]],
    [["::ffff:10.0.0.1"]],
    [["169.254.169.254"]],
    [["93.184.216.34", "10.0.0.1"]],
  ])("isn't fetched if its name leads to %s", async (addresses) => {
    names.set("example.test", [addresses]);
    await expect(safeFetch(here())).rejects.toThrow(/private/);
    expect(seen).toEqual([]);
  });

  it("goes to the address that was checked, and asks for no other", async () => {
    // Nobody listens at the second one, which a second question would get.
    names.set("example.test", [["127.0.0.1"], ["127.0.0.9"]]);
    const answer = await safeFetch(here(), {}, allowPrivate);
    expect(await answer.text()).toBe("hello");
    expect(names.get("example.test")).toEqual([["127.0.0.9"]]);
  });

  it("isn't followed anywhere else", async () => {
    names.set("other.test", [["127.0.0.1"]]);
    answerWith = (_request, response) =>
      response.writeHead(302, { location: "https://other.test/" }).end();
    const answer = await safeFetch(here(), {}, allowPrivate);
    expect(answer.status).toBe(302);
    expect(answer.headers.get("location")).toBe("https://other.test/");
    expect(seen).toHaveLength(1);
  });

  it("needs a certificate for its name", async () => {
    names.set("wrong.test", [["127.0.0.1"]]);
    const url = `https://wrong.test:${port}/`;
    await expect(safeFetch(url, {}, allowPrivate)).rejects.toThrow();
    expect(seen).toEqual([]);
  });

  it("can be asked for its head only, and answer without a body", async () => {
    answerWith = (_request, response) => response.writeHead(204).end();
    const init = { method: "HEAD" as const, headers: { "x-from": "masthead" } };
    const answer = await safeFetch(here(), init, allowPrivate);
    expect(answer.status).toBe(204);
    expect(answer.body).toBeNull();
    expect(seen).toEqual([`HEAD example.test:${port} /`]);
  });

  it("can be sent something, byte for byte", async () => {
    const bodies: string[] = [];
    answerWith = (request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const { "content-type": type, "content-length": length } =
          request.headers;
        bodies.push(`${type} ${length} ${Buffer.concat(chunks).toString()}`);
        response.writeHead(202).end();
      });
    };
    const answer = await safeFetch(
      here("/refresh"),
      {
        method: "POST",
        body: '{"name":"Grüße"}',
        headers: { "content-type": "application/json" },
      },
      allowPrivate,
    );
    expect(answer.status).toBe(202);
    expect(seen).toEqual([`POST example.test:${port} /refresh`]);
    expect(bodies).toEqual(['application/json 18 {"name":"Grüße"}']);
  });

  it("is sent nothing if it is private", async () => {
    const sent = safeFetch(here(), { method: "POST", body: "secret" });
    await expect(sent).rejects.toThrow(/private address/);
    expect(seen).toEqual([]);
  });

  it("has a deadline, also while it sends its text", async () => {
    answerWith = (_request, response) => {
      response.writeHead(200);
      response.write("a first part");
    };
    const signal = AbortSignal.timeout(300);
    const answer = await safeFetch(here(), { signal }, allowPrivate);
    await expect(answer.text()).rejects.toThrow();
  });

  it("is no page if it broke off, also one that doesn't say its length", async () => {
    // Without a length, only the end of the connection ends the text.
    answerWith = raw("HTTP/1.1 200 OK\r\n\r\nonly the beginning", "stays");
    const signal = AbortSignal.timeout(300);
    const answer = await safeFetch(here(), { signal }, allowPrivate);
    await expect(answer.text()).rejects.toThrow(/broke off/);
    answerWith = raw("HTTP/1.1 200 OK\r\n\r\nonly the beginning", "resets");
    const lost = await safeFetch(here(), {}, allowPrivate);
    await expect(lost.text()).rejects.toThrow(/broke off/);
    // While this one is whole.
    answerWith = raw("HTTP/1.1 200 OK\r\n\r\nall of it", "ends");
    const whole = await safeFetch(here(), {}, allowPrivate);
    expect(await whole.text()).toBe("all of it");
  });

  it("can't fill the memory", async () => {
    answerWith = (_request, response) => {
      const more = () => {
        while (!response.destroyed && response.write("x".repeat(65_536)));
        if (!response.destroyed) response.once("drain", more);
      };
      more();
    };
    const answer = await safeFetch(here(), {}, allowPrivate);
    await expect(answer.text()).rejects.toThrow(/too long/);
  });

  describe("lets go of its connection soon", () => {
    /** A page that goes on for as long as somebody takes it. */
    const endless =
      (head: string): RequestListener =>
      ({ socket }) => {
        socket.on("error", () => undefined);
        socket.write(`${head}\r\n\r\n`);
        const more = () => {
          while (!socket.destroyed && socket.write("x".repeat(65_536)));
          if (!socket.destroyed) socket.once("drain", more);
        };
        more();
      };
    /** Fetches, and gives the answer with the server's side of the line. */
    async function fetched(answer: RequestListener, method?: "HEAD") {
      let line: Socket | undefined;
      answerWith = (request, response) => {
        line = request.socket;
        answer(request, response);
      };
      const signal = AbortSignal.timeout(20_000);
      const init = { signal, ...(method && { method }) };
      const response = await safeFetch(here(), init, allowPrivate);
      return { response, line: line as Socket };
    }
    const isClosed = (line: Socket, withinMs: number) =>
      vi.waitFor(() => expect(line.destroyed).toBe(true), withinMs);

    it("after a status that has no text, whatever comes with it", async () => {
      for (const status of [204, 205, 304]) {
        const { response, line } = await fetched(
          endless(`HTTP/1.1 ${status} No text`),
        );
        expect(response.status).toBe(status);
        expect(await response.text()).toBe("");
        await isClosed(line, 1000);
        // Some of it is on its way already, but it doesn't go on.
        expect(line.bytesWritten).toBeLessThan(20 * 1024 * 1024);
      }
    });

    it("after a question for the head only", async () => {
      const head = "HTTP/1.1 200 OK\r\ncontent-length: 5";
      const { response, line } = await fetched(
        raw(`${head}\r\n\r\n`, "stays"),
        "HEAD",
      );
      expect(response.headers.get("content-length")).toBe("5");
      expect(await response.text()).toBe("");
      await isClosed(line, 1000);
    });

    it.each([
      ["a long page", endless("HTTP/1.1 200 OK")],
      ["one that has stopped", raw("HTTP/1.1 200 OK\r\n\r\nand", "stays")],
    ])("when somebody has enough of %s", async (_what, answer) => {
      const unread = await fetched(answer);
      await unread.response.body?.cancel();
      await isClosed(unread.line, 1000);

      const begun = await fetched(answer);
      const reader = begun.response.body!.getReader();
      expect((await reader.read()).done).toBe(false);
      // It may be waiting for the next part.
      void reader.read().catch(() => undefined);
      await reader.cancel();
      await isClosed(begun.line, 1000);
    });

    it.each([
      ["a long page", endless("HTTP/1.1 200 OK")],
      ["one that has stopped", raw("HTTP/1.1 200 OK\r\n\r\nand", "stays")],
      [
        "a whole one",
        raw("HTTP/1.1 200 OK\r\ncontent-length: 3\r\n\r\nand", "stays"),
      ],
    ])("when nobody reads %s", async (_what, answer) => {
      const unread = await fetched(answer);
      await isClosed(unread.line, 4000);

      const begun = await fetched(answer);
      const reader = begun.response.body!.getReader();
      expect((await reader.read()).done).toBe(false);
      await isClosed(begun.line, 4000);
    });

    it("but not while somebody reads slowly", async () => {
      const parts = 6;
      const { response } = await fetched(({ socket }) => {
        socket.write("HTTP/1.1 200 OK\r\n\r\n");
        let sent = 0;
        const timer = setInterval(() => {
          socket.write("part ");
          if (++sent < parts) return;
          clearInterval(timer);
          socket.end();
        }, 600);
      });
      expect(await response.text()).toBe("part ".repeat(parts));
    });

    it("and what was whole by then can still be read", async () => {
      const { response, line } = await fetched(
        raw("HTTP/1.1 200 OK\r\ncontent-length: 5\r\n\r\nhello", "stays"),
      );
      await isClosed(line, 4000);
      expect(await response.text()).toBe("hello");
    });
  });

  it("says plainly when nobody has the name", async () => {
    await expect(safeFetch("https://nobody.test/")).rejects.toMatchObject({
      name: "UnsafeAddress",
      message: "nobody.test can't be found. Check the address.",
    });
  });

  it("doesn't say so while the name server doesn't answer", async () => {
    busy.add("later.test");
    names.set("empty.test", [[]]);
    for (const name of ["later.test", "empty.test"]) {
      await expect(safeFetch(`https://${name}/`)).rejects.not.toMatchObject({
        name: "UnsafeAddress",
      });
    }
  });
});

describe("a server that answers oddly", () => {
  const fails: unknown[] = [];
  const note = (error: unknown) => fails.push(error);
  // Any of these would stop the Switchboard.
  beforeAll(() => {
    process.on("uncaughtExceptionMonitor", note);
    process.on("unhandledRejection", note);
  });
  afterAll(() => {
    process.off("uncaughtExceptionMonitor", note);
    process.off("unhandledRejection", note);
  });
  beforeEach(() => void fails.splice(0));

  /** Fetches, and then reads the text or leaves it. Never waits for long. */
  const fetched = async (isRead: boolean) => {
    const signal = AbortSignal.timeout(500);
    const answer = await safeFetch(here(), { signal }, allowPrivate);
    return isRead ? { answer, text: await answer.text() } : { answer };
  };
  const settled = () => new Promise((go) => setTimeout(go, 50));

  it.each([999, 600, 700])(
    "with a status that doesn't exist: %d",
    async (status) => {
      answerWith = raw(`HTTP/1.1 ${status} Denied\r\n\r\nno`, "ends");
      await expect(fetched(true)).rejects.toMatchObject({
        name: "OddAnswer",
        message: expect.stringContaining(String(status)) as string,
      });
      await settled();
      expect(fails).toEqual([]);
    },
  );

  const HEAD = "HTTP/1.1 200 OK\r\n";
  it.each([
    ["no HTTP", "SSH-2.0-OpenSSH_9.6\r\n"],
    ["nothing", ""],
    ["a status of no digits", "HTTP/1.1 abc OK\r\n\r\n"],
    ["a status of four digits", "HTTP/1.1 2000 OK\r\n\r\n"],
    ["a status of 0", "HTTP/1.1 000 OK\r\n\r\n"],
    ["a status of 99", "HTTP/1.1 099 OK\r\n\r\n"],
    [
      "another protocol",
      "HTTP/1.1 101 Switching\r\nconnection: upgrade\r\nupgrade: websocket\r\n\r\n",
    ],
    ["only a first word", "HTTP/1.1 100 Continue\r\n\r\n"],
    ["half a head", `${HEAD}content-ty`],
    ["a header without a name", `${HEAD}: x\r\n\r\nhello`],
    ["a header with a space in its name", `${HEAD}a b: x\r\n\r\nhello`],
    ["a header with a NUL", `${HEAD}x-a: a\0b\r\n\r\nhello`],
    [
      "two lengths",
      `${HEAD}content-length: 1\r\ncontent-length: 5\r\n\r\nhello`,
    ],
    ["a length of no number", `${HEAD}content-length: many\r\n\r\nhello`],
    ["less than its length", `${HEAD}content-length: 50\r\n\r\nhello`],
    ["a chunk of no size", `${HEAD}transfer-encoding: chunked\r\n\r\nzz\r\n`],
    ["half a chunk", `${HEAD}transfer-encoding: chunked\r\n\r\n50\r\nhello`],
    ["a head that never ends", `${HEAD}x-long: ${"x".repeat(100_000)}`],
  ])("with %s", async (_what, text) => {
    for (const end of ["ends", "resets"] as const) {
      for (const isRead of [true, false]) {
        answerWith = raw(text, end);
        const failure = await fetched(isRead).then(
          () => undefined,
          (error: unknown) => error,
        );
        if (isRead) expect(failure).toBeInstanceOf(Error);
        await settled();
        expect(fails).toEqual([]);
      }
    }
  });

  it.each([
    ["letters past ASCII", `${HEAD}x-a: Gr\xfc\xdfe\r\n\r\nhello`, "hello"],
    [
      "the same header often",
      `${HEAD}${"set-cookie: a=1\r\n".repeat(90)}\r\nhello`,
      "hello",
    ],
    [
      "an encoding nobody asked for",
      `${HEAD}content-encoding: gzip\r\n\r\nhello`,
      "hello",
    ],
    [
      "an encoding that doesn't exist",
      `${HEAD}content-encoding: x-rot13\r\n\r\nhello`,
      "hello",
    ],
    [
      "an unknown transfer",
      `${HEAD}transfer-encoding: rot13\r\n\r\nhello`,
      "hello",
    ],
    [
      "letters that aren't UTF-8",
      `${HEAD}content-type: text/html; charset=nope\r\n\r\n\xff`,
      "\ufffd",
    ],
    [
      "text where none belongs",
      "HTTP/1.1 204 No\r\ncontent-length: 5\r\n\r\nhello",
      "",
    ],
    [
      "a first word before the answer",
      `HTTP/1.1 103 Early\r\nlink: x\r\n\r\n${HEAD}\r\nhello`,
      "hello",
    ],
  ])("but can be read, with %s", async (_what, text, expected) => {
    answerWith = raw(text, "ends");
    expect((await fetched(true)).text).toBe(expected);
    await settled();
    expect(fails).toEqual([]);
  });

  it("with a deadline that passes while nobody reads", async () => {
    answerWith = raw(`${HEAD}\r\nhello`, "stays");
    const { answer } = await fetched(false);
    await new Promise((go) => setTimeout(go, 700));
    expect(fails).toEqual([]);
    await expect(answer.text()).rejects.toThrow();
  });
});

describe("public addresses", () => {
  it.each([
    "93.184.216.34",
    "8.8.8.8",
    "172.32.0.1",
    "2606:2800:220:1:248:1893:25c8:1946",
    "2a00:1450:4001:830::200e",
  ])("include %s", (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it("don't include what is no address", () => {
    expect(isPublicAddress("example.com")).toBe(false);
  });
});
