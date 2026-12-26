/**
 * Buttondown fills in what stands in such brackets:
 * https://docs.buttondown.com/templating
 */
export const PLACEHOLDER = /\{[{%#]/g;

/** The starts of a placeholder in a title, each once. */
export const placeholdersIn = (title: string): string[] => [
  ...new Set(title.match(PLACEHOLDER) ?? []),
];
