/**
 * Version 1 of the Publication model. To add version 2, copy this
 * directory to `v2`, set `version: 2` in its `definition.ts`, and list the
 * new version in `../index.ts` and in `../upgrades/index.ts`.
 */
import { publicationModel } from "./definition.js";
import { publicationChannels } from "./modules/channels.js";
import { publicationMembers } from "./modules/members.js";
import { publicationPresets } from "./modules/presets.js";
import { publicationSettings } from "./modules/settings.js";
import { publicationSlots } from "./modules/slots.js";

export const publicationV1 = publicationModel.version({
  modules: [
    publicationSettings,
    publicationMembers,
    publicationSlots,
    publicationPresets,
    publicationChannels,
  ],
});
