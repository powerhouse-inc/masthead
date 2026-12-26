/**
 * How far somebody's copy goes. It holds nothing secret, and whoever makes one
 * up only gets less or more of what they may see anyway.
 */
export interface Mark {
  /** Of the room's copy. Another one has begun from the start. */
  epoch: string;
  version: number;
  /** What rests since before may be missing. 0 if nothing is. */
  from: number;
  /** Of what surrounds the publication, as it was sent last. */
  around: string;
}

export const writeMark = ({ epoch, version, from, around }: Mark): string =>
  [epoch, version, from, around].join(".");

const MARK = /^([0-9a-f]{8})\.(\d{1,15})\.(\d{1,15})\.([0-9a-f]{12})$/;

export function readMark(typed: string): Mark | undefined {
  const found = MARK.exec(typed);
  if (!found) return undefined;
  const [, epoch, version, from, around] = found;
  return { epoch, version: Number(version), from: Number(from), around };
}
