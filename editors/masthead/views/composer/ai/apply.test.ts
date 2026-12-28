import { expect, it, vi } from "vitest";
import { sampleNewsroom } from "../../../dev/sample.js";
import { value } from "../../../dev/promises/world.js";
import { createDraft } from "../draft.js";
import { applyTo } from "./apply.js";

async function open() {
  const newsroom = sampleNewsroom();
  const { actions } = newsroom.snapshot();
  const { postId } = await value(
    actions.createPost({ title: "", status: "DRAFT", destinations: [] }),
  );
  const draft = createDraft({
    postId,
    ready: () => newsroom.snapshot(),
    keep: () => true,
  });
  return { newsroom, postId, draft, words: () => draft.view().words };
}
const nothing = () => {};

it("puts several texts in, and takes them out again together", async () => {
  const { draft, words } = await open();
  const back = applyTo(
    draft,
    [
      { field: "title", next: "Gulls", was: "" },
      { field: "body", next: "They are back.", was: "" },
      { field: "tags", next: "birds, harbour", was: "" },
    ],
    (typed) => draft.write("slug", typed.toLowerCase()),
  );
  expect(words()).toMatchObject({
    ...{ title: "Gulls", body: "They are back.", slug: "gulls" },
    tags: "birds, harbour",
  });
  back?.();
  expect(words()).toMatchObject({ title: "", body: "", slug: "", tags: "" });
});

it("changes nothing if one of them doesn’t fit any more", async () => {
  const { draft, words } = await open();
  draft.write("title", "Terns");
  const follow = vi.fn();
  const changes = [
    { field: "body", next: "They are back.", was: "" },
    { field: "title", next: "Gulls", was: "" },
  ] as const;
  expect(applyTo(draft, changes, follow)).toBeNull();
  expect(words()).toMatchObject({ title: "Terns", body: "" });
  expect(follow).not.toHaveBeenCalled();
});

it("keeps what a colleague has written elsewhere in the text", async () => {
  const { newsroom, postId, draft, words } = await open();
  const was = "One gull came back.\n\nNobody knows why.\n\nWe asked.";
  draft.write("body", was);
  await draft.flush();
  const next = was.replace("Nobody knows why.", "Why? Ask the keeper.");
  const dario = newsroom.deskOf("dario").snapshot();
  const now = dario.posts.find(({ id }) => id === postId)!;
  await value(
    dario.actions.editPost(
      postId,
      { body: was.replace("One gull", "Two gulls") },
      now.state.contentRevision,
    ),
  );
  draft.look();
  expect(
    applyTo(draft, [{ field: "body", next, was }], nothing),
  ).not.toBeNull();
  expect(words().body).toBe(
    "Two gulls came back.\n\nWhy? Ask the keeper.\n\nWe asked.",
  );
});

it("goes through the ordinary way, so it needs an approval", async () => {
  const { newsroom, postId, draft } = await open();
  applyTo(draft, [{ field: "body", next: "Back.", was: "" }], nothing);
  await draft.flush();
  const post = newsroom.snapshot().posts.find(({ id }) => id === postId)!;
  expect(post.state.body).toBe("Back.");
  expect(post.approved).toBeNull();
  expect(post.changedBy).toBe("noor");
});
