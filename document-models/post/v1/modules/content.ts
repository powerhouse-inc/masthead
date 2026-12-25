/** Setting a post up, its text and brief, and its images and videos. */
import { ph } from "document-model";
import { checkedSlug } from "../../../shared/checks.js";
import { MediaKind, postModel } from "../definition.js";
import {
  AlreadySetUp,
  DuplicateMedia,
  Frozen,
  InvalidId,
  InvalidMedia,
  InvalidSlug,
  MediaIdUsed,
  MediaNotFound,
  NotSetUp,
} from "../errors.js";
import { assertNotFrozen, assertSetUp, type State } from "./checks.js";
import { recordChange } from "./contributors.js";
import { assertIds, byAndAt } from "./inputs.js";

/** The post's slug is part of its address on the blog. */
const MAX_SLUG_LENGTH = 80;

/** A type such as `image/jpeg`, in lower case and without parameters. */
const MIME_TYPE = /^(image|video)\/[a-z0-9][a-z0-9.+-]*$/;

/** Refuses a type that doesn't fit the kind, and a size that no file has. */
function assertFile(kind: string, mimeType: string, bytes: number) {
  if (MIME_TYPE.exec(mimeType)?.[1] !== kind.toLowerCase()) {
    throw new InvalidMedia(`A file of kind ${kind} can't be "${mimeType}".`);
  }
  if (!Number.isInteger(bytes) || bytes < 1) {
    throw new InvalidMedia(`A file can't be ${bytes} bytes.`);
  }
}

export const FirstStatus = ph.enum("FirstStatus", {
  values: ["IDEA", "DRAFT"],
});

export function findMedia(state: State, id: string): State["media"][number] {
  const media = state.media.find((candidate) => candidate.id === id);
  if (media === undefined) {
    throw new MediaNotFound(`The post has no media with id ${id}.`);
  }
  return media;
}

const isSameList = (one: string[], other: string[]) =>
  one.length === other.length &&
  one.every((value, index) => value === other[index]);

