import type {
  IProcessorHostModule,
  ProcessorFactoryBuilder,
  ProcessorFilter,
} from "@powerhousedao/reactor-browser";
import type { PHDocumentHeader } from "document-model";
import { introduceFiles } from "../../subgraphs/masthead-api/ai-api/runtime.js";
import { introduce } from "../../subgraphs/masthead-api/permissions/switchboard.js";
import { PostIndex } from "./processor.js";

export const postIndexFactoryBuilder: ProcessorFactoryBuilder = (
  module: IProcessorHostModule,
) => {
  // A subgraph isn't told the Switchboard's key, and has no client of its own
  // outside a request. The API needs both.
  introduce({ host: module.host, client: module.client });
  // For what AI makes: it saves files outside a request, too.
  introduceFiles(module.attachments);

  return async (driveHeader: PHDocumentHeader) => {
    // Create a namespace for the processor and the provided drive id
    const namespace = PostIndex.getNamespace(driveHeader.id);

    // Create a namespaced db for the processor
    const store =
      await module.relationalDb.createNamespace<PostIndex>(namespace);

    // Create a filter for the processor. An omitted field matches every value.
    // Only `documentId` honours "*", so "*" elsewhere would match nothing.
    // Scope "document" carries DELETE_DOCUMENT and PURGE_DOCUMENT.
    const filter: ProcessorFilter = {
      branch: ["main"],
      documentId: ["*"],
      documentType: ["masthead/post", "masthead/publication"],
      scope: ["global", "document"],
    };

    // The drive id lets the processor drop its namespace on the drive's deletion
    const processor = new PostIndex(namespace, filter, store, driveHeader.id);

    // Run the processor's migrations. Nothing in the runtime calls this, so
    // without it the first write hits a database with no tables.
    await processor.initAndUpgrade();

    return [
      {
        processor,
        filter,
      },
    ];
  };
};
