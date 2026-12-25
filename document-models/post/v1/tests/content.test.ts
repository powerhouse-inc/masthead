import { describe, expect, it } from "vitest";
import {
  AlreadySetUp,
  DuplicateMedia,
  InvalidMedia,
  InvalidSlug,
  MediaIdUsed,
  MediaNotFound,
} from "../errors.js";
import {
  actions,
  ada,
  addPhoto,
  apply,
  applyTo,
  AT,
  bo,
  edit,
  expectRejected,
  photo,
  setUp,
  setUpInput,
  stateOf,
  time,
  utils,
} from "./helpers.js";

const idea = (...list: Parameters<typeof applyTo>[1][]) =>
  applyTo(
    utils.createDocument(),
    actions.setUp({ ...setUpInput, status: "IDEA" }),
    ...list,
  );
const cover = (mediaId: string | null) =>
  actions.setCover({ mediaId, by: ada, at: AT });

describe("Post v1 set up", () => {
  it("records the publication, the drive, the title and the author", () => {
    expect(
      stateOf(
        applyTo(
          utils.createDocument(),
          actions.setUp({ ...setUpInput, brief: "For new readers" }),
        ),
      ),
    ).toMatchObject({
      publicationId: "publication-1",
      driveId: "drive-1",
      title: "Hello",
      brief: "For new readers",
      status: "DRAFT",
      author: ada,
      contributors: [{ id: "ada", approvedBy: [] }],
      contentRevision: 0,
      createdAt: AT,
      updatedAt: AT,
    });
  });

  it("happens once", () => {
    expectRejected(
      setUp(),
      actions.setUp({ ...setUpInput, by: bo }),
      AlreadySetUp,
    );
  });

  it("starts as an idea or a draft only", () => {
    expect(stateOf(idea()).status).toBe("IDEA");
    expect(() =>
      actions.setUp({ ...setUpInput, status: "APPROVED" as "DRAFT" }),
    ).toThrow();
  });
});

describe("Post v1 text", () => {
  it("changes only the given fields, and raises the revision once", () => {
    const state = stateOf(
      setUp(
        edit({ body: "Text", tags: ["news"], excerpt: "Short", slug: "hello" }),
        edit({ title: "Hi" }, bo, time("10:00")),
      ),
    );
    expect(state).toMatchObject({
      title: "Hi",
      body: "Text",
      tags: ["news"],
      excerpt: "Short",
      slug: "hello",
      contentRevision: 2,
      updatedAt: time("10:00"),
      contributors: [
        { id: "ada", approvedBy: [] },
        { id: "bo", approvedBy: [] },
      ],
    });
  });

  it("raises nothing for a change with no effect", () => {
    const before = setUp(edit({ body: "Text", tags: ["a", "b"] }));
    const after = applyTo(
      before,
      edit({ title: "Hello", body: "Text", tags: ["a", "b"] }, bo),
      edit({}, bo),
    );
    expect(stateOf(after)).toStrictEqual(stateOf(before));
  });

  it("notices a tag that moved, was added or was removed", () => {
    for (const tags of [["b", "a"], ["a", "b", "c"], ["a"], []]) {
      expect(
        stateOf(setUp(edit({ tags: ["a", "b"] }), edit({ tags })))
          .contentRevision,
      ).toBe(2);
    }
  });

  it("clears a text with an empty one, and a slug with null", () => {
    const state = stateOf(
      setUp(
        edit({ body: "Text", excerpt: "Short", slug: "hello" }),
        edit({ title: "", body: "", excerpt: "", slug: null }),
      ),
    );
    expect(state).toMatchObject({ title: "", body: "", excerpt: "" });
    expect(state.slug).toBeNull();
    expect(state.contentRevision).toBe(2);
  });

  it("keeps the AI mark once it is set", () => {
    const marked = setUp(edit({ body: "Text", aiAssisted: true }));
    expect(stateOf(marked).aiAssisted).toBe(true);
    const state = stateOf(
      applyTo(marked, edit({ body: "New", aiAssisted: false })),
    );
    expect(state.aiAssisted).toBe(true);
    // The mark alone changes nothing that gets published.
    const alone = stateOf(setUp(edit({ aiAssisted: true })));
    expect(alone).toMatchObject({ aiAssisted: true, contentRevision: 0 });
  });

  it("accepts a slug of 80 characters", () => {
    const slug = `a1-${"b".repeat(77)}`;
    expect(stateOf(setUp(edit({ slug }))).slug).toBe(slug);
  });

  it("refuses a malformed or longer slug", () => {
    for (const slug of ["", "Hello", "a--b", "-a", "a-", "a b", "a/b"]) {
      expectRejected(setUp(), edit({ title: "Hi", slug }), InvalidSlug);
    }
    expectRejected(setUp(), edit({ slug: "a".repeat(81) }), InvalidSlug);
  });

  it("turns an idea into a draft when its body is first filled", () => {
    expect(stateOf(idea(edit({ title: "Hi", body: " \n" }))).status).toBe(
      "IDEA",
    );
    expect(stateOf(idea(edit({ body: "Text" }))).status).toBe("DRAFT");
    // An emptied draft doesn't go back.
    expect(
      stateOf(idea(edit({ body: "Text" }), edit({ body: "" }))).status,
    ).toBe("DRAFT");
  });

  it("never raises the revision for the brief", () => {
    const state = stateOf(
      idea(actions.editBrief({ brief: "Ask Cy", by: bo, at: AT })),
    );
    expect(state).toMatchObject({
      brief: "Ask Cy",
      status: "IDEA",
      contentRevision: 0,
      contributors: [{ id: "ada", approvedBy: [] }],
    });
  });
});

