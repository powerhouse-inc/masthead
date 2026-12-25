/** The errors that the publication and the post both declare. */
import { ph } from "document-model";

export const InvalidId = ph.error("InvalidId", {
  description:
    "A person's id isn't in lower case. Two spellings of one address would count as two people.",
});

export const InvalidRules = ph.error("InvalidRules", {
  description: "The required approvals are not a whole number from 1 to 5.",
});

export const InvalidSlug = ph.error("InvalidSlug", {
  description:
    "A slug is too long, or isn't lowercase letters and digits joined by single hyphens.",
});

export const InvalidDelay = ph.error("InvalidDelay", {
  description: "A delay is not a whole number of minutes from 0 to 10080.",
});

export const TwoMainPlaces = ph.error("TwoMainPlaces", {
  description: "There is more than one main place.",
});

export const MainPlaceNeeded = ph.error("MainPlaceNeeded", {
  description: "A teaser or a copy needs a main place to point to.",
});

export const DuplicateDestination = ph.error("DuplicateDestination", {
  description: "A channel is named twice.",
});
