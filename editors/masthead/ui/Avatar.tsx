export interface AvatarProps {
  /** Null for a place that nobody has taken yet. */
  name: string | null;
  look?: "plain" | "solid";
}

const LETTERS = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** The first letters of the first and the last name. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/);
  const picked = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return picked
    .map((word) => LETTERS.segment(word).containing(0)?.segment ?? "")
    .join("")
    .toUpperCase();
}

export function Avatar({ name, look = "plain" }: AvatarProps) {
  if (name === null) {
    return <span className="mh-avatar" data-look="nobody" aria-hidden="true" />;
  }
  return (
    <span
      className="mh-avatar"
      data-look={look}
      role="img"
      aria-label={name}
      title={name}
    >
      {initialsOf(name)}
    </span>
  );
}