describe("Post v1 media", () => {
  it("adds an image and raises the revision", () => {
    const state = stateOf(setUp(addPhoto));
    expect(state.media).toStrictEqual([{ ...photo, seconds: null }]);
    expect(state.contentRevision).toBe(1);
    expectRejected(setUp(addPhoto), addPhoto, DuplicateMedia);
  });

  it("adds a video whose size isn't known", () => {
    const video = {
      id: "v1",
      ref: "attachment://v1:def",
      kind: "VIDEO",
      alt: "The press running",
      mimeType: "video/mp4",
      bytes: 4_000_000,
      seconds: 7.5,
      aiGenerated: false,
    } as const;
    const add = actions.addMedia({ ...video, by: ada, at: AT });
    expect(stateOf(setUp(add)).media).toStrictEqual([
      { ...video, width: null, height: null },
    ]);
  });

  it.each([
    ["an empty type", { mimeType: "" }],
    ["a type without a subtype", { mimeType: "image" }],
    ["a type with no subtype after the slash", { mimeType: "image/" }],
    ["a type with a space", { mimeType: "image/jp eg" }],
    ["a type with parameters", { mimeType: "image/jpeg; q=1" }],
    ["a type in capitals", { mimeType: "image/JPEG" }],
    ["a video's type for an image", { mimeType: "video/mp4" }],
    ["an image's type for a video", { kind: "VIDEO" }],
    ["a type that is neither", { mimeType: "text/html" }],
    ["a size of nothing", { bytes: 0 }],
    ["a size below nothing", { bytes: -1 }],
  ] as const)("refuses %s", (_, change) => {
    const add = actions.addMedia({ ...photo, ...change, by: ada, at: AT });
    expectRejected(setUp(), add, InvalidMedia);
  });

  it("counts a new alt text as a change", () => {
    const describePhoto = (alt: string) =>
      actions.updateMedia({ id: "m1", alt, by: ada, at: AT });
    const state = stateOf(
      setUp(
        addPhoto,
        describePhoto("A printing press"),
        describePhoto("A printing press"),
      ),
    );
    expect(state.media[0]?.alt).toBe("A printing press");
    expect(state.contentRevision).toBe(2);
  });

  it("chooses and clears the cover", () => {
    const chosen = setUp(addPhoto, cover("m1"), cover("m1"));
    expect(stateOf(chosen)).toMatchObject({
      coverId: "m1",
      contentRevision: 2,
    });
    expect(stateOf(applyTo(chosen, cover(null)))).toMatchObject({
      coverId: null,
      contentRevision: 3,
    });
  });

  it("clears removed media from the cover", () => {
    const state = stateOf(
      setUp(
        addPhoto,
        actions.addMedia({ ...photo, id: "m2", by: ada, at: AT }),
        cover("m1"),
        actions.removeMedia({ id: "m1", by: ada, at: AT }),
      ),
    );
    expect(state.media.map((media) => media.id)).toStrictEqual(["m2"]);
    expect(state).toMatchObject({ coverId: null, contentRevision: 4 });
  });

  it("never uses the id of a removed image again", () => {
    const removed = setUp(
      addPhoto,
      actions.removeMedia({ id: "m1", by: ada, at: AT }),
    );
    expect(stateOf(removed).removedMediaIds).toStrictEqual(["m1"]);
    // Whoever signed something about m1 meant the first one.
    expectRejected(removed, addPhoto, MediaIdUsed);
    expect(apply(removed, addPhoto).operations.global.at(-1)?.error).toBe(
      "Media m1 was removed, and its id can't be used again.",
    );
    applyTo(removed, actions.addMedia({ ...photo, id: "m2", by: bo, at: AT }));
  });

  it("keeps another image as the cover", () => {
    const state = stateOf(
      setUp(
        addPhoto,
        actions.addMedia({ ...photo, id: "m2", by: ada, at: AT }),
        cover("m2"),
        actions.removeMedia({ id: "m1", by: ada, at: AT }),
      ),
    );
    expect(state.coverId).toBe("m2");
  });

  it("refuses media that isn't there", () => {
    for (const action of [
      actions.updateMedia({ id: "no", alt: "A", by: ada, at: AT }),
      actions.removeMedia({ id: "no", by: ada, at: AT }),
      cover("no"),
    ]) {
      expectRejected(setUp(addPhoto), action, MediaNotFound);
    }
  });
});
