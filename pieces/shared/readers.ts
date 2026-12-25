/**
 * The name of a newsletter's connection, such as `Tide letter · 1,284 readers`.
 * The app shows it before an approval, so people see how many get the email.
 */
export const withReaders = (name: string, count: number | undefined): string =>
  count === undefined
    ? `${name} · number of readers unknown`
    : `${name} · ${count.toLocaleString("en-GB")} ${count === 1 ? "reader" : "readers"}`;

/** In place of that name, so that an old number never stays. */
export const READERS_UNKNOWN = "Number of readers unknown";