export const postContent = postModel.module("content", {
  operations: ({ global }) => ({
    setUp: global({
      input: ph.input({
        fields: {
          publicationId: ph.PHID({ required: true }),
          driveId: ph.PHID({ required: true }),
          title: ph.String({ required: true }),
          brief: ph.String(),
          status: ph.ref(FirstStatus, { required: true }),
          ...byAndAt,
        },
      }),
      errors: [InvalidId, AlreadySetUp],
      reduce(state, input, { errors }) {
        assertIds(input);
        if (state.publicationId !== null) {
          throw new errors.AlreadySetUp("The post has been set up.");
        }
        state.publicationId = input.publicationId;
        state.driveId = input.driveId;
        state.title = input.title;
        state.brief = input.brief ?? "";
        state.status = input.status;
        state.author = { id: input.by.id };
        state.contributors = [{ id: input.by.id, approvedBy: [] }];
        state.createdAt = input.at;
        state.updatedAt = input.at;
      },
    }),

    editContent: global({
      input: ph.input({
        description:
          "Fields left out stay as they are. A slug of null clears it.",
        fields: {
          title: ph.String(),
          slug: ph.String(),
          excerpt: ph.String(),
          body: ph.String(),
          tags: ph.list(ph.String({ required: true })),
          aiAssisted: ph.Boolean({
            description: "True if AI helped. It can't be taken back.",
          }),
          ...byAndAt,
        },
      }),
      errors: [InvalidId, NotSetUp, Frozen, InvalidSlug],
      reduce(state, input) {
        assertIds(input);
        assertNotFrozen(state);
        const title = input.title ?? state.title;
        const excerpt = input.excerpt ?? state.excerpt;
        const body = input.body ?? state.body;
        const tags = input.tags ?? state.tags;
        const slug =
          typeof input.slug === "string"
            ? checkedSlug(input.slug, MAX_SLUG_LENGTH)
            : input.slug === null
              ? null
              : state.slug;
        const changed =
          title !== state.title ||
          excerpt !== state.excerpt ||
          body !== state.body ||
          slug !== state.slug ||
          !isSameList(tags, state.tags);
        if (input.aiAssisted) state.aiAssisted = true;
        if (!changed) return;
        Object.assign(state, { title, excerpt, body, slug, tags: [...tags] });
        recordChange(state, input.by, input.at);
      },
    }),

    editBrief: global({
      input: ph.input({
        fields: { brief: ph.String({ required: true }), ...byAndAt },
      }),
      errors: [InvalidId, NotSetUp],
      reduce(state, input) {
        assertIds(input);
        assertSetUp(state);
        state.brief = input.brief;
      },
    }),

    addMedia: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          ref: ph.AttachmentRef({ required: true }),
          kind: ph.ref(MediaKind, { required: true }),
          alt: ph.String({ required: true }),
          mimeType: ph.String({ required: true }),
          bytes: ph.Int({ required: true }),
          width: ph.Int(),
          height: ph.Int(),
          seconds: ph.Float(),
          aiGenerated: ph.Boolean({ required: true }),
          ...byAndAt,
        },
      }),
      errors: [
        InvalidId,
        NotSetUp,
        Frozen,
        DuplicateMedia,
        MediaIdUsed,
        InvalidMedia,
      ],
      reduce(state, input, { errors }) {
        assertIds(input);
        assertNotFrozen(state);
        if (state.media.some((media) => media.id === input.id)) {
          throw new errors.DuplicateMedia(`Media ${input.id} exists.`);
        }
        if (state.removedMediaIds.includes(input.id)) {
          throw new errors.MediaIdUsed(
            `Media ${input.id} was removed, and its id can't be used again.`,
          );
        }
        assertFile(input.kind, input.mimeType, input.bytes);
        state.media.push({
          id: input.id,
          ref: input.ref,
          kind: input.kind,
          alt: input.alt,
          mimeType: input.mimeType,
          bytes: input.bytes,
          width: input.width ?? null,
          height: input.height ?? null,
          seconds: input.seconds ?? null,
          aiGenerated: input.aiGenerated,
        });
        recordChange(state, input.by, input.at);
      },
    }),

    updateMedia: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          alt: ph.String({ required: true }),
          ...byAndAt,
        },
      }),
      errors: [InvalidId, NotSetUp, Frozen, MediaNotFound],
      reduce(state, input) {
        assertIds(input);
        assertNotFrozen(state);
        const media = findMedia(state, input.id);
        if (media.alt === input.alt) return;
        media.alt = input.alt;
        recordChange(state, input.by, input.at);
      },
    }),

    removeMedia: global({
      input: ph.input({
        fields: { id: ph.OID({ required: true }), ...byAndAt },
      }),
      errors: [InvalidId, NotSetUp, Frozen, MediaNotFound],
      reduce(state, input) {
        assertIds(input);
        assertNotFrozen(state);
        findMedia(state, input.id);
        state.media = state.media.filter((media) => media.id !== input.id);
        state.removedMediaIds.push(input.id);
        if (state.coverId === input.id) state.coverId = null;
        for (const destination of state.destinations) {
          if (destination.mediaId === input.id) destination.mediaId = null;
        }
        recordChange(state, input.by, input.at);
      },
    }),

    setCover: global({
      input: ph.input({
        fields: {
          mediaId: ph.OID({ description: "Null for no cover." }),
          ...byAndAt,
        },
      }),
      errors: [InvalidId, NotSetUp, Frozen, MediaNotFound],
      reduce(state, input) {
        assertIds(input);
        assertNotFrozen(state);
        const mediaId = input.mediaId ?? null;
        if (mediaId !== null) findMedia(state, mediaId);
        if (state.coverId === mediaId) return;
        state.coverId = mediaId;
        recordChange(state, input.by, input.at);
      },
    }),
  }),
});
