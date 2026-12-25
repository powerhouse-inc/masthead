/**
 * The Publication document model. Each version is a named export, and
 * `Publication` is the latest one.
 */
import { defineDocumentModelFamily, materialize } from "document-model";
import { publicationUpgradeManifest as declaredUpgradeManifest } from "./upgrades/index.js";
import { publicationV1 } from "./v1/index.js";

const family = materialize(
  defineDocumentModelFamily({
    versions: [publicationV1],
    upgradeManifest: declaredUpgradeManifest,
  }),
);

export const PublicationV1 = family.at(1);

export const Publication = PublicationV1;

export const publicationUpgradeManifest = family.upgradeManifest;
