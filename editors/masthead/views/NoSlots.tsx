/** For a publication without slots: what they are, and who sets them. */
import { can } from "../../../lib/roles.js";
import { hrefOf } from "../lib/place.js";
import { useRoom } from "../lib/use-newsroom.js";
import { EmptyState, LinkButton } from "../ui/index.js";

export function NoSlots() {
  const { me } = useRoom();
  const maySet = can(me.role, "manageSlots", false);
  return (
    <div className="mt-3">
      <EmptyState
        action={
          maySet && (
            <LinkButton look="solid" href={hrefOf("settings", "slots")}>
              Set the first slot
            </LinkButton>
          )
        }
      >
        A slot is a time that comes back every week, such as Tuesday at 10:00,
        and that a post can take. With slots you see here where the plan has
        gaps.{!maySet && " An admin of the publication sets them."}
      </EmptyState>
    </div>
  );
}
