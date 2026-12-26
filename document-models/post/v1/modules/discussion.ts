/** Comments on the post, and putting it away. */
import { ph } from "document-model";
import { postModel } from "../definition.js";
import {
  CommentNotFound,
  CommentRequired,
  DuplicateComment,
  InvalidId,
  NotSetUp,
  NotYourComment,
  WrongStatus,
} from "../errors.js";
import { isBlank } from "../../complete.js";
import { assertSetUp, assertStatus, type State } from "./checks.js";
import { assertIds, byAndAt } from "./inputs.js";

function indexOfComment(state: State, id: string): number {
  const index = state.comments.findIndex((comment) => comment.id === id);
  if (index === -1) throw new CommentNotFound(`No comment has id ${id}.`);
  return index;
}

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
          author: { id: input.by.id },
          text: input.text,
          at: input.at,
        });
      },
    }),

    removeComment: global({
      input: ph.input({
        description: "For editors, who may remove anybody's.",
        fields: { id: ph.OID({ required: true }), ...byAndAt },
      }),
      errors: [InvalidId, NotSetUp, CommentNotFound],
      reduce(state, input) {
        assertIds(input);
        assertSetUp(state);
        state.comments.splice(indexOfComment(state, input.id), 1);
      },
    }),

    removeOwnComment: global({
      input: ph.input({
        description:
          "For everybody. The reactor's policy can't tell whose a comment is, so this operation does.",
        fields: { id: ph.OID({ required: true }), ...byAndAt },
      }),
      errors: [InvalidId, NotSetUp, CommentNotFound, NotYourComment],
      reduce(state, input, { errors }) {
        assertIds(input);
        assertSetUp(state);
        const index = indexOfComment(state, input.id);
        if (state.comments[index].author.id !== input.by.id) {
          throw new errors.NotYourComment("Somebody else wrote this comment.");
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
