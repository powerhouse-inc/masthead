/** Comments on the post, and putting it away. */
import { ph } from "document-model";
import { postModel } from "../definition.js";
import {
  CommentNotFound,
  CommentRequired,
  DuplicateComment,
  InvalidId,
  NotSetUp,
  WrongStatus,
} from "../errors.js";
import { assertSetUp, assertStatus, isBlank } from "./checks.js";
import { assertIds, byAndAt } from "./inputs.js";

export const postDiscussion = postModel.module("discussion", {
  operations: ({ global }) => ({
    addComment: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          text: ph.String({ required: true }),
          ...byAndAt,
        },
      }),
      errors: [InvalidId, NotSetUp, DuplicateComment, CommentRequired],
      reduce(state, input, { errors }) {
        assertIds(input);
        assertSetUp(state);
        if (state.comments.some((comment) => comment.id === input.id)) {
          throw new errors.DuplicateComment(`Comment ${input.id} exists.`);
        }
        if (isBlank(input.text)) {
          throw new errors.CommentRequired("A comment can't be blank.");
        }
        state.comments.push({
          id: input.id,
          author: { id: input.by.id, name: input.by.name },
          text: input.text,
          at: input.at,
        });
      },
    }),

    removeComment: global({
      input: ph.input({
        fields: { id: ph.OID({ required: true }), ...byAndAt },
      }),
      errors: [InvalidId, NotSetUp, CommentNotFound],
      reduce(state, input, { errors }) {
        assertIds(input);
        assertSetUp(state);
        const index = state.comments.findIndex(
          (comment) => comment.id === input.id,
        );
        if (index === -1) {
          throw new errors.CommentNotFound(`No comment has id ${input.id}.`);
        }
        state.comments.splice(index, 1);
      },
    }),

    archive: global({
      input: ph.input({ fields: byAndAt }),
      errors: [InvalidId, NotSetUp, WrongStatus],
      reduce(state, input) {
        assertIds(input);
        assertStatus(
          state,
          "IDEA",
          "DRAFT",
          "IN_REVIEW",
          "CHANGES_REQUESTED",
          "APPROVED",
          "PUBLISHED",
        );
        state.status = "ARCHIVED";
        state.schedule = null;
        if (state.publishedAt === null) state.approvedAt = null;
      },
    }),

    restore: global({
      input: ph.input({ fields: byAndAt }),
      errors: [InvalidId, NotSetUp, WrongStatus],
      reduce(state, input) {
        assertIds(input);
        assertStatus(state, "ARCHIVED");
        state.status = state.publishedAt === null ? "DRAFT" : "PUBLISHED";
      },
    }),
  }),
});
