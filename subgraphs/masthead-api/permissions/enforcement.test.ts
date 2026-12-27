import { PGlite } from "@electric-sql/pglite";
import { driveDocumentType } from "@powerhousedao/shared/document-drive";
import { createTestApi, NEW, PEOPLE, refusal } from "../testing.js";
import { Permissions } from "../testing-permissions.js";
import {
  ALL_FLAGS,
  createTestReactor,
  newSigner,
  SWITCHBOARD_WALLET,
  type TestReactor,
} from "../testing-reactor.js";
import { enforcement, testPermissions } from "./enforcement.js";
import { findAll } from "./find.js";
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
    [{ signedIn: false }, [/`ph login`/]],
    [{ policy: "ADMIN_ONLY", signedIn: false }, [/DOCUMENT_PERM/, /ph login/]],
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
        refusal("NOT_READY", /ph login/),
      );
    }
    expect(api.snapshot()).toEqual(before);
    await expect(
      api.run("mastheadMe", { driveId }, PEOPLE.admin),
    ).resolves.toMatchObject({
      mayCreate: false,
      reason: expect.stringMatching(/ph login/) as string,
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
    "doesn't with %o, and nothing is created to find that out",
    async (flags) => {
      const reactor = await start({ flags });
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      await testPermissions();
      // Anybody may ask, as often as they like.
      for (let n = 0; n < 3; n++) {
        await expect(enforcement()).resolves.toEqual(REFUSES);
        await reactor.run("mastheadFeatures");
      }
      expect(count(reactor)).toBe(0);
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
    const [probe, ...others] = await findAll("masthead/post");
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
