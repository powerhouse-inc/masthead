/**
 * Version 1 of the Post document model: its metadata, state types
 * and initial state. Codegen writes this file once and never regenerates it.
 *
 * One document is one post: its text and media, where it goes, its reviews,
 * its schedule and its deliveries. The API checks who may do what. The
 * reducers keep the promise that nothing goes online unless the required
 * people approved exactly that text.
 */
import { defineDocumentModel, ph } from "document-model";

export const PostStatus = ph.enum("PostStatus", {
  values: [
    "IDEA",
    "DRAFT",
    "IN_REVIEW",
    "CHANGES_REQUESTED",
    "APPROVED",
    "PUBLISHING",
    "PUBLISHED",
    "ARCHIVED",
  ],
});

export const MediaKind = ph.enum("MediaKind", { values: ["IMAGE", "VIDEO"] });

export const DestinationRole = ph.enum("DestinationRole", {
  values: ["MAIN", "TEASER", "COPY", "POST"],
});

export const Verdict = ph.enum("Verdict", {
  values: ["APPROVE", "REQUEST_CHANGES"],
});

export const MissedReason = ph.enum("MissedReason", {
  values: ["NOT_APPROVED", "TOO_LATE"],
});

export const DeliveryStatus = ph.enum("DeliveryStatus", {
  values: [
    "QUEUED",
    "WAITING",
    "SENDING",
    "SENT",
    "FAILED",
    "UNCLEAR",
    "NEEDS_ACTION",
    "NEEDS_APPROVAL",
    "SKIPPED",
  ],
});

export const Person = ph.object("Person", {
  description:
    "A member, or former member, of the publication, which holds their name.",
  fields: { id: ph.OID({ required: true }) },
});

export const Media = ph.object("Media", {
  fields: {
    id: ph.OID({ required: true }),
    ref: ph.AttachmentRef({ required: true }),
    kind: ph.ref(MediaKind, { required: true }),
    alt: ph.String({ required: true }),
    /**
     * The file's type and size as the app claims them. The server checks the
     * real file before it is served or sent.
     */
    mimeType: ph.String({ required: true }),
    bytes: ph.Int({ required: true }),
    width: ph.Int(),
    height: ph.Int(),
    seconds: ph.Float(),
    aiGenerated: ph.Boolean({ required: true }),
  },
});

export const Destination = ph.object("Destination", {
  fields: {
    channelId: ph.OID({ required: true }),
    role: ph.ref(DestinationRole, { required: true }),
    /** Null when it uses the post's body. */
    text: ph.String(),
    /** Null when it uses the post's cover, or goes without media. */
    mediaId: ph.OID(),
    /** It goes without an image or video, also if the post has a cover. */
    withoutMedia: ph.Boolean({ required: true }),
    /** For a teaser: how long after the main post it goes. */
    delayMinutes: ph.Int({ required: true }),
  },
});

export const Contributor = ph.object("Contributor", {
  fields: {
    id: ph.OID({ required: true }),
    approvedBy: ph.list(ph.OID({ required: true }), {
      required: true,
      description:
        "The other people who have approved this person's words since they last changed something.",
    }),
  },
});

export const Review = ph.object("Review", {
  fields: {
    id: ph.OID({ required: true }),
    reviewer: ph.ref(Person, { required: true }),
    verdict: ph.ref(Verdict, { required: true }),
    comment: ph.String(),
    contentHash: ph.String({
      required: true,
      description:
        "What it is about: the hash that `fingerprint` gives for the text. If a place goes afterwards, this becomes the hash without it.",
    }),
    contentRevision: ph.Int({ required: true }),
    at: ph.DateTime({ required: true }),
  },
});

export const Schedule = ph.object("Schedule", {
  fields: {
    slotAt: ph.DateTime({ required: true }),
    slotId: ph.OID(),
  },
});

