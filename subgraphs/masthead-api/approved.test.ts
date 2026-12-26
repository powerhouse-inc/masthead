import type { Action } from "document-model";
import { fingerprint } from "../../document-models/post/fingerprint.js";
import { Post } from "../../document-models/post/index.js";
import { approvedWith, keepApproved, lastApproved } from "./approved.js";
import { postTables } from "./post-tables.js";
import { testDatabase } from "./testing.js";
import { rehearse } from "./writes.js";

const { actions } = Post;
const bo = { id: "0xb0" };
const eli = { id: "0xe1" };
const at = "2026-12-25T12:00:00.000Z";
const rules = {
  requiredApprovals: 1,
  allowSelfApproval: false,
  reviewers: [eli.id],
};

type PostDocument = ReturnType<typeof Post.utils.createDocument>;
const play = (post: PostDocument, ...steps: Action[]) =>
  rehearse(Post, post, steps);
const approve = (post: PostDocument, id: string) =>
  play(
    post,
    actions.review({
      id,
      verdict: "APPROVE",
      contentHash: fingerprint(post.state.global),
      rules,
      by: eli,
      at,
    }),
  );
const submitted = () =>
  play(
    Post.utils.createDocument(),
    actions.setUp({
      ...{ publicationId: "p", driveId: "d", title: "One", status: "DRAFT" },
      ...{ by: bo, at },
    }),
    actions.editContent({ body: "First", by: bo, at }),
    actions.setDestinations({
      destinations: [
        { channelId: "x", role: "POST", delayMinutes: 0 },
        { channelId: "y", role: "POST", delayMinutes: 0 },
      ],
      ...{ by: bo, at },
    }),
    actions.submit({ by: bo, at }),
  );

const tables = () => postTables({ relationalDb: testDatabase });
const rowsOf = async (postId: string) =>
  (await tables())
    .selectFrom("approved")
    .selectAll()
    .where("post_id", "=", postId)
    .orderBy("number")
    .execute();

describe("the approved version", () => {
  it("is none before the first approval", () => {
    const { global } = submitted().state;
    expect(approvedWith(global)).toBeUndefined();
  });

  it("is kept once for each approval, in their order", async () => {
    const db = await tables();
    const postId = crypto.randomUUID();
    const one = approve(submitted(), "1");
    const edited = play(
      one,
      actions.editContent({ body: "Second", by: bo, at }),
    );
    const two = approve(edited, "2");
    const back = approve(
      play(two, actions.editContent({ body: "First", by: bo, at })),
      "3",
    );
    for (const post of [one, one, edited, two, two, back]) {
      await keepApproved(db, postId, [post.state.global]);
    }
    const rows = await rowsOf(postId);
    expect(rows.map(({ number }) => number)).toEqual([1, 2, 3]);
    expect(rows.map(({ content_hash }) => content_hash)).toEqual(
      [one, two, back].map(({ state }) => fingerprint(state.global)),
    );
    expect(rows[0]).toMatchObject({ approved_at: at });
    // The last one is the last, although the first had the same text.
    const later = play(
      back,
      actions.editContent({ body: "Third", by: bo, at }),
    );
    await expect(
      lastApproved(db, postId, later.state.global),
    ).resolves.toMatchObject({ body: "First", contentRevision: 4 });
  });

  it("follows when a place is taken away, which needs no approval", () => {
    const post = play(
      approve(submitted(), "1"),
      actions.removeDestination({ channelId: "y", by: bo, at }),
    ).state.global;
    expect(approvedWith(post)?.destinations).toHaveLength(1);
  });

  it("stays the one before if nothing went out and all begins anew", () => {
    const approved = approve(submitted(), "1");
    const version = approvedWith(approved.state.global);
    const draft = play(
      approved,
      actions.schedule({ slotAt: at, by: eli, at }),
      actions.startPublishing({
        deliveries: [
          { channelId: "x", status: "QUEUED" },
          { channelId: "y", status: "QUEUED" },
        ],
        ...{ contentHash: fingerprint(approved.state.global), rules, at },
      }),
      ...["x", "y"].map((channelId) =>
        actions.recordDelivery({
          ...{ channelId, status: "SKIPPED", attempts: 0, at },
        }),
      ),
    ).state.global;
    expect(draft.status).toBe("DRAFT");
    expect(approvedWith(draft, version)).toBe(version);
  });
});
