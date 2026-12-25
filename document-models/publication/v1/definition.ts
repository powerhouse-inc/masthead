/**
 * Version 1 of the Publication document model: its metadata, state types
 * and initial state. Codegen writes this file once and never regenerates it.
 */
import { defineDocumentModel, ph } from "document-model";

export const PublicationItem = ph.object("PublicationItem", {
  fields: {
    id: ph.OID({ required: true }),
    label: ph.String({ required: true }),
    done: ph.Boolean({ required: true }),
  },
});

export const publicationModel = defineDocumentModel({
  id: "masthead/publication",
  name: "Publication",
  description: "",
  extension: ".mhpub",
  version: 1,
  author: {
    name: "masthead",
    website: null,
  },
  scopes: {
    global: {
      schema: ph.object("PublicationState", {
        fields: {
          items: ph.list(ph.ref(PublicationItem, { required: true }), {
            required: true,
          }),
        },
      }),
      initialValue: { items: [] },
    },
  },
});
