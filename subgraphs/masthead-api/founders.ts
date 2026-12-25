/**
 * Who may create a publication. It spends the AI budget of the Switchboard's
 * key, so that is for whoever runs the Switchboard to say.
 */
import { asAddress } from "./access.js";
import { switchboard } from "./permissions/switchboard.js";

export const FOUNDERS = "MASTHEAD_FOUNDERS";
const EVERYONE = "*";

const entries = () =>
  (process.env[FOUNDERS] ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);

export function mayFound(person: string): boolean {
  if (switchboard().authorization.isSupremeAdmin(person)) return true;
  return entries().some(
    (entry) => entry === EVERYONE || asAddress(entry) === person,
  );
}

/** What somebody can do who may not. */
export const askToFound = (person: string) =>
  `Only people chosen by whoever runs this Switchboard can create a publication. Ask them to add your address to ${FOUNDERS}: ${person}.`;

/** How many entries are neither an address nor everyone, and do nothing. */
export const uselessFounders = (): number =>
  entries().filter((entry) => entry !== EVERYONE && !asAddress(entry)).length;
