/** The address of a post that is out. Teasers have it in their text. */

/** Longer than that, some places cut it, and it leads nowhere. */
const MOST_CHARACTERS = 2000;

const no = (problem: string) => ({ problem });

/**
 * The address in the one form that everybody reads the same, tracking included,
 * or why it can't stand in a teaser. The reason is for whoever pasted it.
 */
export function postLink(text: string): { url: URL } | { problem: string } {
  const typed = text.trim();
  if (!/^https:/i.test(typed)) {
    return no("The link has to start with https://");
  }
  // `URL` would leave some out and encode others.
  if (/[\s\p{C}]/u.test(typed)) {
    return no("The link has a space or an invisible character. Copy it again.");
  }
  if (/\{link\}|%7Blink%7D/i.test(typed)) {
    return no(
      "This isn't the post's link: it has {link} in it. Copy the address of the post itself.",
    );
  }
  const url = URL.parse(typed);
  if (!url) return no("This isn't a link. Copy the address of the post.");
  if (url.username || url.password) {
    return no("The link contains a user name or password. Take it out.");
  }
  if (url.href.length > MOST_CHARACTERS) {
    return no("The link is longer than 2,000 characters. Copy a shorter one.");
  }
  return { url };
}
