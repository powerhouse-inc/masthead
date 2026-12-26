/** Whether this person may change the settings. Everybody may read them. */
import { can } from "../../../../lib/roles.js";
import { useRoom } from "../../lib/use-newsroom.js";

export const useMayChange = (): boolean =>
  can(useRoom().me.role, "manageSettings", false);
