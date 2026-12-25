/**
 * Version 1 of the Post document model: its metadata, state types
 * and initial state. Codegen writes this file once and never regenerates it.
 */
import { defineDocumentModel, ph } from "document-model";

export const PostItem = ph.object("PostItem", {
  fields: {
    id: ph.OID({ required: true }),
    label: ph.String({ required: true }),
    done: ph.Boolean({ required: true }),
  },
});

export const postModel = defineDocumentModel({
  id: "masthead/post",
  name: "Post",
  description: "",
  extension: ".mhpost",
  version: 1,
  author: {
    name: "masthead",
    website: null,
  },
  scopes: {
    global: {
      schema: ph.object("PostState", {
        fields: {
          items: ph.list(ph.ref(PostItem, { required: true }), {
            required: true,
          }),
        },
      }),
      initialValue: { items: [] },
    },
  },
});
