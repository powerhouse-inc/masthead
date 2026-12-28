export interface AgainTable {
  id: string;
}

export interface MissingTable {
  id: string;
  /** Null if the index never knew it. */
  publication_id: string | null;
  since: string;
}

export interface NotesTable {
  name: string;
  value: string;
}

export interface PostsTable {
  author_id: string | null;
  content_revision: number;
  drive_id: string;
  has_open_deliveries: boolean;
  id: string;
  next_look_at: string | null;
  publication_id: string;
  schedule_at: string | null;
  slot_id: string | null;
  slug: string | null;
  status: string;
  title: string;
  updated_at: string;
}

export interface PublicationsTable {
  drive_id: string;
  id: string;
  name: string | null;
  slug: string | null;
  updated_at: string;
}

export interface UnplacedTable {
  id: string;
}

export interface DB {
  again: AgainTable;
  missing: MissingTable;
  notes: NotesTable;
  posts: PostsTable;
  publications: PublicationsTable;
  unplaced: UnplacedTable;
}
