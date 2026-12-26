/**
 * The errors the Post operations declare. An error's code derives
 * from its name: OwnWords has the code OWN_WORDS. Codegen writes this
 * file once and never regenerates it.
 */
import { ph } from "document-model";

export {
  DuplicateDestination,
  InvalidDelay,
  InvalidId,
  InvalidRules,
  InvalidSlug,
  MainPlaceNeeded,
  TwoMainPlaces,
} from "../../shared/errors.js";

export const AlreadySetUp = ph.error("AlreadySetUp", {
  description: "The post has been set up.",
});

export const NotSetUp = ph.error("NotSetUp", {
  description: "The post has not been set up.",
});

export const WrongStatus = ph.error("WrongStatus", {
  description: "The post's status doesn't allow this step.",
});

export const Frozen = ph.error("Frozen", {
  description:
    "The post is publishing, published or archived, so its content, destinations, media and schedule can't change.",
});

export const DuplicateMedia = ph.error("DuplicateMedia", {
  description: "Media with the given id already exists.",
});

export const MediaIdUsed = ph.error("MediaIdUsed", {
  description:
    "Media with the given id was removed. Signed actions may still name it, so the id can't stand for something else.",
});

export const InvalidMedia = ph.error("InvalidMedia", {
  description:
    "The media's type isn't an image or video type that fits its kind, or its size isn't a whole number of bytes above 0.",
});

export const MediaNotFound = ph.error("MediaNotFound", {
  description: "The post has no media with the given id.",
});

export const MediaNotWanted = ph.error("MediaNotWanted", {
  description:
    "The destination is to go without media and would have media of its own.",
});

export const DestinationNotFound = ph.error("DestinationNotFound", {
  description: "The post doesn't go to the given channel.",
});

export const DestinationNeeded = ph.error("DestinationNeeded", {
  description: "The post has no destination.",
});

export const TextNeeded = ph.error("TextNeeded", {
  description: "Neither the body nor any destination has text.",
});

export const TitleNeeded = ph.error("TitleNeeded", {
  description: "A post with a main place or a copy needs a title.",
});

export const LinkNotFilled = ph.error("LinkNotFilled", {
  description:
    "The text of a main place or of a post on its own contains {link}, and nothing fills it.",
});

export const NotAReviewer = ph.error("NotAReviewer", {
  description: "The person may not review.",
});

export const OtherText = ph.error("OtherText", {
  description:
    "The given hash is of another text than the current one, which was changed since.",
});

export const OwnWords = ph.error("OwnWords", {
  description:
    "The approval would count only for the reviewer's own words. Somebody else has to approve those.",
});

export const CommentRequired = ph.error("CommentRequired", {
  description: "A comment is missing or blank.",
});

export const DuplicateReview = ph.error("DuplicateReview", {
  description: "A review with the given id already exists.",
});

export const NotScheduled = ph.error("NotScheduled", {
  description: "The post has no schedule.",
});

export const AlreadyPublishing = ph.error("AlreadyPublishing", {
  description: "Publishing has already started, or is done.",
});

export const NotApproved = ph.error("NotApproved", {
  description: "The post isn't approved as it is now under the given rules.",
});

export const NotDue = ph.error("NotDue", {
  description: "The post's slot hasn't come yet.",
});

export const ApprovedTooLate = ph.error("ApprovedTooLate", {
  description: "The post was approved after its slot.",
});

export const DeliveriesMismatch = ph.error("DeliveriesMismatch", {
  description: "There isn't exactly one delivery for each destination.",
});

export const InvalidDelivery = ph.error("InvalidDelivery", {
  description:
    "A delivery can't get this status here, or starts as failed without an error.",
});

export const DeliveryNotFound = ph.error("DeliveryNotFound", {
  description: "The post has no delivery for the given channel.",
});

export const DeliveryFinal = ph.error("DeliveryFinal", {
  description: "The delivery was sent or skipped, which is final.",
});

export const DeliveryNotApproved = ph.error("DeliveryNotApproved", {
  description:
    "The destination's changed text or media isn't approved, so the delivery can only be skipped.",
});

export const NotFailed = ph.error("NotFailed", {
  description: "Only a failed delivery can be reopened.",
});

export const NothingToReview = ph.error("NothingToReview", {
  description: "The destination has no change that waits for approval.",
});

export const NotOnBlog = ph.error("NotOnBlog", {
  description: "The post isn't on the blog.",
});

export const DuplicateComment = ph.error("DuplicateComment", {
  description: "A comment with the given id already exists.",
});

export const NotYourComment = ph.error("NotYourComment", {
  description:
    "Somebody else wrote the comment, so only an editor may remove it.",
});

export const CommentNotFound = ph.error("CommentNotFound", {
  description: "No comment has the given id.",
});
