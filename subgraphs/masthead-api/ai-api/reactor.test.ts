/**
 * On a real reactor with all its permissions on: what the other tests take for
 * granted about reading the publication and a post.
 */
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { createTestAi } from "../ai/testing.js";
import { PEOPLE, refusal } from "../testing.js";
import { createTestReactor } from "../testing-reactor.js";
import { provideAi, stopAiApi } from "./runtime.js";
import { KEY, says, started } from "./testing.js";

const service = await createTestAi();
const base = createTestRelationalDb();
provideAi({
  relationalDb: base,
  fetch: service.deps.fetch,
  now: service.deps.now,
  env: { OPENROUTER_API_KEY: KEY },
  files: () => ({
    upload: () => Promise.reject(new Error("not used")),
    download: () => Promise.reject(new Error("not used")),
  }),
  log: () => {},
});
const reactor = await createTestReactor();
afterAll(async () => {
  await stopAiApi();
  provideAi(undefined);
  await reactor.stop();
  await base.destroy();
  await service.destroy();
});

it("reads the publication's document for each call", async () => {
  const room = await reactor.newsroom();
  const { driveId } = room;
  await room.run("mastheadUpdateSettings", { tagline: "News from the quay" });
  await room.run("mastheadSetAiSettings", { monthlyBudgetUsd: 3 });
  service.answer(
    says({ title: "Gulls", text: "Loud.", excerpt: "", tags: [] }),
  );
  await expect(
    reactor.run(
      "mastheadAiDraft",
      { driveId, request: crypto.randomUUID(), brief: "Gulls" },
      PEOPLE.author,
    ),
  ).resolves.toMatchObject({ title: "Gulls" });
  expect(JSON.stringify(service.sent[0].body)).toContain("News from the quay");
  await expect(
    reactor.run("mastheadAiBudget", { driveId }, PEOPLE.admin),
  ).resolves.toMatchObject({ limitUsd: 3 });
  await expect(
    reactor.run("mastheadAi", { driveId }, PEOPLE.stranger),
  ).rejects.toMatchObject(refusal("FORBIDDEN", /admin/));

  // A post as the API made it, read as the person who asks.
  const video = (postId: string) =>
    reactor.run(
      "mastheadAiVideo",
      {
        driveId,
        request: crypto.randomUUID(),
        postId,
        prompt: "Gulls",
        seconds: 5,
        acceptedMaxUsd: 1,
      },
      PEOPLE.editor,
    );
  await expect(video("nowhere")).rejects.toMatchObject(
    refusal("POST_NOT_FOUND", /./),
  );
  service.answer(started);
  await expect(video(await room.post(PEOPLE.editor))).resolves.toMatchObject({
    state: "RUNNING",
  });

  await room.run("mastheadSetAiSettings", { monthlyBudgetUsd: 0 });
  await expect(
    reactor.run(
      "mastheadAiDraft",
      { driveId, request: crypto.randomUUID(), brief: "Gulls" },
      PEOPLE.editor,
    ),
  ).rejects.toMatchObject(refusal("AI_BUDGET", /\$0\.00/));
});
