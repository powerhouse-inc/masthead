/** Where members get the images and videos of posts, on the API's own route. */

/** The API's place on a Switchboard, as it makes it from the package's name. */
export const API_PATH = "/api/@froid1911/masthead";

/** The route, after that place. */
export const FILE_ROUTE = "files/:driveId/:postId/:hash";

const REFERENCE = /^attachment:\/\/v\d+:([a-f0-9]{64})$/i;

/** What the reference of a file in a post says of its content. */
export const hashIn = (ref: string): string | undefined =>
  REFERENCE.exec(ref)?.[1].toLowerCase();

/** The address of a post's file on its Switchboard. */
export const pathOfFile = (
  driveId: string,
  postId: string,
  hash: string,
): string =>
  [
    `${API_PATH}/files`,
    ...[driveId, postId, hash].map(encodeURIComponent),
  ].join("/");
