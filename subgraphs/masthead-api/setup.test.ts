import { Publication } from "../../document-models/publication/index.js";
import { createTestApi, PEOPLE, refusal, SET_UP } from "./testing.js";

const { admin, editor, reader, stranger } = PEOPLE;

type SetUpResult = { publicationId: string };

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
      await room.setUp(editor);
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

    it("is the Switchboard's from then on, and people may only read it", async () => {
      const { api, driveId, setUp } = start();
      const { permissions } = api;
      await permissions.grantPermission(driveId, reader, "WRITE", admin);
      await permissions.grantPermission(driveId, editor, "ADMIN", admin);
      await permissions.grantOperationPermission(
        driveId,
        "ADD_FILE",
        stranger,
        admin,
      );
      await setUp(admin);
      expect(permissions.owners.get(driveId)).toMatch(/^did:key:/);
      expect([...permissions.of(driveId)]).toEqual([[admin, "READ"]]);
      const { operations } = permissions;
      expect(operations.get(driveId)?.get("ADD_FILE")?.size).toBe(0);
      for (const person of [admin, reader, stranger]) {
        await expect(
          api.doors.grant(person, driveId, person, "WRITE"),
        ).rejects.toThrow("FORBIDDEN");
      }
    });

    it("isn't used if handing it over does nothing", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const { api, setUp } = start();
      await api.run("mastheadFeatures");
      vi.spyOn(api.permissions, "setDocumentOwner").mockResolvedValueOnce();
      await expect(setUp(admin)).rejects.toMatchObject(
        refusal("NOT_PROTECTED", /handed over/),
      );
      expect(api.documents("masthead/publication")).toEqual([]);
      error.mockRestore();
    });

    it("is taken from who goes on giving rights away, or refused", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const { api, driveId, setUp } = start();
      await api.run("mastheadFeatures");
      const { doors, permissions } = api;
      const next = (n: number) => `0x${String(n).padStart(40, "0")}`;
      await permissions.grantPermission(driveId, next(0), "ADMIN", admin);
      // Whoever loses their right makes somebody else an admin just before.
      let count = 0;
      let last = 3;
      const revoke = permissions.revokePermission.bind(permissions);
      vi.spyOn(permissions, "revokePermission").mockImplementation(
        async (id, person) => {
          if (id === driveId && count < last) {
            await doors.grant(person, id, next(++count), "ADMIN");
          }
          await revoke(id, person);
        },
      );
      await setUp(admin);
      expect([...permissions.of(driveId)]).toEqual([[admin, "READ"]]);

      const other = api.addDrive({ owner: admin });
      await permissions.grantPermission(other, next(0), "ADMIN", admin);
      vi.spyOn(permissions, "revokePermission").mockImplementation(
        async (id, person) => {
          await doors.grant(person, id, next(++last), "ADMIN");
          await revoke(id, person);
        },
      );
      await expect(
        api.run("mastheadSetUp", { ...SET_UP, driveId: other }, admin),
      ).rejects.toMatchObject(refusal("NOT_PROTECTED", /Try again/));
      expect(api.documents("masthead/publication", other)).toEqual([]);
      error.mockRestore();
    });

    it("has to be handed over knowingly", async () => {
      const { api, setUp } = start();
      const before = api.snapshot();
      await expect(
        setUp(admin, { handOverDrive: false }),
      ).rejects.toMatchObject(
        refusal("HAND_OVER_NEEDED", /hand the drive over/),
      );
      expect(api.snapshot()).toEqual(before);
    });

    it("can hang under nothing, and the owner learns how it got there", async () => {
      const { api, driveId, setUp } = start();
      const theirs = api.addDrive({ owner: stranger, protected: true });
      const mine = api.addDrive({ owner: admin, protected: true });
      await api.doors.link(stranger, theirs, driveId);
      const before = api.snapshot();
      const refused = (message: RegExp) =>
        expect(setUp(admin)).rejects.toMatchObject(
          refusal("DRIVE_LINKED", message),
        );
      await refused(
        new RegExp(`there\\. The other one belongs to ${stranger}`),
      );
      // Taking it out is offered only to who may do so.
      await api.doors.link(admin, mine, driveId);
      await refused(/set up the publication there\. The other/);
      api.unlink(theirs, driveId);
      await refused(new RegExp(`Or take this drive out .*: ${mine}\\.`));
      expect(api.snapshot()).toEqual(before);
      api.unlink(mine, driveId);
      await setUp(admin);
    });

    it("is safe from who hangs it under something at the last moment", async () => {
      const { api, driveId, setUp } = start();
      await api.run("mastheadFeatures");
      const mine = api.addDrive({ owner: stranger });
      const protect = vi.spyOn(api.permissions, "setDocumentProtection");
      protect.mockImplementationOnce(async (id) => {
        await api.doors.link(stranger, mine, driveId);
        api.permissions.protected.add(id);
      });
      await expect(setUp(admin)).rejects.toMatchObject(
        refusal("DRIVE_LINKED", /new drive/),
      );
      expect(api.documents("masthead/publication")).toEqual([]);
      expect(api.permissions.owners.get(driveId)).toBe(admin);
    });

    it("isn't used if something hangs it elsewhere while it is set up", async () => {
      const { api, driveId, setUp } = start();
      await api.run("mastheadFeatures");
      const mine = api.addDrive({ owner: stranger });
      api.beforeNextWrite(() => api.linkLate(mine, driveId));
      await expect(setUp(admin)).rejects.toMatchObject(
        refusal("DRIVE_LINKED", /new drive/),
      );
    });

    it.each(["setDocumentOwner", "revokePermission"] as const)(
      "can be handed over again after %s failed",
      async (method) => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        const { api, driveId, setUp } = start();
        await api.run("mastheadFeatures");
        await api.permissions.grantPermission(driveId, reader, "READ", admin);
        vi.spyOn(api.permissions, method).mockRejectedValueOnce(
          new Error("database is gone"),
        );
        await expect(setUp(admin)).rejects.toMatchObject(
          refusal("NOT_PROTECTED", /nothing was created.*Try again/),
        );
        expect(api.documents("masthead/publication")).toEqual([]);
        // Whoever could read it before isn't who has begun.
        await expect(setUp(reader)).rejects.toMatchObject(
          refusal("FORBIDDEN", /belongs to someone else/),
        );
        await setUp(admin);
        expect(api.publication(driveId).members).toHaveLength(1);
        error.mockRestore();
      },
    );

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
        refusal("NOT_PROTECTED", /nothing was created/),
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

  it("is finished if only its place in the list of files is missing", async () => {
    const { api, driveId, setUp } = start();
    const first = await setUp(admin);
    await api.unlist(driveId, first.publicationId);
    await expect(setUp(admin)).resolves.toEqual(first);
    expect(api.listed(driveId)).toEqual([
      { id: first.publicationId, name: "Publication" },
    ]);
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
    const api = createTestApi({ admins: [stranger] });
    const driveId = api.addDrive({ owner: admin });
    await api.run("mastheadSetUp", { driveId, ...SET_UP }, admin);
    const id = { id: editor, name: "Eli", role: "EDITOR" };
    await api.run("mastheadAddMember", { driveId, ...id }, admin);
    await api.doors.protect(stranger, driveId, false);
    const protect = (person: string, id = driveId) =>
      api.run("mastheadProtectDrive", { driveId: id }, person);
    return { api, driveId, protect };
  };

  it("takes an admin of the Switchboard, not just of the publication", async () => {
    const { api, driveId, protect } = await opened();
    for (const person of [admin, editor, reader]) {
      await expect(protect(person)).rejects.toMatchObject(
        refusal("FORBIDDEN", /whoever runs this Switchboard/),
      );
    }
    expect(api.permissions.protected.has(driveId)).toBe(false);
  });

  it("closes the drive, whoever got it and whatever they gave away", async () => {
    const { api, driveId, protect } = await opened();
    const { permissions } = api;
    await permissions.setDocumentOwner(driveId, reader);
    await permissions.grantPermission(driveId, reader, "ADMIN", stranger);
    await permissions.grantPermission(driveId, editor, "WRITE", reader);
    await expect(protect(stranger)).resolves.toBe(true);
    expect(permissions.protected.has(driveId)).toBe(true);
    expect(permissions.owners.get(driveId)).toMatch(/^did:key:/);
    expect(Object.fromEntries(permissions.of(driveId))).toEqual({
      [admin]: "READ",
      [editor]: "READ",
    });
    await expect(
      api.run("mastheadMe", { driveId }, admin),
    ).resolves.toMatchObject({ member: { role: "ADMIN" }, mayProtect: false });
  });

  it("finishes a change of members that broke off", async () => {
    const { api, driveId, protect } = await opened();
    await api.permissions.revokePermission(driveId, editor);
    await protect(stranger);
    expect(api.publication(driveId).members.map(({ id }) => id)).toEqual([
      admin,
    ]);
  });

  it("is for drives that hold a publication of ours", async () => {
    const { api, protect } = await opened();
    const driveId = api.addDrive({ owner: admin });
    api.addDocument(driveId, publicationOf(admin));
    const before = api.snapshot();
    await expect(protect(stranger, driveId)).rejects.toMatchObject(
      refusal("NOT_SET_UP", /isn't a publication/),
    );
    expect(api.snapshot()).toEqual(before);
  });

  it("doesn't help a drive that hangs under another one", async () => {
    const { api, driveId, protect } = await opened();
    await api.doors.link(reader, api.addDrive({ owner: reader }), driveId);
    await expect(protect(stranger)).rejects.toMatchObject(
      refusal("DRIVE_LINKED", /new drive/),
    );
    await expect(
      api.run("mastheadMe", { driveId }, stranger),
    ).resolves.toMatchObject({ mayProtect: false });
  });

  it("says so when it fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { api, protect } = await opened();
    vi.spyOn(api.permissions, "setDocumentProtection").mockRejectedValueOnce(
      new Error("database is gone"),
    );
    await expect(protect(stranger)).rejects.toMatchObject(
      refusal("NOT_PROTECTED", /Try again/),
    );
    error.mockRestore();
  });
});
