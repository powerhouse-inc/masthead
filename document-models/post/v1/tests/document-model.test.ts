import { describe, expect, it } from "vitest";
import { PostV1 } from "../../index.js";

describe("Post v1", () => {
  it("creates an empty idea that isn't set up", () => {
    const document = PostV1.utils.createDocument();
    expect(document.header.documentType).toBe("masthead/post");
    expect(document.state.global).toStrictEqual({
      publicationId: null,
      driveId: null,
      author: null,
      createdAt: null,
      updatedAt: null,
      status: "IDEA",
      title: "",
      slug: null,
      excerpt: "",
      body: "",
      tags: [],
      brief: "",
      aiAssisted: false,
      media: [],
      removedMediaIds: [],
      coverId: null,
      destinations: [],
      contentRevision: 0,
      contributors: [],
      reviews: [],
      approvedAt: null,
      returnReason: null,
      schedule: null,
      missedAt: null,
      missedReason: null,
      publishingStartedAt: null,
      publishRound: 0,
      deliveries: [],
      publishedAt: null,
      offBlogAt: null,
      comments: [],
    });
  });
});
