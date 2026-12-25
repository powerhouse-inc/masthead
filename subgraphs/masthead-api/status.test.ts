import { createNewsroom, createTestApi, PEOPLE, SET_UP } from "./testing.js";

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
    maySetUp: false,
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
      reason: "Sign in to work on this publication.",
    });
  });

  it("tells who may set up", async () => {
    const api = createTestApi();
    const driveId = api.addDrive({ owner: admin });
    await expect(me(api, driveId, admin)).resolves.toMatchObject({
      maySetUp: true,
      reason: null,
    });
    await expect(me(api, driveId, stranger)).resolves.toMatchObject({
      maySetUp: false,
      reason: expect.stringMatching(/Ask its owner/) as string,
    });
  });

  it("tells that the drive is open, and who can close it", async () => {
    const api = createTestApi({ admins: [stranger] });
    const driveId = api.addDrive({ owner: admin });
    await api.run("mastheadSetUp", { driveId, ...SET_UP }, admin);
    await api.doors.protect(stranger, driveId, false);
    await expect(me(api, driveId, stranger)).resolves.toMatchObject({
      ...NOTHING,
      mayProtect: true,
      reason: expect.stringMatching(/Protect it first/) as string,
    });
    await expect(me(api, driveId, admin)).resolves.toMatchObject({
      ...NOTHING,
      reason: expect.stringMatching(/Ask whoever runs this/) as string,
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
