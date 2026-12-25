/**
 * For platforms whose tags take no signs: C#, F# and C++ would all lose what
 * sets them apart.
 */
export const spellSigns = (tag: string) =>
  tag.replace(/(?<![\p{L}\p{N}])([cf])#/giu, "$1sharp").replaceAll("++", "pp");
