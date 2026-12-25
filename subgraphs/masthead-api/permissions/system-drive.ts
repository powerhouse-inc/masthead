/** The API's own drive, for what belongs to no publication. */
import { driveDocumentType } from "@powerhousedao/shared/document-drive";
import { withLock } from "../locks.js";
import { closeBeforehand, isMarked, mark } from "./create.js";
import { findAll } from "./find.js";
import { switchboard } from "./switchboard.js";

const NAME = "masthead-system";

/**
 * The id of the API's drive, which is created the first time. It is closed
 * before it exists, and nobody ever gets access to it.
 */
export const systemDrive = (): Promise<string> =>
  withLock(NAME, async () => {
    for (const { header } of await findAll({ type: driveDocumentType })) {
      // Anybody can give their drive this name.
      if (header.name === NAME && (await isMarked(header.id))) return header.id;
    }
    const { read, write } = switchboard().client;
    const drive = await read.newDocument(driveDocumentType, { name: NAME });
    await closeBeforehand(drive.header.id);
    await (
      await write.create(drive)
    ).readable;
    await mark(drive.header.id);
    return drive.header.id;
  });
