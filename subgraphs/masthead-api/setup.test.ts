import { Publication } from "../../document-models/publication/index.js";
import {
  createNewsroom,
  createTestApi,
  PEOPLE,
  refusal,
  SET_UP,
} from "./testing.js";

const { admin, editor, reader, stranger } = PEOPLE;

type SetUpResult = { publicationId: string; warning: string | null };

/** A planted publication, or one that broke off. */
const publicationOf = (person: string) =>
  Publication.reducer(
    Publication.utils.createDocument(),
    Publication.actions.setUp({
      driveId: "d",
      name: "Planted",
      timezone: "Europe/Berlin",
      language: "en",
      slug: "the-daily",
      owner: { id: person, name: "Sam" },
      at: "2026-12-25T09:00:00.000Z",
    }),
  );

describe("mastheadSetUp", () => {
  const start = (
    drive: Parameters<ReturnType<typeof createTestApi>["addDrive"]>[0] = {
      owner: admin,
    },
  ) => {
    const api = createTestApi({ admins: [editor] });
    const driveId = api.addDrive(drive);
    const setUp = (person: string, args: object = {}) =>
      api.run<SetUpResult>(
        "mastheadSetUp",
        { driveId, ...SET_UP, ...args },
        person,
      );
    return { api, driveId, setUp };
  };

  it("makes the caller the admin and brings the blog", async () => {
    const { api, driveId, setUp } = start();
    await setUp(admin, { language: "de-de", name: " The Daily " });
    expect(api.publication(driveId)).toMatchObject({
      name: "The Daily",
      slug: "the-daily",
      language: "de-DE",
      timezone: "Europe/Berlin",
      members: [{ id: admin, name: "Ada", role: "ADMIN" }],
      channels: [{ id: "blog", connectionState: "CONNECTED" }],
    });
  });

  it("gives one publication to two calls at once", async () => {
    const { api, driveId, setUp } = start();
    const [one, two] = await Promise.all([setUp(admin), setUp(admin)]);
    expect(one).toEqual(two);
    expect(api.publication(driveId).members).toHaveLength(1);
  });

  it("changes nothing the second time", async () => {
    const { api, setUp } = start();
    const first = await setUp(admin);
    const before = api.snapshot();
    await expect(setUp(admin, { name: "Other" })).resolves.toEqual(first);
    expect(api.snapshot()).toEqual(before);
  });

  describe("is for the drive's owner", () => {
    const refusedFor = async (
      { api, setUp }: ReturnType<typeof start>,
      person: string,
      message: RegExp,
    ) => {
      const before = api.snapshot();
      await expect(setUp(person)).rejects.toMatchObject(
        refusal("FORBIDDEN", message),
      );
      expect(api.snapshot()).toEqual(before);
    };

    it("and nobody else, whatever they may do in the drive", async () => {
      const room = start();
      await refusedFor(room, stranger, /belongs to someone else/);
      const { api, driveId } = room;
      await api.permissions.grantPermission(driveId, reader, "ADMIN", admin);
      await refusedFor(room, reader, /belongs to someone else/);
      await refusedFor(room, editor, /belongs to someone else/);
    });

    it("or for the Switchboard's admin where it has none", async () => {
      const room = start({});
      await refusedFor(room, stranger, /has no owner/);
      await expect(room.setUp(editor)).resolves.toMatchObject({
        warning: null,
      });
      const { api, driveId } = room;
      expect(api.permissions.grant(driveId, editor)).toBe("READ");
    });

    it("who learns nothing about a drive that is closed", async () => {
      const { api, setUp } = start({ owner: admin, protected: true });
      const closed = await setUp(stranger).catch(String);
      const missing = await api
        .run("mastheadSetUp", { ...SET_UP, driveId: "nope" }, stranger)
        .catch(String);
      expect(missing).toBe(closed);
      expect(closed).toMatch(new RegExp(`your address: ${stranger}`));
    });
  });

  it("works on a drive only", async () => {
    const { api, setUp } = start();
    const { publicationId } = await setUp(admin);
    api.permissions.owners.set(publicationId, admin);
    const before = api.snapshot();
    await expect(
      api.run("mastheadSetUp", { ...SET_UP, driveId: publicationId }, admin),
    ).rejects.toMatchObject(refusal("NOT_A_DRIVE", /drive/));
    expect(api.snapshot()).toEqual(before);
  });

  it.each([
    [{ timezone: "Europe/Atlantis" }, "UNKNOWN_TIMEZONE", /time zone/],
    [{ timezone: "+02:00" }, "UNKNOWN_TIMEZONE", /time zone/],
    [{ timezone: "" }, "UNKNOWN_TIMEZONE", /time zone/],
    [{ language: "not a language" }, "UNKNOWN_LANGUAGE", /language/],
    [{ language: "" }, "UNKNOWN_LANGUAGE", /language/],
    [{ name: "  " }, "BLANK_NAME", /name/],
    [{ yourName: " " }, "BLANK_NAME", /your name/i],
  ])("refuses %o and changes nothing", async (args, code, message) => {
    const { api, setUp } = start();
    const before = api.snapshot();
    await expect(setUp(admin, args)).rejects.toMatchObject(
      refusal(code, message),
    );
    expect(api.snapshot()).toEqual(before);
  });

  describe("the slug", () => {
    it("gets a number when it is taken, on any drive", async () => {
      const api = createTestApi();
      const slugs: (string | null | undefined)[] = [];
      // More than one page of publications.
      for (let n = 0; n < 4; n++) {
        const driveId = api.addDrive({ owner: admin });
        await api.run("mastheadSetUp", { driveId, ...SET_UP }, admin);
        slugs.push(api.publication(driveId).slug);
      }
      expect(slugs).toEqual([
        "the-daily",
        "the-daily-2",
        "the-daily-3",
        "the-daily-4",
      ]);
    });

    it("stays unique when two drives are set up at once", async () => {
      const api = createTestApi();
      const drives = [admin, editor].map((owner) => api.addDrive({ owner }));
      await Promise.all(
        [admin, editor].map((person, n) =>
          api.run("mastheadSetUp", { driveId: drives[n], ...SET_UP }, person),
        ),
      );
      const slugs = drives.map((id) => api.publication(id).slug);
      expect(new Set(slugs)).toEqual(new Set(["the-daily", "the-daily-2"]));
    });

    it.each([
      ["Straßen & Plätze", "strassen-platze"],
      ["Écho №1!", "echo-no1"],
      ["日本語", "publication"],
      [`${"a".repeat(59)} b`, "a".repeat(59)],
    ])("of %s is %s", async (name, slug) => {
      const { api, driveId, setUp } = start({ owner: admin });
      await setUp(admin, { name });
      expect(api.publication(driveId).slug).toBe(slug);
    });

    it("stays within its length with a number", async () => {
      const api = createTestApi();
      const name = "a".repeat(80);
      const drives = [1, 2].map(() => api.addDrive({ owner: admin }));
      for (const driveId of drives) {
        await api.run("mastheadSetUp", { driveId, ...SET_UP, name }, admin);
      }
      expect(api.publication(drives[1]).slug).toBe(`${"a".repeat(58)}-2`);
    });
  });

  describe("the drive", () => {
    it("is closed before anything is in it", async () => {
      const { api, driveId, setUp } = start();
      // Asked for the first time, the API creates its own drive.
      await api.run("mastheadFeatures");
      const protect = vi.spyOn(api.permissions, "setDocumentProtection");
      protect.mockImplementationOnce((id) => {
        expect(id).toBe(driveId);
        expect(api.documents("masthead/publication")).toEqual([]);
        expect(api.documents("powerhouse/reactor-group")).toEqual([]);
        api.permissions.protected.add(id);
        return Promise.resolve();
      });
      await setUp(admin);
      await expect(setUp(stranger)).rejects.toMatchObject(
        refusal("FORBIDDEN", /can't open this drive/),
      );
    });

    it("can be written to by the Switchboard alone, or it says who else", async () => {
      const { api, driveId, setUp } = start();
      await expect(setUp(admin)).resolves.toMatchObject({ warning: null });
      expect(api.permissions.grant(driveId, admin)).toBe("READ");

      const other = start();
      const { permissions } = other.api;
      await permissions.grantPermission(other.driveId, reader, "WRITE", admin);
      permissions.operations.set(
        other.driveId,
        new Map([["ADD_FILE", new Set([stranger])]]),
      );
      const { warning } = await other.setUp(admin);
      expect(warning).toMatch(new RegExp(`${reader}, ${stranger}`));
    });

    it.each(["setDocumentProtection", "grantPermission"] as const)(
      "stays empty when %s fails",
      async (method) => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        const { api, driveId, setUp } = start();
        await api.run("mastheadFeatures");
        vi.spyOn(api.permissions, method).mockRejectedValueOnce(
          new Error("database is gone"),
        );
        await expect(setUp(admin)).rejects.toMatchObject({
          message: expect.stringMatching(/Try again/) as string,
        });
        await expect(setUp(admin)).resolves.toBeTruthy();
        expect(api.publication(driveId).members).toHaveLength(1);
        expect(error).toHaveBeenCalledOnce();
        error.mockRestore();
      },
    );

    it("stays empty when protecting it does nothing", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const { api, setUp } = start();
      await api.run("mastheadFeatures");
      const before = api.snapshot();
      vi.spyOn(
        api.permissions,
        "setDocumentProtection",
      ).mockResolvedValueOnce();
      await expect(setUp(admin)).rejects.toMatchObject(
        refusal("NOT_PROTECTED", /nothing was changed/),
      );
      expect(api.snapshot()).toEqual(before);
      error.mockRestore();
    });
  });

  it.each([
    ["is blank", Publication.utils.createDocument()],
    ["lists its author as admin", publicationOf(stranger)],
  ])("uses no document that is there already and %s", async (_, planted) => {
    const { api, driveId, setUp } = start();
    api.addDocument(driveId, planted);
    const { publicationId } = await setUp(admin);
    expect(publicationId).not.toBe(planted.header.id);
    await expect(
      api.run("mastheadMe", { driveId }, admin),
    ).resolves.toMatchObject({ publicationId, member: { role: "ADMIN" } });
    // Nobody can occupy a name with it either.
    const created = api
      .documents("masthead/publication", driveId)
      .find(({ header }) => header.id === publicationId);
    expect(created?.state).toMatchObject({ global: { slug: "the-daily" } });
    await api.permissions.grantPermission(driveId, stranger, "READ", admin);
    await expect(
      api.run("mastheadUpdateSettings", { driveId, name: "Mine" }, stranger),
    ).rejects.toMatchObject(refusal("NOT_A_MEMBER", /aren't a member/));
  });

  it("starts anew after it broke off", async () => {
    const { api, driveId, setUp } = start();
    await api.run("mastheadFeatures");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    api.beforeNextWrite(() => {
      throw new Error("database is gone");
    });
    await expect(setUp(admin)).rejects.toThrow(/Try again/);
    await setUp(admin);
    expect(api.publication(driveId).members).toHaveLength(1);
    error.mockRestore();
  });
});

describe("mastheadProtectDrive", () => {
  const opened = async () => {
    const { api, driveId } = await createNewsroom();
    await api.permissions.setDocumentProtection(driveId, false);
    const protect = (person: string) =>
      api.run("mastheadProtectDrive", { driveId }, person);
    return { api, driveId, protect };
  };

  it("takes more than being an admin in the publication", async () => {
    const { api, driveId, protect } = await opened();
    const [{ header }] = api.documents("masthead/publication", driveId);
    await api.write(
      header.id,
      Publication.actions.setMemberRole({ id: editor, role: "ADMIN" }),
    );
    for (const person of [editor, stranger]) {
      await expect(protect(person)).rejects.toMatchObject(
        refusal("FORBIDDEN", /drive's owner/),
      );
    }
    expect(api.permissions.protected.has(driveId)).toBe(false);
  });

  it("closes the drive, and names those who can still write to it", async () => {
    const { api, driveId, protect } = await opened();
    await api.permissions.grantPermission(driveId, stranger, "WRITE", admin);
    await expect(protect(admin)).resolves.toEqual({
      protected: true,
      warning: expect.stringContaining(stranger) as string,
    });
    expect(api.permissions.protected.has(driveId)).toBe(true);
    await expect(
      api.run("mastheadMe", { driveId }, admin),
    ).resolves.toMatchObject({
      member: { role: "ADMIN" },
      mayProtect: false,
      warning: expect.stringContaining(stranger) as string,
    });
  });

  it("says so when it fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { api, protect } = await opened();
    vi.spyOn(api.permissions, "setDocumentProtection").mockRejectedValueOnce(
      new Error("database is gone"),
    );
    await expect(protect(admin)).rejects.toMatchObject(
      refusal("NOT_PROTECTED", /Try again/),
    );
    error.mockRestore();
  });
});
