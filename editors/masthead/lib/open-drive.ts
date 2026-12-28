/** Taking a person to the drive of a publication that was just made. */
import {
  addRemoteDrive,
  getPHStore,
  openTarget,
} from "@powerhousedao/reactor-browser";
import type { NewDrive } from "./newsroom.js";

/** So long, a new drive may need to arrive. */
const PATIENCE = 30_000;
const LOOK_EVERY = 200;

async function isHere(driveId: string): Promise<boolean> {
  const client = getPHStore()?.reactorClient;
  const found = await client?.read
    .find({ ids: [driveId] })
    .catch(() => undefined);
  return found !== undefined && found.results.length > 0;
}

/**
 * Connect's own `awaitInitialSync` waits to hear that the drive was created, and
 * a drive that comes with a policy is only told as changed. So this looks.
 */
async function arrived(driveId: string) {
  const until = performance.now() + PATIENCE;
  for (;;) {
    if (await isHere(driveId)) return;
    if (performance.now() > until) throw new Error("The drive didn't arrive");
    await new Promise((go) => setTimeout(go, LOOK_EVERY));
  }
}

/**
 * Adds the drive to this Connect and opens it. Throws if it doesn't arrive.
 *
 * Connect usually keeps copies of its drives, so it has to be told about a new
 * one. Vetra Studio reads everything from the Switchboard and has it already.
 */
export async function openDrive({ driveId, address }: NewDrive) {
  const keepsCopies =
    getPHStore()?.reactorClientModule?.reactorModule?.syncModule !== undefined;
  if (keepsCopies && !(await isHere(driveId))) {
    await addRemoteDrive(address, driveId);
    await arrived(driveId);
  }
  openTarget({ driveSlug: driveId });
}
