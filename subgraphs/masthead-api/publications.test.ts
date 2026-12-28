import { Publication } from "../../document-models/publication/index.js";
import { addressOf } from "./publications.js";
import {
  createNewsroom,
  createTestApi,
  NEW,
  PEOPLE,
  refusal,
  type Created,
  type TestApi,
} from "./testing.js";

const { admin, editor, reader, stranger } = PEOPLE;

const PUBLICATION = "masthead/publication";
const DRIVE = "powerhouse/document-drive";
const GROUP = "powerhouse/reactor-group";

/** A real document of this kind, in every field but who has made it. */
const publicationOf = (person: string, driveId: string) =>
  Publication.reducer(
    Publication.utils.createDocument(),
    Publication.actions.setUp({
      driveId,
      name: "Planted",
      timezone: "Europe/Berlin",
      language: "en",
      slug: "the-daily",
      owner: { id: person, name: "Sam" },
      at: "2026-12-25T09:00:00.000Z",
    }),
  );

/** What nobody may find after a call that was refused. */
const isUntouched = (api: TestApi) => {
  const before = api.snapshot();
  return () => expect(api.snapshot()).toEqual(before);
};

describe("a new publication", () => {
  it("has the caller as its admin, and brings the blog", async () => {
    const api = createTestApi();
    const { driveId, publicationId } = await api.create(admin, {
      language: "de-de",
      name: " The Daily ",
    });
    expect(api.publication(driveId)).toMatchObject({
      driveId,
      name: "The Daily",
      slug: "the-daily",
      language: "de-DE",
      timezone: "Europe/Berlin",
      members: [{ id: admin, name: "Ada", role: "ADMIN" }],
      channels: [{ id: "blog", connectionState: "CONNECTED" }],
    });
    await expect(
      api.run("mastheadMe", { driveId }, admin),
    ).resolves.toMatchObject({ publicationId, member: { role: "ADMIN" } });
  });

  it("gets a drive of its own, for Connect to open in Masthead", async () => {
    const api = createTestApi();
    const { driveId, address, publicationId } = await api.create(admin);
    expect(address).toBe(`http://switchboard.example/d/${driveId}`);
    const [drive] = api.documents(DRIVE);
    expect(drive.header).toMatchObject({
      id: driveId,
      // Connect shows this one if there is any, also to people who aren't in.
      name: "",
      meta: { preferredEditor: "masthead" },
    });
    expect(drive.state).toMatchObject({
      global: {
        name: "The Daily",
        icon: expect.stringMatching(/^data:image\/svg/) as string,
        nodes: [{ id: publicationId, name: "Publication" }],
      },
    });
  });

  it.each([
    [{ host: "a.example:8080" }, "http://a.example:8080/d/x"],
    [
      {
        host: "inside:4001",
        "x-forwarded-host": "b.example, inside",
        "x-forwarded-proto": "https,http",
        "x-forwarded-prefix": "/switchboard/",
      },
      "https://b.example/switchboard/d/x",
    ],
  ])("has an address that works from outside, with %o", (headers, address) => {
    expect(addressOf("x", { headers })).toBe(address);
  });

  it("can be opened by its admin only, and changed by nobody", async () => {
    const api = createTestApi();
    const { driveId } = await api.create(admin);
    const { permissions } = api;
    const rights = [...permissions.of(driveId)].filter(
      ([who]) => !who.startsWith("did:key:"),
    );
    expect(rights).toEqual([[admin, "READ"]]);
    expect(permissions.owners.get(driveId)).toMatch(/^did:key:/);
    for (const person of [admin, reader, stranger]) {
      await expect(
        api.doors.grant(person, driveId, person, "WRITE"),
      ).rejects.toThrow("FORBIDDEN");
      await expect(api.doors.protect(person, driveId, false)).rejects.toThrow(
        "FORBIDDEN",
      );
    }
  });

  it("is closed before any part of it exists", async () => {
    const api = createTestApi();
    await api.run("mastheadFeatures");
    const written = new Set<string>();
    api.beforeEveryWrite((id) => {
      written.add(id);
      expect(api.permissions.protected.has(id)).toBe(true);
      expect(api.permissions.owners.get(id)).toMatch(/^did:key:/);
    });
    await api.create(admin);
    // Three groups, the publication and the drive.
    expect(written.size).toBe(5);
  });

  it("never takes over a drive that is there already", async () => {
    const api = createTestApi({ admins: [admin] });
    expect(api.argumentsOf("mastheadCreatePublication")).not.toContain(
      "driveId",
    );
    const theirs = api.addDrive({ owner: admin });
    api.addDocument(theirs, publicationOf(admin, theirs));
    for (const [name, args] of [
      ["mastheadUpdateSettings", { name: "Mine" }],
      ["mastheadProtectDrive", {}],
      ["mastheadAddMember", { id: editor, name: "Eli", role: "ADMIN" }],
    ] as const) {
      const check = isUntouched(api);
      await expect(
        api.run(name, { driveId: theirs, ...args }, admin),
      ).rejects.toMatchObject(refusal("NOT_SET_UP", /isn't a publication/));
      check();
    }
    // Nor does it keep the name from the next one.
    const { driveId } = await api.create(admin);
    expect(api.publication(driveId).slug).toBe("the-daily");
  });

  it.each([
    [{ timezone: "Europe/Atlantis" }, "UNKNOWN_TIMEZONE", /time zone/],
    [{ timezone: "+02:00" }, "UNKNOWN_TIMEZONE", /time zone/],
    [{ timezone: "" }, "UNKNOWN_TIMEZONE", /time zone/],
    [{ language: "not a language" }, "UNKNOWN_LANGUAGE", /language/],
    [{ language: "" }, "UNKNOWN_LANGUAGE", /language/],
    [{ name: "  " }, "BLANK_NAME", /name/],
    [{ me: { name: " " } }, "BLANK_NAME", /your name/i],
    [{ name: "x".repeat(101) }, "TOO_MUCH", /Shorten it to 100/],
    [{ me: { name: "x".repeat(101) } }, "TOO_MUCH", /Shorten it to 100/],
    [{ me: { name: "A\0" } }, "INVALID", /Paste it again/],
    [{ origin: "too short" }, "INVALID_ORIGIN", /Reload the page/],
    [{ origin: "x".repeat(201) }, "INVALID_ORIGIN", /Reload the page/],
  ])("with %o is refused, and leaves nothing", async (args, code, message) => {
    const api = createTestApi();
    await api.run("mastheadFeatures");
    const check = isUntouched(api);
    await expect(api.create(admin, args)).rejects.toMatchObject(
      refusal(code, message),
    );
    check();
  });
});

describe("who may create one", () => {
  const mayCreate = async (api: TestApi, person: string) =>
    (await api.run<{ mayCreate: boolean }>("mastheadMe", {}, person)).mayCreate;

  it.each([
    ["", []],
    ["*", [editor, stranger]],
    [` ${editor.toUpperCase().replace("0X", "0x")} , 0x12,`, [editor]],
    [`${editor},${stranger}`, [editor, stranger]],
  ])("with MASTHEAD_FOUNDERS=%s", async (founders, chosen) => {
    // The Switchboard's admins always may.
    const api = createTestApi({ founders, admins: [admin] });
    for (const person of [admin, editor, stranger]) {
      const may = person === admin || chosen.includes(person);
      await expect(mayCreate(api, person)).resolves.toBe(may);
      const check = isUntouched(api);
      if (may) await api.create(person);
      else {
        await expect(api.create(person)).rejects.toMatchObject(
          refusal("NOT_A_FOUNDER", new RegExp(`MASTHEAD_FOUNDERS: ${person}`)),
        );
        check();
      }
    }
  });

  it("is nobody who isn't signed in", async () => {
    const api = createTestApi();
    await expect(
      api.run("mastheadCreatePublication", { ...NEW, origin: "x".repeat(20) }),
    ).rejects.toMatchObject(refusal("UNAUTHENTICATED", /^Sign in to /));
  });
});

describe("the same call again", () => {
  const origin = "a-random-text-from-the-app";

  /** Everything that a publication has, once. */
  function expectOne(api: TestApi, { driveId, publicationId }: Created) {
    expect(api.documents(DRIVE).map(({ header }) => header.id)).toEqual([
      driveId,
    ]);
    expect(api.documents(PUBLICATION).map(({ header }) => header.id)).toEqual([
      publicationId,
    ]);
    expect(api.documents(GROUP)).toHaveLength(3);
    expect(api.documents(GROUP, driveId)).toHaveLength(3);
    expect(api.documents(PUBLICATION, driveId)).toHaveLength(1);
    expect(api.listed(driveId)).toEqual([
      { id: publicationId, name: "Publication" },
    ]);
    expect(api.permissions.grant(driveId, admin)).toBe("READ");
    expect(api.publication(driveId).members).toHaveLength(1);
  }

  it("gives the same publication, also at the same moment", async () => {
    const api = createTestApi();
    const [one, two] = await Promise.all([
      api.create(admin, { origin }),
      api.create(admin, { origin }),
    ]);
    expect(one).toEqual(two);
    const check = isUntouched(api);
    await expect(
      api.create(admin, { origin, name: "Another" }),
    ).resolves.toEqual(one);
    check();
    expectOne(api, one);
  });

  it("gives somebody else their own", async () => {
    const api = createTestApi();
    const mine = await api.create(admin, { origin });
    const theirs = await api.create(stranger, { origin });
    expect(theirs.driveId).not.toBe(mine.driveId);
    expect(api.publication(mine.driveId).members).toMatchObject([
      { id: admin },
    ]);
  });

  it("lets nobody in again who has left", async () => {
    const api = createTestApi();
    const created = await api.create(admin, { origin });
    const { driveId } = created;
    const eli = { driveId, id: editor, name: "Eli", role: "ADMIN" };
    await api.run("mastheadAddMember", eli, admin);
    await api.run("mastheadRemoveMember", { driveId, id: admin }, editor);
    const check = isUntouched(api);
    await expect(api.create(admin, { origin })).resolves.toEqual(created);
    check();
    expect(api.permissions.grant(driveId, admin)).toBeUndefined();
  });

  it("lets nobody in again who has left, though it doesn't look finished", async () => {
    const api = createTestApi();
    const created = await api.create(admin, { origin });
    const { driveId, publicationId } = created;
    const eli = { driveId, id: editor, name: "Eli", role: "ADMIN" };
    await api.run("mastheadAddMember", eli, admin);
    await api.run("mastheadRemoveMember", { driveId, id: admin }, editor);
    // An admin of the Switchboard has tidied up.
    const { permissions } = api;
    await permissions.revokePermission(publicationId, "masthead:publications");
    await expect(api.create(admin, { origin })).resolves.toEqual(created);
    expect(permissions.grant(driveId, admin)).toBeUndefined();
    expect(permissions.grant(driveId, editor)).toBe("READ");
  });

  it("lets nobody in again whose right was taken away by hand", async () => {
    const api = createTestApi();
    const created = await api.create(admin, { origin });
    // Nobody can open the drive now, as if it had never been finished.
    await api.permissions.revokePermission(created.driveId, admin);
    const check = isUntouched(api);
    await expect(api.create(admin, { origin })).resolves.toEqual(created);
    check();
  });

  /** Runs a creation that stops at a step, before or after it takes effect. */
  async function stoppedAt(step: number, isDone: boolean) {
    const api = createTestApi();
    await api.run("mastheadFeatures");
    const stop = api.stopAt(step, isDone);
    const outcome = await api.create(admin, { origin }).then(
      () => "created",
      () => "stopped",
    );
    stop();
    return { api, outcome };
  }

  it("finishes it, wherever it broke off", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    let steps = 0;
    for (const isDone of [false, true]) {
      for (let step = 1; ; step++) {
        const { api, outcome } = await stoppedAt(step, isDone);
        if (outcome === "created") {
          steps = step - 1;
          break;
        }
        // What is half-made can't be opened, and nobody finds it.
        for (const { header } of api.documents(DRIVE)) {
          // The very last step lets its admin in, and then it is whole.
          if (api.permissions.grant(header.id, admin)) continue;
          await expect(
            api.run(
              "mastheadChannelUse",
              {
                driveId: header.id,
                channelId: "blog",
              },
              admin,
            ),
          ).rejects.toMatchObject(refusal("FORBIDDEN", /can't open/));
        }
        // The second attempt may break off, too, also while it tidies up.
        const again = api.stopAt(1 + ((step * 5) % 13), step % 2 === 0);
        await api.create(admin, { origin }).catch(() => undefined);
        again();
        const created = await api.create(admin, { origin });
        expectOne(api, created);
        // Nor does it begin a second one the next time.
        await expect(api.create(admin, { origin })).resolves.toEqual(created);
        expectOne(api, created);
        await expect(
          api.run("mastheadMe", { driveId: created.driveId }, admin),
        ).resolves.toMatchObject({ member: { role: "ADMIN" } });
      }
    }
    // Five documents, each closed, made and marked, and their places.
    expect(steps).toBeGreaterThan(25);
    error.mockRestore();
  }, 60_000);

  it("counts for everything or for nothing, wherever it broke off", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const isDone of [false, true]) {
      for (let step = 1; ; step++) {
        const { api, outcome } = await stoppedAt(step, isDone);
        if (outcome === "created") break;
        const [drive] = api.documents(DRIVE);
        if (!drive || !api.permissions.grant(drive.header.id, admin)) continue;
        // Its admin can open the drive already.
        const { member } = await api.run<{ member: object | null }>(
          "mastheadMe",
          { driveId: drive.header.id },
          admin,
        );
        const other = await api.create(stranger);
        const { slug } = api.publication(other.driveId);
        expect(slug).toBe(member ? "the-daily-2" : "the-daily");
      }
    }
    error.mockRestore();
  }, 60_000);

  it("leaves the slug to others until it is finished, wherever it broke off", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const isDone of [false, true]) {
      for (let step = 1; ; step++) {
        const { api, outcome } = await stoppedAt(step, isDone);
        if (outcome === "created") break;
        const other = await api.create(stranger);
        const { driveId } = await api.create(admin, { origin });
        const slugs = [other.driveId, driveId].map(
          (id) => api.publication(id).slug,
        );
        // After the very last step, it is finished, though nobody heard of it.
        expect([
          ["the-daily", "the-daily-2"],
          ["the-daily-2", "the-daily"],
        ]).toContainEqual(slugs);
        if (!isDone) expect(slugs[0]).toBe("the-daily");
        expect(api.documents(DRIVE)).toHaveLength(2);
        expect(api.documents(PUBLICATION)).toHaveLength(2);
        expect(api.documents(GROUP)).toHaveLength(6);
        await expect(
          api.run("mastheadMe", { driveId }, admin),
        ).resolves.toMatchObject({ member: { role: "ADMIN" } });
      }
    }
    error.mockRestore();
  }, 60_000);

  it("never throws away what somebody may be using", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const api = createTestApi();
    const { driveId, publicationId } = await api.create(admin, { origin });
    // An admin of the Switchboard has given a group away, and shut all out.
    await api.permissions.revokePermission(driveId, admin);
    const own = api.permissions.owners.get(driveId) ?? "";
    const parts = [
      ...api.documents(GROUP, driveId),
      ...api.documents(PUBLICATION, driveId),
      ...api.documents(DRIVE),
    ];
    expect(parts).toHaveLength(5);
    for (const { header } of parts) {
      await api.permissions.setDocumentOwner(header.id, stranger);
      const check = isUntouched(api);
      await expect(api.create(admin, { origin })).rejects.toThrow(/Try again/);
      check();
      await api.permissions.setDocumentOwner(header.id, own);
    }
    expect(api.documents(PUBLICATION, driveId)[0].header.id).toBe(
      publicationId,
    );
    error.mockRestore();
  });

  it("starts anew if the name of a half-made one is taken by now", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    // Everything is made, and only places in the drive are missing.
    let half: TestApi | undefined;
    for (let step = 1; !half; step++) {
      const { api } = await stoppedAt(step, true);
      const [drive] = api.documents(DRIVE);
      if (drive && api.documents(GROUP, drive.header.id).length > 0) half = api;
    }
    const other = await half.create(stranger);
    expect(half.publication(other.driveId).slug).toBe("the-daily");
    const { driveId } = await half.create(admin, { origin });
    expect(half.publication(driveId).slug).toBe("the-daily-2");
    await expect(half.create(admin, { origin })).resolves.toMatchObject({
      driveId,
    });
    expect(half.documents(PUBLICATION)).toHaveLength(2);
    expect(half.documents(DRIVE)).toHaveLength(2);
    expect(half.documents(GROUP)).toHaveLength(6);
    error.mockRestore();
  });
});

