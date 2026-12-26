/** Builds posts for the sample and for tests, one real action after another. */
import { Post } from "../../../document-models/post/index.js";
import type { ReviewRules } from "../../../document-models/post/approval.js";
import { fingerprint } from "../../../document-models/post/fingerprint.js";
import { firstDeliveries, type ModuleOf } from "../../../lib/deliveries.js";
import {
  emptyPost,
  played,
  verdict,
  type PostStep,
  type StoredPost,
} from "../lib/memory-posts.js";
import type { Delivery, DestinationChoice } from "../lib/newsroom.js";

const { actions } = Post;

export interface PostPlan {
  id: string;
  title: string;
  author: string;
  /** When it was written. */
  at: string;
  /** Its id, if it is written and goes to the blog. */
  slug?: string;
  body?: string;
  excerpt?: string;
  tags?: string[];
  brief?: string;
  status?: "IDEA" | "DRAFT";
  destinations?: DestinationChoice[];
  /** The alt text of its image. */
  image?: string;
}

type Text = Omit<Parameters<typeof actions.editContent>[0], "by" | "at">;

export const goesTo = {
  main: (channelId: string): DestinationChoice => ({
    channelId,
    role: "MAIN",
    delayMinutes: 0,
  }),
  teaser: (
    channelId: string,
    delayMinutes: number,
    text?: string,
  ): DestinationChoice => ({ channelId, role: "TEASER", delayMinutes, text }),
  alone: (channelId: string, text?: string): DestinationChoice => ({
    channelId,
    role: "POST",
    delayMinutes: 0,
    text,
  }),
};

export const steps = {
  edited: (id: string, at: string, change: Text): PostStep =>
    actions.editContent({ ...change, by: { id }, at }),
  placed: (
    id: string,
    at: string,
    destinations: DestinationChoice[],
  ): PostStep => actions.setDestinations({ destinations, by: { id }, at }),
  submitted: (id: string, at: string): PostStep =>
    actions.submit({ by: { id }, at }),
  withdrawn: (id: string, at: string): PostStep =>
    actions.withdraw({ by: { id }, at }),
  approved: (id: string, at: string, rules: ReviewRules): PostStep =>
    verdict({ by: { id }, at, rules }),
  sentBack: (
    id: string,
    at: string,
    rules: ReviewRules,
    comment: string,
  ): PostStep => verdict({ by: { id }, at, rules, comment }),
  /** The new text of a place that had refused it. */
  changedPlace: (
    id: string,
    at: string,
    channelId: string,
    text: string,
  ): PostStep => actions.reopenDestination({ channelId, text, by: { id }, at }),
  approvedPlace: (
    id: string,
    at: string,
    rules: ReviewRules,
    channelId: string,
  ): PostStep => verdict({ by: { id }, at, rules }, channelId),
  sentBackPlace: (
    id: string,
    at: string,
    rules: ReviewRules,
    channelId: string,
    comment: string,
  ): PostStep => verdict({ by: { id }, at, rules, comment }, channelId),
  comment: (id: string, at: string, text: string): PostStep =>
    actions.addComment({ id: `${id}-${at}`, text, by: { id }, at }),
  slot: (slotAt: string, by: string, at: string, slotId?: string): PostStep =>
    actions.schedule({ slotAt, slotId, by: { id: by }, at }),
  missed: (at: string): PostStep =>
    actions.markMissed({ reason: "NOT_APPROVED", at }),
  started:
    (at: string, rules: ReviewRules, moduleOf: ModuleOf): PostStep =>
    (state) =>
      actions.startPublishing({
        deliveries: firstDeliveries(state.destinations, moduleOf),
        contentHash: fingerprint(state),
        rules: { ...rules, reviewers: [...rules.reviewers] },
        at,
      }),
  delivered: (
    channelId: string,
    status: Delivery["status"],
    at: string,
    more: { url?: string; error?: string } = {},
  ): PostStep =>
    actions.recordDelivery({ channelId, status, attempts: 1, at, ...more }),
  offBlog: (id: string, at: string): PostStep =>
    actions.takeOffBlog({ by: { id }, at }),
  archived: (id: string, at: string): PostStep =>
    actions.archive({ by: { id }, at }),
};

/** A draft with all its text, followed by the steps. */
export function buildPost(plan: PostPlan, ...rest: PostStep[]): StoredPost {
  const { id, title, author, at } = plan;
  const by = { id: author };
  const { brief, status = "DRAFT", destinations = [], image } = plan;
  const { body, excerpt, tags } = plan;
  const needsSlug =
    body !== undefined &&
    destinations.some(({ channelId }) => channelId === "blog");
  const slug = plan.slug ?? (needsSlug ? id : undefined);
  const media = `${id}-cover`;
  const origin = { publicationId: "publication", driveId: "drive" };
  return played(
    emptyPost(id),
    actions.setUp({ ...origin, title, brief, status, by, at }),
    ...(destinations.length > 0
      ? [actions.setDestinations({ destinations, by, at })]
      : []),
    actions.editContent({ slug, body, excerpt, tags, by, at }),
    ...(image === undefined
      ? []
      : [
          actions.addMedia({
            id: media,
            ref: `attachment://v1:${media}`,
            kind: "IMAGE",
            alt: image,
            mimeType: "image/png",
            bytes: 180_000,
            width: 1200,
            height: 900,
            aiGenerated: false,
            by,
            at,
          }),
          actions.setCover({ mediaId: media, by, at }),
        ]),
    ...rest,
  );
}
