import { start } from "./start.js";
import { createNewsroom, createTestApi, PEOPLE } from "./testing.js";

const { admin, author, reader, stranger } = PEOPLE;

describe("at the start", () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  afterEach(() => log.mockClear());
  afterAll(() => log.mockRestore());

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

  it("people who may write to a publication's drive are reported", async () => {
    const { api, driveId } = await createNewsroom();
    await api.permissions.grantPermission(driveId, stranger, "WRITE", admin);
    await start();
    expect(log).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/may write to it/),
    );
    expect(log.mock.calls.join()).not.toContain(stranger);
  });

  it("what the Switchboard lacks is said, and nothing else is done", async () => {
    const api = createTestApi({ signedIn: false });
    await start();
    expect(api.permissions.protected.size).toBe(0);
    expect(log).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/can't run.*ph login/),
    );
  });

  it("one publication that can't be checked doesn't stop the others", async () => {
    const first = await createNewsroom();
    const { permissions } = first.api;
    vi.spyOn(permissions, "getDocumentPermissions").mockRejectedValueOnce(
      new Error("database is gone"),
    );
    await expect(start()).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledOnce();
  });
});
