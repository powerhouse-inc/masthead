/** Taking a person to a drive that Masthead has just made for them. */
import {
  addRemoteDrive,
  getPHStore,
  openTarget,
} from "@powerhousedao/reactor-browser";
import type { NewDrive } from "./newsroom.js";

/**
 * Adds the drive to this Connect and opens it. Throws if it doesn't arrive.
 *
 * Connect usually keeps copies of its drives, so it has to be told about a new
 * one. Vetra Studio reads everything from the Switchboard and has it already.
 */
export async function openDrive({ driveId, address }: NewDrive) {
  const keepsCopies =
    getPHStore()?.reactorClientModule?.reactorModule?.syncModule !== undefined;
  if (keepsCopies) {
    await addRemoteDrive(address, driveId, { awaitInitialSync: true });
  }
  openTarget({ driveSlug: driveId });
}
