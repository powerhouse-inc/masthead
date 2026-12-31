/**
 * Why something wasn't done, in words for people. The documents and the API
 * answer with names and codes; every newsroom turns them into sentences here,
 * so that the same refusal reads the same everywhere.
 */
import type * as postErrors from "../../../document-models/post/v1/errors.js";
import type * as publicationErrors from "../../../document-models/publication/v1/errors.js";
import { API_CODES } from "./api-codes.js";
import type { RefusalCode } from "./newsroom.js";

type Declared = keyof typeof postErrors | keyof typeof publicationErrors;

const GONE = "Reload the page.";

/** By the name of the error that the document declares. */
const BY_NAME: Record<Declared, string> = {
  AlreadyPublishing: "This post is already going out.",
  AlreadySetUp: `This exists already. ${GONE}`,
  ApprovedTooLate:
    "It was approved after its slot, so it needs a new slot to go out.",
  BlankName: "The name is missing. Enter one and try again.",
  BuiltInChannel:
    "The blog is built in: there is one, and it can’t be removed. You can switch it off.",
  ChannelModuleFixed:
    "A channel can’t move to another service. Add a new channel instead.",
  ChannelNotFound: `This channel doesn’t exist any more. ${GONE}`,
  CommentNotFound: `This comment is gone already. ${GONE}`,
  CommentRequired: "Say what should change.",
  DeliveriesMismatch: "Where the post goes has changed. Try again.",
  DeliveryFinal: "This is settled already and can’t be changed any more.",
  DeliveryNotApproved: "The changed text has to be approved first.",
  DeliveryNotFound: `The post doesn’t go there. ${GONE}`,
  DestinationNeeded: "Choose where the post goes first.",
  DestinationNotFound: `The post doesn’t go there any more. ${GONE}`,
  DuplicateComment: "This comment is there already.",
  DuplicateDestination:
    "Each channel can be chosen once. Remove the extra one.",
  DuplicateMedia: "This file is in the post already.",
  DuplicateMember:
    "This person is already a member. Change their role in the list of members.",
  DuplicateReview: "Your answer has arrived already.",
  Frozen: "The post is out or on its way, so its text can’t change any more.",
  InvalidBudget: "Enter a monthly budget of 0 or more.",
  InvalidDelay: "Enter a delay of 0 minutes up to 7 days.",
  InvalidDelivery: "That isn’t possible for this place. Try another way.",
  InvalidId: "This isn’t a wallet address in lower case. Enter it again.",
  InvalidMedia:
    "This file is neither an image nor a video. Choose another one.",
  InvalidRules: "Choose 1 to 5 approvals.",
  InvalidSlug:
    "An address has lowercase letters and digits, joined by single hyphens, such as the-daily. Change it and try again.",
  InvalidTime: "Choose a weekday, and a time from 00:00 to 23:59.",
  LastAdmin: "A publication needs an admin. Make someone else an admin first.",
  LinkNotFilled:
    "There is no link to put in place of {link}. Take {link} out of the text.",
  MainPlaceNeeded:
    "Teasers and copies point to a main place. Choose a main place, too.",
  MediaIdUsed: "This file was removed before. Upload it again.",
  MediaNotWanted:
    "This place goes without an image. Choose one for it, or leave it like that.",
  MediaNotFound: `This file isn’t in the post any more. ${GONE}`,
  MemberNotFound: `This person isn’t a member any more. ${GONE}`,
  NotApproved: "The post isn’t approved as it is now.",
  NotAReviewer: "You may not review here any more. Ask an admin.",
  NotDue: "The post’s time hasn’t come yet.",
  NotFailed: "This place hasn’t refused its text, so it can’t change now.",
  NothingToReview: "Somebody else has answered this already.",
  NotOnBlog: "The post isn’t on the blog.",
  NotScheduled: "The post has no slot any more.",
  NotSetUp: `This isn’t ready yet. ${GONE}`,
  NotYourComment: "Somebody else wrote this comment.",
  OtherText: "The text has changed since you read it. Read it again.",
  OwnWords: "Somebody else has to approve your own words.",
  PresetNotFound: `This preset doesn’t exist any more. ${GONE}`,
  SlotNotFound: `This slot doesn’t exist any more. ${GONE}`,
  TextNeeded: "The post has no text yet.",
  TitleNeeded: "A post with a main place needs a title.",
  TwoMainPlaces: "There can be one main place only. Choose which one it is.",
  WrongStatus: "Somebody was faster, and the post is past this step.",
};

const BY_CODE: Record<RefusalCode, string> = {
  FORBIDDEN: "You may not do that here. Ask an admin of the publication.",
  REFUSED: "The publication’s rules don’t allow that now. Reload the page.",
  SLOT_TAKEN: "Another post has this slot now. Choose another one.",
  INVALID: "That can’t be right. Check it and try again.",
  USED_BEFORE:
    "Another publication had this address before, so old links to it would lead here. Choose another one, or say that you want it all the same.",
  SITE_ADDRESS: "The website’s address can’t be right. Check it.",
  REFRESH_URL: "The address to call can’t be right. Check it.",
  CANCELLED: "It was cancelled, and nothing was changed.",
  LINK: "This can’t be the link of the post. Copy it from the published post.",
  LINK_UNSURE:
    "Masthead can’t open this link. Open it in a private window: if everybody can see the post there, say so.",
  LINK_NEEDED: "Other places wait for the link of this one, so paste it here.",
  ONLY_SKIP:
    "What it points to was taken down, so it can’t go out any more. Leave it out.",
  PUBLISHING_OFF:
    "Whoever runs your workspace has stopped publishing for now, so nothing is sent. Ask an admin.",
  SIGNED_OUT: "You are signed out. Sign in and try again.",
  OFFLINE: "You are offline, so nothing was changed.",
  BUSY: "Too much is going on right now, so nothing was changed. Try again in a moment.",
  FAILED: "Something went wrong, and nothing was changed. Try again.",
  UNHEARD:
    "No answer has come yet. Ask for it again: it is the same question, so it costs nothing more.",
};

const isCode = (code: string): code is RefusalCode => code in BY_CODE;
const isDeclared = (name: string): name is Declared => name in BY_NAME;

export interface Refused {
  /** The name of a declared error, such as `OwnWords`. */
  name?: string;
  code?: string;
  /** Only shown for a code of the API's own, which writes for people. */
  message?: string;
}

export function refusalOf({ name, code = "", message }: Refused): {
  code: RefusalCode;
  message: string;
} {
  if (name !== undefined) {
    const sentence = isDeclared(name) ? BY_NAME[name] : BY_CODE.REFUSED;
    return { code: "REFUSED", message: sentence };
  }
  if (isCode(code)) return { code, message: message ?? BY_CODE[code] };
  const [known, says] = API_CODES[code] ?? [];
  // Whoever sent a code that nobody knows didn't write its words for people.
  if (!known) return { code: "FAILED", message: BY_CODE.FAILED };
  return { code: known, message: message ?? says ?? BY_CODE[known] };
}
