import { driveDocumentType } from "@powerhousedao/shared/document-drive";
import { createTestApi, PEOPLE, refusal, SET_UP } from "../testing.js";
import {
  ALL_FLAGS,
  createTestReactor,
  newSigner,
  type TestReactor,
} from "../testing-reactor.js";
import { enforcement } from "./enforcement.js";
import { findAll } from "./find.js";
import { systemDrive } from "./system-drive.js";

describe("the settings", () => {
  const missing = (api: ReturnType<typeof createTestApi>) =>
    api.run<{ ready: boolean; missing: string[] }>("mastheadFeatures");

  it("are all there", async () => {
    await expect(missing(createTestApi())).resolves.toEqual({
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
    await expect(missing(api)).resolves.toEqual({
      ready: false,
      missing: expected.map((one) => expect.stringMatching(one) as string),
    });
  });

  it("stop every mutation and every other query", async () => {
    const api = createTestApi({ signedIn: false, admins: [PEOPLE.admin] });
    const driveId = api.addDrive({ owner: PEOPLE.admin });
    const before = api.snapshot();
    const values: Record<string, unknown> = {
      ...SET_UP,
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
    };
    expect(api.mutations.length).toBeGreaterThan(15);
    for (const name of [...api.mutations, "mastheadChannelUse"]) {
      const args = Object.fromEntries(
        api.argumentsOf(name).map((key) => [key, values[key]]),
      );
      await expect(api.run(name, args, PEOPLE.admin)).rejects.toMatchObject(
        refusal("NOT_READY", /ph login/),
      );
    }
    expect(api.snapshot()).toEqual(before);
    await expect(
      api.run("mastheadMe", { driveId }, PEOPLE.admin),
    ).resolves.toMatchObject({
      maySetUp: false,
      reason: expect.stringMatching(/ph login/) as string,
    });
  });
});

describe("the reactor", () => {
  const off = {
    documentDecisions: false,
    authEnforcement: false,
    authGroups: false,
    authConditions: false,
  };
  const start = async (flags: typeof ALL_FLAGS) => {
    const reactor = await createTestReactor({ flags });
    running.push(reactor);
    return reactor;
  };
  const running: TestReactor[] = [];
  afterEach(async () => {
    for (const reactor of running.splice(0)) await reactor.stop();
  });

  it("passes with all its flags, and is asked once", async () => {
    const reactor = await start(ALL_FLAGS);
    const ask = vi.spyOn(reactor.client.write, "evaluateActions");
    await expect(enforcement()).resolves.toEqual({ ok: true });
    await expect(enforcement()).resolves.toEqual({ ok: true });
    expect(ask).toHaveBeenCalledOnce();
  });

  it.each([
    off,
    { ...off, documentDecisions: true },
    { ...off, documentDecisions: true, authEnforcement: true },
    { ...ALL_FLAGS, authConditions: false },
  ])("doesn't with %o", async (flags) => {
    await start(flags);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(enforcement()).resolves.toEqual({
      ok: false,
      missing: [expect.stringMatching(/authConditions.*restart/) as string],
    });
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it("doesn't if it lets somebody act in another's name", async () => {
    const reactor = await start(ALL_FLAGS);
    vi.spyOn(reactor.client.write, "evaluateActions").mockResolvedValueOnce({
      evaluations: [{ decision: "allow" }, { decision: "allow" }],
      allAllowed: true,
      anyAllowed: true,
      allDenied: false,
      anyDenied: false,
    });
    await expect(enforcement()).resolves.toMatchObject({ ok: false });
  });

  it("says to look at the log if it can't be asked", async () => {
    const reactor = await start(ALL_FLAGS);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(reactor.client.write, "evaluateActions").mockRejectedValueOnce(
      new Error("database is gone"),
    );
    await expect(enforcement()).resolves.toEqual({
      ok: false,
      missing: [expect.stringMatching(/its log/) as string],
    });
    expect(log).toHaveBeenCalledOnce();
    // It asks again the next time.
    await expect(enforcement()).resolves.toEqual({ ok: true });
    log.mockRestore();
  });

  it("is asked about one hidden document, in a drive that is closed", async () => {
    const reactor = await start(ALL_FLAGS);
    // Somebody else's drive has the same name, and was there first.
    const { read, write } = reactor.client;
    const decoy = await read.newDocument(driveDocumentType, {
      name: "masthead-system",
    });
    await (
      await write.create(decoy)
    ).readable;
    await enforcement();
    const parentId = await systemDrive();
    expect((await read.get(parentId)).header.name).toBe(decoy.header.name);
    expect(parentId).not.toBe(decoy.header.id);
    expect(reactor.permissions.protected.has(parentId)).toBe(true);
    const posts = () => findAll({ type: "masthead/post", parentId });
    const [probe, ...others] = await posts();
    expect(others).toEqual([]);
    expect(reactor.permissions.protected.has(probe.header.id)).toBe(true);
    // The next start finds both again.
    const drives = await findAll({ type: driveDocumentType });
    const signer = await newSigner();
    expect(signer.app.key).not.toBe(reactor.key);
    await expect(systemDrive()).resolves.toBe(parentId);
    await expect(findAll({ type: driveDocumentType })).resolves.toHaveLength(
      drives.length,
    );
  });
});