describe("the slug", () => {
  it("gets a number when it is taken, also at the same moment", async () => {
    const api = createTestApi();
    // More than one page of publications.
    const created = await Promise.all(
      [admin, editor, admin, stranger].map((person) => api.create(person)),
    );
    const slugs = created.map(({ driveId }) => api.publication(driveId).slug);
    expect(new Set(slugs)).toEqual(
      new Set(["the-daily", "the-daily-2", "the-daily-3", "the-daily-4"]),
    );
  });

  it.each([
    ["Straßen & Plätze", "strassen-platze"],
    ["Écho №1!", "echo-no1"],
    ["日本語", "publication"],
    [`${"a".repeat(59)} b`, "a".repeat(59)],
  ])("of %s is %s", async (name, slug) => {
    const api = createTestApi();
    const { driveId } = await api.create(admin, { name });
    expect(api.publication(driveId).slug).toBe(slug);
  });

  it("stays within its length with a number", async () => {
    const api = createTestApi();
    const name = "a".repeat(80);
    await api.create(admin, { name });
    const { driveId } = await api.create(admin, { name });
    expect(api.publication(driveId).slug).toBe(`${"a".repeat(58)}-2`);
  });
});

describe("mastheadProtectDrive", () => {
  const opened = async () => {
    const { api, driveId } = await createNewsroom({ admins: [stranger] });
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
    // As Powerhouse does it: the owner before loses their own rights.
    const [own] = [...permissions.owners.values()];
    await permissions.revokePermission(driveId, own);
    await permissions.setDocumentOwner(driveId, reader);
    await permissions.grantPermission(driveId, reader, "ADMIN", stranger);
    await permissions.grantPermission(driveId, editor, "WRITE", reader);
    await expect(protect(stranger)).resolves.toBe(true);
    expect(permissions.protected.has(driveId)).toBe(true);
    expect(permissions.owners.get(driveId)).toBe(own);
    expect(Object.fromEntries(permissions.of(driveId))).toEqual({
      [own]: "READ",
      [admin]: "READ",
      [editor]: "READ",
      [PEOPLE.author]: "READ",
    });
    await expect(
      api.run("mastheadMe", { driveId }, admin),
    ).resolves.toMatchObject({ member: { role: "ADMIN" }, mayProtect: false });
  });

  it("takes rights from who goes on giving them away, or says it can't", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { api, driveId, protect } = await opened();
    const { doors, permissions } = api;
    const next = (n: number) => `0x${String(n).padStart(40, "0")}`;
    const revoke = permissions.revokePermission.bind(permissions);
    // Whoever loses their right makes somebody else an admin just before.
    const giveAway = async (times: number) => {
      let count = 0;
      await permissions.grantPermission(driveId, next(0), "ADMIN", admin);
      vi.spyOn(permissions, "revokePermission").mockImplementation(
        async (id, person) => {
          if (count < times && permissions.grant(id, person) === "ADMIN") {
            await doors.grant(person, id, next(++count), "ADMIN");
          }
          await revoke(id, person);
        },
      );
    };
    await giveAway(3);
    await protect(stranger);
    await expect(
      api.run("mastheadMe", { driveId }, admin),
    ).resolves.toMatchObject({ warning: null });
    await giveAway(100);
    await expect(protect(stranger)).rejects.toMatchObject(
      refusal("NOT_PROTECTED", /Try again/),
    );
    error.mockRestore();
  });

  it("finishes a change of members that broke off", async () => {
    const { api, driveId, protect } = await opened();
    await api.permissions.revokePermission(driveId, editor);
    await protect(stranger);
    expect(api.publication(driveId).members.map(({ id }) => id)).toEqual([
      admin,
      PEOPLE.author,
    ]);
  });

  it("doesn't help a drive that hangs under another one", async () => {
    const { api, driveId, protect } = await opened();
    await api.doors.link(reader, api.addDrive({ owner: reader }), driveId);
    await expect(protect(stranger)).rejects.toMatchObject(
      refusal("DRIVE_LINKED", /Ask them to undo it/),
    );
  });

  it.each(["setDocumentProtection", "setDocumentOwner"] as const)(
    "says so when %s fails, or does nothing",
    async (method) => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const { api, driveId, protect } = await opened();
      await api.permissions.setDocumentOwner(driveId, reader);
      const spy = vi.spyOn(api.permissions, method);
      for (const outcome of [
        () => spy.mockRejectedValueOnce(new Error("database is gone")),
        () => spy.mockResolvedValueOnce(),
      ]) {
        outcome();
        await expect(protect(stranger)).rejects.toMatchObject(
          refusal("NOT_PROTECTED", /Try again/),
        );
        await api.permissions.setDocumentOwner(driveId, reader);
        api.permissions.protected.delete(driveId);
      }
      error.mockRestore();
    },
  );
});
