/**
 * The errors the Publication operations declare. An error's code derives
 * from its name: LastAdmin has the code LAST_ADMIN. Codegen writes this
 * file once and never regenerates it.
 */
import { ph } from "document-model";

export const AlreadySetUp = ph.error("AlreadySetUp", {
  description: "The publication has been set up.",
});

export const NotSetUp = ph.error("NotSetUp", {
  description: "The publication has not been set up.",
});

export const InvalidRules = ph.error("InvalidRules", {
  description: "The required approvals are not a whole number from 1 to 5.",
});

export const BlankName = ph.error("BlankName", {
  description: "A name is blank.",
});

export const InvalidSlug = ph.error("InvalidSlug", {
  description:
    "A slug is not up to 60 lowercase letters and digits, joined by single hyphens.",
});

export const InvalidBudget = ph.error("InvalidBudget", {
  description: "The monthly budget is negative or not a finite number.",
});

export const InvalidDelay = ph.error("InvalidDelay", {
  description: "A delay is not a whole number of minutes from 0 to 10080.",
});

export const DuplicateMember = ph.error("DuplicateMember", {
  description: "A member with the given id already exists.",
});

export const MemberNotFound = ph.error("MemberNotFound", {
  description: "No member has the given id.",
});

export const LastAdmin = ph.error("LastAdmin", {
  description: "The last admin can't be removed or demoted.",
});

export const InvalidTime = ph.error("InvalidTime", {
  description: "The weekday is not 1 to 7, or the time is not HH:MM.",
});

export const SlotNotFound = ph.error("SlotNotFound", {
  description: "No slot has the given id.",
});

export const PresetNotFound = ph.error("PresetNotFound", {
  description: "No preset has the given id.",
});

export const TwoMainPlaces = ph.error("TwoMainPlaces", {
  description: "A preset has more than one main place.",
});

export const DuplicateDestination = ph.error("DuplicateDestination", {
  description: "A preset names a channel twice.",
});

export const ChannelNotFound = ph.error("ChannelNotFound", {
  description: "No channel has the given id.",
});

export const ChannelModuleFixed = ph.error("ChannelModuleFixed", {
  description: "A channel's module can't change.",
});

export const BuiltInChannel = ph.error("BuiltInChannel", {
  description:
    "The Blog channel is built in: there is one, and it can't be removed or disconnected.",
});
