/** What the AI functions get handed in. */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import type { AiDB } from "./tables.js";

/** A publication's AI settings. An empty model means the default. */
export interface AiSettings {
  textModel: string | null;
  imageModel: string | null;
  videoModel: string | null;
  monthlyBudgetUsd: number;
}

export interface AiDeps {
  /** The namespace `masthead_ai`, after `setUpAi`. */
  db: IRelationalDb<AiDB>;
  fetch: typeof fetch;
  now: () => Date;
  /** The OpenRouter key for a publication. `own` if it isn't the server's. */
  key: (publicationId: string) => Promise<{ key: string; own: boolean } | null>;
  settings: (publicationId: string) => Promise<AiSettings>;
  /** For everything on the server's key together, each month. */
  serverBudgetUsd: number;
  saveFile: (bytes: Blob, name: string) => Promise<{ ref: string }>;
  /** Gets ids and numbers only, never a key or a text. */
  log: (line: string) => void;
}

export type Environment = Record<string, string | undefined>;

/** What the model is told about the publication, as instructions. */
export interface AiPublication {
  id: string;
  name: string | null;
  tagline: string | null;
  language: string | null;
  styleGuide: string | null;
}

/** Who asks, and for which publication. */
export interface Asker {
  publication: AiPublication;
  actorId: string;
}

export interface PostText {
  title: string;
  excerpt: string;
  /** Markdown. */
  text: string;
}
