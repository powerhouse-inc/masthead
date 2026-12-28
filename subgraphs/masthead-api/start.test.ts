import { introduce, introduced } from "./permissions/switchboard.js";
import { start } from "./start.js";
import { groupDocumentType } from "document-model";
import {
  createNewsroom,
  createTestApi,
  PEOPLE,
  type TestApi,
} from "./testing.js";

const { admin, author, reader, stranger } = PEOPLE;

const log = vi.spyOn(console, "error").mockImplementation(() => {});
afterEach(() => log.mockClear());
afterAll(() => log.mockRestore());

describe("at the start", () => {
  it("changes of members that a crash cut short are repaired", async () => {
    const { api, driveId } = await createNewsroom();
    await api.permissions.revokePermission(driveId, author);
    await start();
    const { members } = api.publication(driveId);
    expect(members.map(({ id }) => id)).not.toContain(author);
    // Not a member, so nothing to look for in the drive.
    expect(api.permissions.grant(driveId, reader)).toBeUndefined();
    expect(log).not.toHaveBeenCalled();
  });

  it("people who may write to a publication's drive are reported, and stopped", async () => {
    const { api, driveId } = await createNewsroom();
    await api.permissions.grantPermission(driveId, stranger, "WRITE", admin);
    await start();
    expect(api.permissions.grant(driveId, stranger)).toBeUndefined();
    expect(log).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/may write to it/),
    );
    expect(log.mock.calls.join()).not.toContain(stranger);
  });

  it.each<[string, (api: TestApi, driveId: string) => unknown, RegExp]>([
    [
      "is open",
      (api, driveId) => api.permissions.setDocumentProtection(driveId, false),
      /isn't protected/,
    ],
    [
      "hangs under another one",
      (api, driveId) => {
        api.linkLate(api.addDrive({ owner: stranger }), driveId);
      },
      /hangs under another/,
    ],
    [
      "has a part that hangs elsewhere, too",
      (api, driveId) => {
        const [group] = api.documents(groupDocumentType, driveId);
        api.linkLate(api.addDrive({ owner: stranger }), group.header.id);
      },
      /changed past Masthead/,
    ],
  ])(
    "a drive that %s is reported, and not repaired",
    async (_, change, what) => {
      const { api, driveId } = await createNewsroom();
      await change(api, driveId);
      await api.permissions.revokePermission(driveId, author);
      await start();
      expect(log).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(what));
      const { members } = api.publication(driveId);
      expect(members.map(({ id }) => id)).toContain(author);
    },
  );

  it("entries of MASTHEAD_FOUNDERS that do nothing are counted", async () => {
    createTestApi({ founders: `${admin},0x12,ada` });
    await start();
    expect(log).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/MASTHEAD_FOUNDERS: 2 of its entries/),
    );
  });

  it("what the Switchboard lacks is said, and nothing else is done", async () => {
    const api = createTestApi({ policy: "ADMIN_ONLY" });
    await start();
    expect(api.permissions.protected.size).toBe(0);
    expect(log).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/can't run.*DOCUMENT_PERMISSIONS_ENABLED/),
    );
  });

  it("somebody may still have to sign the Switchboard in", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const api = createTestApi({ signedIn: false });
    const started = start();
    await vi.waitFor(() =>
      expect(log).toHaveBeenCalledExactlyOnceWith(
        expect.stringMatching(/can't run.*ph login/),
      ),
    );
    const features = () => api.run("mastheadFeatures");
    // However often somebody asks, nothing is created for that.
    for (let n = 0; n < 3; n++) {
      await expect(features()).resolves.toMatchObject({ ready: false });
    }
    api.signIn();
    await expect(features()).resolves.toMatchObject({
      missing: [expect.stringMatching(/Try again in a moment/) as string],
    });
    expect(api.permissions.protected.size).toBe(0);
    await vi.advanceTimersByTimeAsync(5_000);
    await started;
    await expect(features()).resolves.toMatchObject({ ready: true });
    vi.useRealTimers();
  });

  it("its key is enough where the reactor enforces nothing", async () => {
    const api = createTestApi({ signedIn: false });
    const off = Object.assign(new Error("off"), {
      name: "AuthEnforcementDisabledError",
    });
    vi.spyOn(introduced().client!.write, "evaluateActions").mockRejectedValue(
      off,
    );
    await start();
    await expect(api.run("mastheadFeatures")).resolves.toMatchObject({
      ready: true,
      missing: [],
    });
    introduce({ isEnforcing: true });
  });

  it("one publication that can't be checked doesn't stop the others", async () => {
    const first = await createNewsroom();
    const { permissions } = first.api;
    vi.spyOn(permissions, "loadPermissionSnapshots").mockRejectedValueOnce(
      new Error("database is gone"),
    );
    await expect(start()).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledOnce();
  });
});

describe("a Switchboard that doesn't say who it is", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.resetModules();
  });

  /** The API as it is in a process that has just started. */
  async function fresh(parts: object) {
    vi.useFakeTimers();
    const key = Symbol.for("masthead.switchboard");
    const kept = (globalThis as Record<symbol, unknown>)[key];
    (globalThis as Record<symbol, unknown>)[key] = undefined;
    vi.resetModules();
    const { introduce } = await import("./permissions/switchboard.js");
    const { enforcement } = await import("./permissions/enforcement.js");
    const { start: begin } = await import("./start.js");
    (globalThis as Record<symbol, unknown>)[key] = kept;
    introduce(parts);
    void begin();
    return enforcement;
  }
  const missing = (what: RegExp) => ({
    ok: false,
    missing: [expect.stringMatching(what) as string],
  });

  it.each([
    [{}, /masthead-api in the Switchboard's log/],
    [{ authorization: {} }, /post-index in the Switchboard's log/],
    [{ authorization: {}, client: {} }, /no key of its own.*`ph login`/],
  ])("is said after 30 seconds, once, with %o", async (parts, what) => {
    const enforcement = await fresh(parts);
    await expect(enforcement()).resolves.toEqual(missing(/is starting/));
    await vi.advanceTimersByTimeAsync(29_000);
    expect(log).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(log).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(what));
    await expect(enforcement()).resolves.toEqual(missing(what));
  });
});