export const DestinationReview = ph.object("DestinationReview", {
  fields: {
    reviewer: ph.ref(Person, { required: true }),
    verdict: ph.ref(Verdict, { required: true }),
    comment: ph.String(),
    contentHash: ph.String({
      required: true,
      description:
        "What it is about: the hash that `destinationFingerprint` gives.",
    }),
    at: ph.DateTime({ required: true }),
  },
});

export const Delivery = ph.object("Delivery", {
  fields: {
    channelId: ph.OID({ required: true }),
    status: ph.ref(DeliveryStatus, { required: true }),
    url: ph.URL(),
    error: ph.String(),
    attempts: ph.Int({ required: true }),
    /** When the status was recorded. */
    at: ph.DateTime({ required: true }),
    approved: ph.Boolean({
      required: true,
      description:
        "Whether the destination's text and media, as they are now, are approved.",
    }),
    contributors: ph.list(ph.ref(Contributor, { required: true }), {
      required: true,
      description:
        "Empty until the destination is reopened. Then whose words it holds, like the post's contributors.",
    }),
    reviews: ph.list(ph.ref(DestinationReview, { required: true }), {
      required: true,
      description: "The verdicts on the last change to this destination.",
    }),
  },
});

export const Comment = ph.object("Comment", {
  fields: {
    id: ph.OID({ required: true }),
    author: ph.ref(Person, { required: true }),
    text: ph.String({ required: true }),
    at: ph.DateTime({ required: true }),
  },
});

export const PostState = ph.object("PostState", {
  fields: {
    /** Null until the post is set up. */
    publicationId: ph.PHID(),
    driveId: ph.PHID(),
    author: ph.ref(Person),
    createdAt: ph.DateTime(),
    /** When something that gets published last changed. */
    updatedAt: ph.DateTime(),
    status: ph.ref(PostStatus, { required: true }),
    title: ph.String({ required: true }),
    slug: ph.String(),
    excerpt: ph.String({ required: true }),
    /** Markdown. */
    body: ph.String({ required: true }),
    tags: ph.list(ph.String({ required: true }), { required: true }),
    /** Planning only, never published. */
    brief: ph.String({ required: true }),
    aiAssisted: ph.Boolean({ required: true }),
    media: ph.list(ph.ref(Media, { required: true }), { required: true }),
    /** Signed actions name media by id, so an id is never used again. */
    removedMediaIds: ph.list(ph.OID({ required: true }), { required: true }),
    coverId: ph.OID(),
    destinations: ph.list(ph.ref(Destination, { required: true }), {
      required: true,
    }),
    /** Goes up with every change to something that gets published. */
    contentRevision: ph.Int({ required: true }),
    contributors: ph.list(ph.ref(Contributor, { required: true }), {
      required: true,
    }),
    reviews: ph.list(ph.ref(Review, { required: true }), { required: true }),
    /**
     * When a review made the post approved. Null once more if it leaves that
     * status before publishing starts.
     */
    approvedAt: ph.DateTime(),
    /**
     * Why an approved post went back to review, or what may be out of a post that
     * is a draft again.
     */
    returnReason: ph.String(),
    schedule: ph.ref(Schedule),
    /** The slot that passed without the post going out. */
    missedAt: ph.DateTime(),
    missedReason: ph.ref(MissedReason),
    /** When the current or last round of publishing started. */
    publishingStartedAt: ph.DateTime(),
    /** How often publishing has started. */
    publishRound: ph.Int({ required: true }),
    deliveries: ph.list(ph.ref(Delivery, { required: true }), {
      required: true,
    }),
    publishedAt: ph.DateTime(),
    offBlogAt: ph.DateTime(),
    comments: ph.list(ph.ref(Comment, { required: true }), { required: true }),
  },
});

export const postModel = defineDocumentModel({
  id: "masthead/post",
  name: "Post",
  description:
    "One post: its text and media, where it goes, its reviews, schedule and deliveries.",
  extension: ".mhpost",
  version: 1,
  author: {
    name: "masthead",
    website: null,
  },
  scopes: {
    global: {
      schema: PostState,
      initialValue: {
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
      },
    },
  },
});
