/**
 * The types of the masthead-api subgraph, as `ph` descriptors. Codegen
 * writes this file once and never regenerates it.
 */
import { ph } from "document-model";

export const MastheadApiExample = ph.object("MastheadApiExample", {
  fields: {
    driveId: ph.String({ required: true }),
    message: ph.String({ required: true }),
  },
});
