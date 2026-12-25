/** Checks on values that the publication and the post both take. */
import {
  DuplicateDestination,
  InvalidDelay,
  InvalidId,
  InvalidRules,
  InvalidSlug,
  MainPlaceNeeded,
  TwoMainPlaces,
} from "./errors.js";

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** 7 days. */
const MAX_DELAY_MINUTES = 10080;

/** A slug is part of public URLs. */
export function checkedSlug(slug: string, maxLength: number): string {
  if (slug.length > maxLength || !SLUG.test(slug)) {
    throw new InvalidSlug(
      `A slug is up to ${maxLength} lowercase letters and digits, joined by single hyphens.`,
    );
  }
  return slug;
}

/** Two spellings of one address must never count as two people. */
export function assertLowerCase(id: string) {
  if (id !== id.toLowerCase()) {
    throw new InvalidId(`The id ${id} must be in lower case.`);
  }
}

export function assertRequiredApprovals(count: number) {
  if (!Number.isInteger(count) || count < 1 || count > 5) {
    throw new InvalidRules(`Required approvals must be 1 to 5, not ${count}.`);
  }
}

export function assertDelay(minutes: number) {
  if (
    !Number.isInteger(minutes) ||
    minutes < 0 ||
    minutes > MAX_DELAY_MINUTES
  ) {
    throw new InvalidDelay(`A delay can't be ${minutes} minutes.`);
  }
}

/** Whether a destination with this role points to the main place. */
export const pointsToMain = (role: string) =>
  role === "TEASER" || role === "COPY";

/** Whether something points to a main place that isn't there. */
export const lacksMainPlace = (destinations: { role: string }[]) =>
  destinations.some(({ role }) => pointsToMain(role)) &&
  !destinations.some(({ role }) => role === "MAIN");

/**
 * Each channel once, delays within limits, and at most one main place, which
 * teasers and copies need. A `POST` stands on its own.
 */
export function assertDestinations(
  destinations: { channelId: string; role: string; delayMinutes: number }[],
) {
  const seen = new Set<string>();
  for (const { channelId, delayMinutes } of destinations) {
    assertDelay(delayMinutes);
    if (seen.has(channelId)) {
      throw new DuplicateDestination(`Channel ${channelId} is named twice.`);
    }
    seen.add(channelId);
  }
  if (destinations.filter(({ role }) => role === "MAIN").length > 1) {
    throw new TwoMainPlaces("A post has one main place.");
  }
  if (lacksMainPlace(destinations)) {
    throw new MainPlaceNeeded("Teasers and copies need a main place.");
  }
}
