import { createNewsroom, createTestApi, PEOPLE } from "./testing.js";

const { admin, editor, reader, stranger } = PEOPLE;

describe("mastheadMe", () => {
  const me = (
    api: ReturnType<typeof createTestApi>,
    driveId: string,
    person?: string,
  ) => api.run("mastheadMe", { driveId }, person);
  const NOTHING = {
    member: null,
    publicationId: null,
    mayCreate: true,
    mayProtect: false,
    warning: null,
  };

  it("tells members who they are, and which publication counts", async () => {
    const { api, driveId } = await createNewsroom();
    const [{ header }] = api.documents("masthead/publication", driveId);
    await expect(me(api, driveId, editor)).resolves.toEqual({
      ...NOTHING,
      member: { id: editor, name: "Eli", role: "EDITOR" },
      publicationId: header.id,
      reason: null,
    });
  });

  it("tells the others whom to ask, and what to give them", async () => {
    const { api, driveId } = await createNewsroom();
    await expect(me(api, driveId, reader)).resolves.toEqual({
      ...NOTHING,
      reason: `You aren't a member of this publication. Ask an admin of the publication to add you, and give them your address: ${reader}.`,
    });
    await expect(me(api, driveId, stranger)).resolves.toEqual({
      ...NOTHING,
      reason: `You can't open this drive. Ask an admin of the publication to add you, and give them your address: ${stranger}.`,
    });
    await expect(me(api, driveId)).resolves.toEqual({
      ...NOTHING,
      mayCreate: false,
      reason: "Sign in to use Masthead.",
    });
  });

  it("tells who may create a publication, and the others whom to ask", async () => {
    const api = createTestApi({ founders: admin });
    const ask = (person?: string) => api.run("mastheadMe", {}, person);
    await expect(ask(admin)).resolves.toEqual({
      ...NOTHING,
      mayCreate: true,
      reason: null,
    });
    await expect(ask(stranger)).resolves.toEqual({
      ...NOTHING,
      mayCreate: false,
      reason: `Only people chosen by whoever runs your workspace can create a publication. Ask them to add your address: ${stranger}.`,
    });
    // In a drive that isn't one, too.
    const driveId = api.addDrive({ owner: admin });
    await expect(me(api, driveId, admin)).resolves.toEqual({
      ...NOTHING,
      reason: expect.stringMatching(/isn't a publication.*create/) as string,
    });
  });

  it("tells that the drive is open, and who can close it", async () => {
    const api = createTestApi({ admins: [stranger] });
    const { driveId } = await api.create(admin);
    await api.doors.protect(stranger, driveId, false);
    await expect(me(api, driveId, stranger)).resolves.toMatchObject({
      ...NOTHING,
      mayProtect: true,
      reason: expect.stringMatching(/Protect it first/) as string,
    });
    await expect(me(api, driveId, admin)).resolves.toMatchObject({
      ...NOTHING,
      reason: expect.stringMatching(
        /Ask whoever looks after your workspace/,
      ) as string,
    });
  });

  it("tells admins who else can change the drive", async () => {
    const { api, driveId } = await createNewsroom();
    await api.permissions.grantPermission(driveId, stranger, "WRITE", admin);
    await expect(me(api, driveId, admin)).resolves.toMatchObject({
      warning: expect.stringContaining(stranger) as string,
    });
    await expect(me(api, driveId, editor)).resolves.toMatchObject({
      warning: null,
    });
  });
});

it("the server's time is there for everybody, signed in or not", async () => {
  const api = createTestApi({ signedIn: false });
  const before = Date.now();
  const time = await api.run<string>("mastheadTime");
  expect(Date.parse(time)).toBeGreaterThanOrEqual(before);
  expect(new Date(time).toISOString()).toBe(time);
});
