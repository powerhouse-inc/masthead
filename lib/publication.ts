/**
 * What the checks of a post need to know of its publication. The API and the
 * browser app share it, so both judge a post by the same.
 */
import type { GlobalStateOf } from "document-model";
import type { ReviewRules } from "../document-models/post/approval.js";
import type { Publication } from "../document-models/publication/index.js";
import { moduleById } from "../integrations/registry.js";
import type { ChannelOf } from "./compose.js";
import type { ModuleOf } from "./deliveries.js";
import { can } from "./roles.js";

type State = GlobalStateOf<typeof Publication>;

/** Its review rules, with everyone who may review right now. */
export const rulesOf = ({
  requiredApprovals,
  allowSelfApproval,
  members,
}: Pick<
  State,
  "requiredApprovals" | "allowSelfApproval" | "members"
>): ReviewRules => ({
  requiredApprovals,
  allowSelfApproval,
  reviewers: members
    .filter(({ role }) => can(role, "review", false))
    .map(({ id }) => id),
});

type Channels = Pick<State, "channels">;

const channelIn = ({ channels }: Channels, channelId: string) =>
  channels.find(({ id }) => id === channelId);

/** What each of its channels can do. */
export const modulesOf =
  (publication: Channels): ModuleOf =>
  (channelId) => {
    const channel = channelIn(publication, channelId);
    return channel && moduleById(channel.moduleId);
  };

/** Whether each of its channels is on and connected. */
export const channelsOf =
  (publication: Channels): ChannelOf =>
  (channelId) => {
    const channel = channelIn(publication, channelId);
    if (!channel) return undefined;
    const connected = channel.connectionState === "CONNECTED";
    return { enabled: channel.enabled, connected };
  };
