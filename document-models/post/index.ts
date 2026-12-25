/**
 * The Post document model. Each version is a named export, and
 * `Post` is the latest one.
 */
import { defineDocumentModelFamily, materialize } from "document-model";
import { postUpgradeManifest as declaredUpgradeManifest } from "./upgrades/index.js";
import { postV1 } from "./v1/index.js";

const family = materialize(
  defineDocumentModelFamily({
    versions: [postV1],
    upgradeManifest: declaredUpgradeManifest,
  }),
);

export const PostV1 = family.at(1);

export const Post = PostV1;

export const postUpgradeManifest = family.upgradeManifest;
