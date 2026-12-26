/** What a preview is made from: only what the module really gets. */
import type { Composed } from "../../../../../lib/compose.js";
import type { IntegrationModule } from "../../../../../integrations/types.js";
import type { Destination, PostState } from "../../../lib/newsroom.js";
import type { MainLink } from "../link.js";

export interface PreviewProps {
  composed: Composed;
  /** The post as it is on the screen. */
  state: PostState;
  place: Destination;
  module: IntegrationModule;
  /** The account there, such as `@putright`, if it is known. */
  account: string | null;
  publication: {
    name: string;
    slug: string | null;
    language: string | null;
    timezone: string | null;
  };
  author: string | null;
  /** What `{link}` becomes. */
  link: MainLink | null;
  /** What goes out with the main place, for the card below a link. */
  main: Composed | null;
  /** When it goes there, or null if nobody has chosen yet. */
  at: number | null;
}
