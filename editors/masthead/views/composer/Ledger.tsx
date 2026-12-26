/** Who approved whose words: a line from each writer to whoever said yes. */
import type { PostState } from "../../lib/newsroom.js";
import { capital, joined } from "../../lib/time.js";
import { useRoom } from "../../lib/use-newsroom.js";
import { ledgerOf, type LedgerLine } from "../../lib/waiting.js";
import type { Room } from "../../lib/room.js";
import { Avatar } from "../../ui/index.js";

const OR = new Intl.ListFormat("en-GB", { type: "disjunction" });

function lineSays(
  { writer, approvedBy, missing, canApprove }: LedgerLine,
  room: Room,
): string {
  const { me, shortName } = room;
  const words =
    writer === me.id ? "Your words" : `${capital(shortName(writer))}’s words`;
  const by = joined(approvedBy.map(shortName));
  const who = capital(OR.format(canApprove.map(shortName)));
  const them = missing > 1 ? `, and ${missing} approvals are missing` : "";
  const can =
    canApprove.length > 0
      ? `${who} can approve them${them}.`
      : "Nobody else here may approve them.";
  if (missing === 0)
    return `${words}, approved by ${by || "everybody it takes"}.`;
  return approvedBy.length > 0
    ? `${words}, approved by ${by}. That isn’t enough yet. ${can}`
    : `${words}. ${can}`;
}

export function Ledger({
  state,
  channelId,
  whose,
  onWhose,
}: {
  state: PostState;
  /** Only this place, which was changed on its way. */
  channelId?: string;
  whose: string | null;
  onWhose: (person: string | null) => void;
}) {
  const room = useRoom();
  return (
    <ul className="mh-ledger">
      {ledgerOf(state, room.rules, channelId).map((line) => {
        const { writer, approvedBy, missing } = line;
        const isDone = missing === 0;
        const approver = isDone ? (approvedBy.at(0) ?? null) : null;
        return (
          <li key={writer} data-open={!isDone || undefined}>
            <button
              type="button"
              aria-pressed={whose === writer}
              title="Show these words in the text"
              onClick={() => onWhose(whose === writer ? null : writer)}
            >
              <Avatar name={room.fullName(writer)} />
              <i aria-hidden="true" />
              <Avatar
                name={approver && room.fullName(approver)}
                look={approver ? "solid" : "plain"}
              />
              <span>{lineSays(line, room)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
