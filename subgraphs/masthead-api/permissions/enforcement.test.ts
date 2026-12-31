import { PGlite } from "@electric-sql/pglite";
import { driveDocumentType } from "@powerhousedao/shared/document-drive";
import type { MockInstance } from "vitest";
import { ENFORCES } from "../testing-reactor.js";
import { createTestApi, NEW, PEOPLE, refusal } from "../testing.js";
import { Permissions } from "../testing-permissions.js";
import {
  ALL_FLAGS,
  createTestReactor,
  newSigner,
  SWITCHBOARD_WALLET,
  type TestReactor,
  type TestSigner,
} from "../testing-reactor.js";
import { start as begin } from "../start.js";
import { enforcement, testPermissions } from "./enforcement.js";
import { findPublication } from "./find.js";
import { systemDrive } from "./system-drive.js";

describe("the settings", () => {
  const missing = (api: ReturnType<typeof createTestApi>) =>
    api.run<{ ready: boolean; missing: string[] }>("mastheadFeatures");

  it("are all there", async () => {
    await expect(missing(createTestApi())).resolves.toMatchObject({
      ready: true,
      missing: [],
    });
  });

  it.each([
    [
      { policy: "OPEN" },
      [/AUTH_ENABLED=true/, /DOCUMENT_PERMISSIONS_ENABLED=true/],
    ],
    [{ policy: "ADMIN_ONLY" }, [/DOCUMENT_PERMISSIONS_ENABLED=true/]],
    ...(ENFORCES
      ? ([
          [{ signedIn: false }, [/`ph login`/]],
          [
            { policy: "ADMIN_ONLY", signedIn: false },
            [/DOCUMENT_PERM/, /ph login/],
          ],
        ] as const)
      : []),
  ] as const)("say what to do with %o", async (options, expected) => {
    const api = createTestApi({ ...options, admins: [PEOPLE.admin] });
    await expect(missing(api)).resolves.toMatchObject({
      ready: false,
      missing: expected.map((one) => expect.stringMatching(one) as string),
    });
  });

  it("stop every mutation and every other query", async () => {
    const api = createTestApi({ signedIn: false, admins: [PEOPLE.admin] });
    const driveId = api.addDrive({ owner: PEOPLE.admin });
    const before = api.snapshot();
    const values: Record<string, unknown> = {
      ...NEW,
      origin: crypto.randomUUID(),
      driveId,
      id: PEOPLE.author,
      role: "AUTHOR",
      requiredApprovals: 1,
      allowSelfApproval: true,
      weekday: 1,
      time: "09:00",
      destinations: [],
      moduleId: "substack",
      enabled: true,
      channelId: "blog",
      title: "News",
      status: "DRAFT",
      actions: [],
      slotAt: "2099-01-05T08:00:00.000Z",
      postId: "1",
      postA: "1",
      postB: "2",
      seenAt: "2099-01-05T08:00:00.000Z",
      url: "https://a.example/1",
      address: "https://a.example/a.png",
      fields: [],
    };
    expect(api.mutations.length).toBeGreaterThan(15);
    // Those of the AI are tried in `ai-api`.
    const others = api.mutations.filter((one) => !one.startsWith("mastheadAi"));
    const queries = [
      ...["mastheadChannelUse", "mastheadApproved", "mastheadRoom"],
      ...["mastheadOutsideImages", "mastheadOutsideImage"],
    ];
    for (const name of [...others, ...queries]) {
      const args = Object.fromEntries(
        api.argumentsOf(name).map((key) => [key, values[key]]),
      );
      // The swap has another one of this name, and does without.
      if (name === "mastheadReplan") args.seen = [];
      await expect(api.run(name, args, PEOPLE.admin)).rejects.toMatchObject(
        refusal("NOT_READY", /isn't ready here yet/),
      );
    }
    expect(api.snapshot()).toEqual(before);
    await expect(
      api.run("mastheadMe", { driveId }, PEOPLE.admin),
    ).resolves.toMatchObject({
      mayCreate: false,
      reason: expect.stringMatching(/isn't ready here yet/) as string,
    });
  });
});

describe("credentials that nobody checks", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("are as good as no sign-in, except in tests that say so", async () => {
    createTestApi();
    vi.stubEnv("SKIP_CREDENTIAL_VERIFICATION", "true");
    await expect(enforcement()).resolves.toEqual({
      ok: false,
      missing: [
        expect.stringMatching(/SKIP_CREDENTIAL_VERIFICATION/) as string,
      ],
    });
    vi.stubEnv("MASTHEAD_TESTS_TRUST_ANY_SIGN_IN", "true");
    await expect(enforcement()).resolves.toEqual({ ok: true });
  });
});

describe("the reactor", () => {
  const off = {
    documentDecisions: false,
    authEnforcement: false,
    authGroups: false,
    authConditions: false,
  };
  const start = async (
    options: Parameters<typeof createTestReactor>[0] = {},
  ) => {
    const reactor = await createTestReactor({ isTested: false, ...options });
    running.push(reactor);
    return reactor;
  };
  const running: TestReactor[] = [];
  afterEach(async () => {
    for (const reactor of running.splice(0)) await reactor.stop();
  });
  /**
   * How many documents Masthead has made. With some flags off, the reactor hides
   * them from everyone, but not from these tables.
   */
  const count = ({ permissions }: TestReactor) => permissions.protected.size;
  const REFUSES = {
    ok: false,
    missing: [expect.stringMatching(/authConditions.*restart/) as string],
  };

  it("passes with all its flags, and is asked at the start only", async () => {
    const reactor = await start();
    const ask = vi.spyOn(reactor.client.write, "evaluateActions");
    await expect(enforcement()).resolves.toMatchObject({
      missing: [expect.stringMatching(/hasn't tested/) as string],
    });
    await expect(reactor.run("mastheadFeatures")).resolves.toMatchObject({
      ready: false,
    });
    expect(ask).not.toHaveBeenCalled();
    expect(count(reactor)).toBe(0);
    await testPermissions();
    await testPermissions();
    const calls = ask.mock.calls.length;
    await expect(enforcement()).resolves.toEqual({ ok: true });
    expect(ask).toHaveBeenCalledTimes(calls);
    expect(count(reactor)).toBe(3);
  });

  it.each([off, { ...off, documentDecisions: true }])(
    "passes with %o, too, and makes nothing but the API's own drive",
    async (flags) => {
      const reactor = await start({ flags });
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      await testPermissions();
      // Anybody may ask, as often as they like.
      for (let n = 0; n < 3; n++) {
        await expect(enforcement()).resolves.toEqual({ ok: true });
        await reactor.run("mastheadFeatures");
      }
      expect(count(reactor)).toBe(1);
      expect(log).not.toHaveBeenCalled();
      log.mockRestore();
    },
  );

  it.each([
    { ...off, documentDecisions: true, authEnforcement: true },
    { ...ALL_FLAGS, authConditions: false },
    ALL_FLAGS,
  ])("is tested with one document for all starts, with %o", async (flags) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const same = {
      flags,
      database: new PGlite(),
      permissions: new Permissions(),
      server: await newSigner(SWITCHBOARD_WALLET, "switchboard"),
    };
    const counts: number[] = [];
    for (let n = 0; n < 3; n++) {
      const reactor = await start(same);
      await testPermissions();
      await expect(enforcement()).resolves.toEqual(
        flags === ALL_FLAGS ? { ok: true } : REFUSES,
      );
      counts.push(count(reactor));
      await running.pop()?.stop();
    }
    // A drive, a group and a post.
    expect(counts).toEqual([3, 3, 3]);
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it("doesn't pass if it lets somebody act in another's name", async () => {
    const reactor = await start();
    const yes = {
      evaluations: [{ decision: "allow" }, { decision: "allow" }],
      allAllowed: true,
      anyAllowed: true,
      allDenied: false,
      anyDenied: false,
    } as const;
    vi.spyOn(reactor.client.write, "evaluateActions").mockResolvedValue({
      ...yes,
      evaluations: [...yes.evaluations],
    });
    await testPermissions();
    await expect(enforcement()).resolves.toMatchObject({ ok: false });
  });

  it("isn't trusted until the next start if it can't be asked", async () => {
    const reactor = await start();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { write } = reactor.client;
    const ask = write.evaluateActions.bind(write);
    vi.spyOn(write, "evaluateActions").mockImplementation((id, ...rest) =>
      id === "masthead"
        ? ask(id, ...rest)
        : Promise.reject(new Error("database is gone")),
    );
    await testPermissions();
    for (let n = 0; n < 2; n++) {
      await expect(enforcement()).resolves.toEqual({
        ok: false,
        missing: [expect.stringMatching(/its log.*restart/) as string],
      });
    }
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });

  it("is asked about a hidden document, in a drive that is closed", async () => {
    const reactor = await start();
    // Somebody else's drive has the same name, and was there first. They give
    // rights in it to the same names that the API uses for its notes.
    const { read, write } = reactor.client;
    const decoy = await read.newDocument(driveDocumentType, {
      name: "masthead-system",
    });
    await (
      await write.create(decoy)
    ).readable;
    const { permissions } = reactor;
    for (const note of ["masthead:probe", "masthead:masthead-system"]) {
      const { id } = decoy.header;
      await permissions.grantPermission(id, note, "READ", PEOPLE.stranger);
    }
    await testPermissions();
    await expect(enforcement()).resolves.toEqual({ ok: true });
    const driveId = await systemDrive();
    expect(driveId).not.toBe(decoy.header.id);
    expect(permissions.protected.has(driveId)).toBe(true);
    const [probe, ...others] = await reactor.findAll("masthead/post");
    expect(others).toEqual([]);
    expect(permissions.protected.has(probe.header.id)).toBe(true);
    // Not even its name, wherever somebody asks.
    const subject = { address: PEOPLE.stranger };
    const seen = await read.get(driveId, { subject });
    expect(JSON.stringify([seen.header, seen.state])).not.toMatch(
      /masthead-system/,
    );
  });
});

describe("a new key of the Switchboard", () => {
  afterEach(() => vi.unstubAllEnvs());
  const running: TestReactor[] = [];
  let log: MockInstance<typeof console.error>;
  beforeEach(() => {
    log = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(async () => {
    log.mockRestore();
    for (const reactor of running.splice(0)) await reactor.stop();
  });

  /** A Switchboard with a publication, and the same one with whichever key. */
  async function withPublication() {
    const same = { database: new PGlite(), permissions: new Permissions() };
    const server = await newSigner(SWITCHBOARD_WALLET, "switchboard");
    const start = async (signer: TestSigner) => {
      await running.pop()?.stop();
      const options = { ...same, server: signer, isTested: false };
      const reactor = await createTestReactor(options);
      running.push(reactor);
      await testPermissions();
      return reactor;
    };
    const reactor = await start(server);
    const { driveId } = await reactor.create(PEOPLE.admin);
    return { ...same, server, start, reactor, driveId };
  }
  const another = () => newSigner(SWITCHBOARD_WALLET, "switchboard");

  it("isn't ready where the publications belong to another one", async () => {
    const { server, start, permissions, driveId } = await withPublication();
    const before = permissions.protected.size;
    const reactor = await start(await another());
    const features = await reactor.run<{ missing: string[] }>(
      "mastheadFeatures",
    );
    expect(features).toMatchObject({
      ready: false,
      missing: [expect.stringContaining(server.app.key) as string],
    });
    expect(features.missing[0]).toMatch(
      /belong to another key.*[Pp]ut that key back.*keypair\.json.*restart.*lost.*MASTHEAD_LOST_KEYS/,
    );
    await begin();
    expect(log.mock.calls.join()).toContain(server.app.key);
    await expect(reactor.create(PEOPLE.admin)).rejects.toMatchObject(
      refusal("NOT_READY", /isn't ready here yet/),
    );
    // Nothing was made with the wrong key.
    expect(permissions.protected.size).toBe(before);

    // With the right one, all is as it was.
    const again = await start(server);
    await expect(
      again.run("mastheadMe", { driveId }, PEOPLE.admin),
    ).resolves.toMatchObject({ member: { role: "ADMIN" } });
  });

  it("goes on without them once somebody says that the old one is lost", async () => {
    const { server, start, driveId } = await withPublication();
    const signer = await another();
    vi.stubEnv("MASTHEAD_LOST_KEYS", "did:key:zSomethingElse");
    await start(signer);
    await expect(enforcement()).resolves.toMatchObject({ ok: false });
    vi.stubEnv(
      "MASTHEAD_LOST_KEYS",
      `did:key:zSomethingElse, ${server.app.key}`,
    );
    const reactor = await start(signer);
    await expect(enforcement()).resolves.toEqual({ ok: true });
    await expect(
      reactor.run("mastheadMe", { driveId }, PEOPLE.admin),
    ).resolves.toMatchObject({
      member: null,
      reason: expect.stringMatching(/isn't a publication/) as string,
    });
    await reactor.create(PEOPLE.admin);
    // A third key is a new question.
    await start(await another());
    await expect(enforcement()).resolves.toMatchObject({
      missing: [expect.stringContaining(signer.app.key) as string],
    });
  });

  it("is no matter where there are none, or a stranger only says so", async () => {
    const { reactor, start, permissions, driveId } = await withPublication();
    const publication = await findPublication(driveId);
    const { id } = publication!.header;
    await (
      await reactor.client.write.deleteDocument(id)
    ).readable;
    // Somebody's own document, with the note that ours have.
    const theirs = await reactor.addDrive(PEOPLE.stranger);
    for (const { userAddress } of await permissions.getDocumentPermissions(
      id,
    )) {
      await permissions.grantPermission(
        theirs,
        userAddress,
        "READ",
        PEOPLE.stranger,
      );
    }
    await start(await another());
    await expect(enforcement()).resolves.toEqual({ ok: true });
  });
});
