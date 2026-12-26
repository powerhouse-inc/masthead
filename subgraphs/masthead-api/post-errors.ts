/** The errors that posts declare, for people. */
import type * as postErrors from "../../document-models/post/v1/errors.js";
import type { Words } from "./errors.js";

const GONE = "Reload the page.";

export const POST_WORDS: Words & Record<keyof typeof postErrors, string> = {
  AlreadyPublishing: `This post is going out already. ${GONE}`,
  AlreadySetUp: `This post exists already. ${GONE}`,
  ApprovedTooLate:
    "The post was approved after its time. Choose a new time for it.",
  CommentNotFound: `This comment is gone already. ${GONE}`,
  CommentRequired: "The comment is missing. Write one and try again.",
  DeliveriesMismatch: "Where the post goes has changed. Try again.",
  DeliveryFinal: `This is settled already and can't be changed any more. ${GONE}`,
  DeliveryNotApproved:
    "The changed text isn't approved. Ask somebody for a review first.",
  DeliveryNotFound: `The post doesn't go there. ${GONE}`,
  DestinationNeeded: "The post goes nowhere yet. Choose where it goes first.",
  DestinationNotFound: `The post doesn't go there any more. ${GONE}`,
  DuplicateComment: `This comment is there already. ${GONE}`,
  DuplicateDestination:
    "Each channel can be chosen once. Remove the extra one.",
  DuplicateMedia: `This file is in the post already. ${GONE}`,
  DuplicateReview: `Your answer has arrived already. ${GONE}`,
  Frozen: `The post is out, on its way or in the archive, so this can't change any more. ${GONE}`,
  InvalidDelay: "Enter a delay of 0 minutes up to 7 days.",
  InvalidDelivery: `That isn't possible for this place. ${GONE}`,
  InvalidId: `The app didn't write your address in lower case. ${GONE}`,
  InvalidMedia:
    "This file is neither an image nor a video, or it is empty. Choose another one.",
  InvalidRules: `The publication's rules have changed. ${GONE}`,
  InvalidSlug:
    "An address has up to 80 lowercase letters and digits, joined by single hyphens, such as our-first-day. Change it and try again.",
  LinkNotFilled:
    "There is no link to put in place of {link}. Take {link} out of the text.",
  MainPlaceNeeded:
    "Teasers and copies point to a main place. Choose a main place, too.",
  MediaNotWanted:
    "A place either goes without an image or video, or has one of its own. Choose one of the two.",
  MediaIdUsed: "This file was removed before. Upload it again.",
  MediaNotFound: `This file isn't in the post any more. ${GONE}`,
  NotApproved:
    "The post isn't approved as it is now. Ask somebody for a review first.",
  NotAReviewer:
    "You may not review here. Ask an admin of the publication to change your role.",
  NotDue: "The post's time hasn't come yet. Wait for it, or publish it now.",
  NotFailed: `This place hasn't refused its text, so it can't change now. ${GONE}`,
  NothingToReview: `Somebody else has answered this already. ${GONE}`,
  NotOnBlog: `The post isn't on the blog. ${GONE}`,
  NotScheduled: `The post has no time any more. ${GONE}`,
  NotSetUp: `This post isn't ready yet. ${GONE}`,
  NotYourComment:
    "Somebody else wrote this comment. Ask an editor to remove it.",
  OtherText: "The text has changed since you read it. Read it again.",
  OwnWords:
    "Somebody else has to approve your own words. Ask another editor for it.",
  TextNeeded: "The post has no text yet. Write one first.",
  TitleNeeded: "A post with a main place needs a title. Add one.",
  TwoMainPlaces: "There can be one main place only. Choose which one it is.",
  WrongStatus: `Somebody was faster, and the post is past this step. ${GONE}`,
};
