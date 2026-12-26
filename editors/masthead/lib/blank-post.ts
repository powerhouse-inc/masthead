/** A draft that goes to these places and has nothing else yet, for sentences. */
import type { DestinationChoice, PostState } from "./newsroom.js";

const BLANK: PostState = {
  publicationId: null,
  driveId: null,
  author: null,
  createdAt: null,
  updatedAt: null,
  status: "DRAFT",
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
};

export const stateFor = (places: readonly DestinationChoice[]): PostState => ({
  ...BLANK,
  destinations: places.map(({ channelId, role, delayMinutes }) => ({
    channelId,
    role,
    delayMinutes,
    text: null,
    mediaId: null,
    withoutMedia: false,
  })),
});
