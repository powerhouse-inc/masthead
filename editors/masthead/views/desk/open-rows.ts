/** Rows of the Desk that somebody is in the middle of. */
import { createContext, useContext } from "react";

export interface OpenRow {
  /**
   * Somebody else has dealt with it while it was open here. It stays until its
   * reader is done, so that nothing they have written is lost.
   */
  isGone: boolean;
  /** Keeps the row, or lets it go again. */
  hold: (isOpen: boolean) => void;
}

export const OpenRowContext = createContext<OpenRow>({
  isGone: false,
  hold: () => undefined,
});
export const useOpenRow = () => useContext(OpenRowContext);

export interface Reading {
  /** The post that should be opened for reading where it stands in the list. */
  wanted: string | null;
  want: (postId: string | null) => void;
}

/** The band's "Read and approve" leads to the post's row. */
export const ReadingContext = createContext<Reading>({
  wanted: null,
  want: () => undefined,
});
export const useReading = () => useContext(ReadingContext);
