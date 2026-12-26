/** What a preview is made from: only what the module really gets. */
import type {
  IntegrationModule,
  PublishInput,
} from "../../../../../integrations/types.js";
import type { Settings } from "../../../../../lib/sent/article.js";
import type { PostState } from "../../../lib/newsroom.js";
import type { MainLink } from "../link.js";

export type Media = PostState["media"][number];

/** What a platform finds on the main post's page, if it makes a card of it. */
export interface Page {
  title: string;
  excerpt: string;
  media: Media | null;
}

export interface PreviewProps {
  /** What the piece gets, or what a person pastes. */
  input: PublishInput;
  /** The file that goes along, as the app shows it. */
  media: Media | null;
  module: IntegrationModule;
  settings: Settings;
  /** The account there, such as `@putright`, if it is known. */
  account: string | null;
  publication: {
    name: string;
    slug: string | null;
    language: string | null;
    timezone: string | null;
  };
  /** Who wrote it. Only the blog says so: no piece is told. */
  author: string | null;
  /** What `{link}` becomes. */
  link: MainLink | null;
  page: Page;
  /** When it goes there, or null if nobody has chosen yet. */
  at: number | null;
}
