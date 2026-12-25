/** The runs of a channel's workflow, as the engine has written them down. */
import type { Run } from "./results.js";
import { ask, requireJournal, type Host } from "./runtime.js";
import { RUN_LIMIT_SECONDS } from "./workflows.js";

interface RunRecord extends Run {
  id: string;
  startedAt: string;
  triggerPayload: unknown;
}

interface Page {
  runsPage: { items: RunRecord[]; hasNextPage: boolean; cursor: string | null };
}

const PAGE = `query ($workflowId: String!, $cursor: String) {
  workflowRuntime {
    runsPage(workflowId: $workflowId, paging: { limit: 100, cursor: $cursor }) {
      hasNextPage
      cursor
      items {
        id status error errorName startedAt triggerPayload
        steps { status error errorName output }
      }
    }
  }
}`;

/** All runs of a workflow, the newest first. */
async function* runsOf(
  host: Host,
  workflowId: string,
): AsyncGenerator<RunRecord> {
  let cursor: string | null = null;
  do {
    const { runsPage }: Page = await ask<Page>(host, PAGE, {
      workflowId,
      cursor,
    });
    yield* runsPage.items;
    cursor = runsPage.hasNextPage ? runsPage.cursor : null;
  } while (cursor);
}

/**
 * What a run was started for. Of a payload over 256 KB, the journal keeps only
 * the first 32 KB, as text.
 */
function purposeOf({ triggerPayload }: RunRecord): {
  deliveryId?: string;
  isRepeat: boolean;
} {
  const { deliveryId, repeat, prefix } = Object(triggerPayload) as Partial<
    Record<string, unknown>
  >;
  if (typeof deliveryId === "string") {
    return { deliveryId, isRepeat: repeat === true };
  }
  const [, id, isRepeat] =
    /^\{"deliveryId":"([\w.-]+)"(?:,"repeat":(\w+))?[,}]/.exec(
      typeof prefix === "string" ? prefix : "",
    ) ?? [];
  return { deliveryId: id, isRepeat: isRepeat === "true" };
}

/**
 * Ids that the journal keeps letter by letter. In others it could take a part
 * for a secret and mask it, and the run wouldn't be found.
 */
export const isDeliveryId = (id: string): boolean => /^[\w.-]{8,200}$/.test(id);

/** A run that says for longer that it is running is over by now. */
const LONGEST_MS = 2 * RUN_LIMIT_SECONDS * 1000;

/** Whether the run isn't over. One that waits begins by itself. */
const isGoing = ({ status, startedAt }: RunRecord) =>
  status === "PENDING" ||
  (status === "RUNNING" && Date.now() - Date.parse(startedAt) < LONGEST_MS);

export interface Journal {
  /** The runs that were started for the delivery, the newest first. */
  runs: Run[];
  /** Whether anything is still going out on this workflow. */
  isBusy: boolean;
}

/**
 * Looks a delivery up. If the engine can't read its journal it would say that
 * there are no runs, so an answer without any is checked.
 */
export async function lookUp(
  host: Host,
  workflowId: string,
  deliveryId?: string,
): Promise<Journal> {
  const journal: Journal = { runs: [], isBusy: false };
  for await (const run of runsOf(host, workflowId)) {
    const purpose = purposeOf(run);
    if (deliveryId !== undefined && purpose.deliveryId === deliveryId) {
      journal.runs.push({ ...run, isRepeat: purpose.isRepeat });
    }
    if (isGoing(run)) journal.isBusy = true;
  }
  if (journal.runs.length === 0) await requireJournal(host);
  return journal;
}

const A_DAY = 24 * 60 * 60 * 1000;

/**
 * How long the engine keeps the runs that are over. It reads its setting the
 * same way.
 */
export function keepsRunsFor(): number {
  const setting = process.env.PH_WORKFLOWS_RUN_RETENTION_DAYS?.trim() ?? "";
  if (/^(?:0|off|never|false|none)$/i.test(setting)) return Infinity;
  const days = Number(setting);
  return (days > 0 ? days : 30) * A_DAY;
}
