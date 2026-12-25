/**
 * Version 1 of the Post model. To add version 2, copy this
 * directory to `v2`, set `version: 2` in its `definition.ts`, and list the
 * new version in `../index.ts` and in `../upgrades/index.ts`.
 */
import { postModel } from "./definition.js";
import { postContent } from "./modules/content.js";
import { postDestinations } from "./modules/destinations.js";
import { postDiscussion } from "./modules/discussion.js";
import { postPublishing } from "./modules/publishing.js";
import { postReview } from "./modules/review.js";
import { postSchedule } from "./modules/schedule.js";

export const postV1 = postModel.version({
  modules: [
    postContent,
    postDestinations,
    postReview,
    postSchedule,
    postPublishing,
    postDiscussion,
  ],
});
