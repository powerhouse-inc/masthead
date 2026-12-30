/** The server of a Connect that keeps no copies of its drives. */

/** What this reads of Connect's store. */
export interface ConnectView {
  reactorClient?: unknown;
  reactorClientModule?: unknown;
  defaultDrivesUrl?: unknown;
}

/**
 * The address of the one server that Connect works on where it keeps no copies
 * (`reactorClient: "remote"`): that of its first default drive,
 * `<server>/d/<slug>`. Undefined in any other Connect.
 *
 * Connect fills its list of servers from its sync and from the servers its
 * settings name one by one. In this mode there is no sync, so without those
 * settings the list is empty although every drive comes from this server.
 */
export function serverWithoutCopies(
  connect: ConnectView | undefined,
): string | undefined {
  if (!connect?.reactorClient || connect.reactorClientModule) return undefined;
  // Only the client of this mode has it. Another host's own client doesn't.
  const { describeRouting } = connect.reactorClient as {
    describeRouting?: unknown;
  };
  const { defaultDrivesUrl: url } = connect;
  if (typeof describeRouting !== "function" || typeof url !== "string") {
    return undefined;
  }
  if (!URL.canParse(url)) return undefined;
  const { origin, pathname } = new URL(url);
  const prefix = /^(.*)\/d\/[^/]+\/?$/.exec(pathname)?.[1];
  return prefix === undefined ? undefined : `${origin}${prefix}`;
}
