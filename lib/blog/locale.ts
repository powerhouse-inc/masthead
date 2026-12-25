/** The language and time zone of a publication, and the words of the pages. */
import type { Blog } from "./types.js";

const ENGLISH = {
  skip: "Skip to the text",
  allArticles: "All articles",
  older: "Older articles",
  newest: "Newest articles",
  by: "By",
  updated: "Updated",
  tagged: "Articles tagged",
  topics: "Topics",
  nothing: "Nothing published yet. New articles appear here.",
  noneTagged: "No articles with this tag.",
  notFound: "Page not found",
  notFoundText:
    "There is nothing at this address. The article may have been taken down.",
  untitled: "Untitled",
  table: "Table",
  rss: "RSS feed",
  jsonFeed: "JSON feed",
};

const GERMAN: typeof ENGLISH = {
  skip: "Zum Text springen",
  allArticles: "Alle Artikel",
  older: "Ältere Artikel",
  newest: "Neueste Artikel",
  by: "Von",
  updated: "Aktualisiert am",
  tagged: "Artikel zum Thema",
  topics: "Themen",
  nothing: "Noch nichts veröffentlicht. Neue Artikel erscheinen hier.",
  noneTagged: "Keine Artikel zu diesem Thema.",
  notFound: "Seite nicht gefunden",
  notFoundText:
    "Unter dieser Adresse gibt es nichts. Vielleicht wurde der Artikel entfernt.",
  untitled: "Ohne Titel",
  table: "Tabelle",
  rss: "RSS-Feed",
  jsonFeed: "JSON-Feed",
};

/** Languages and scripts written from the right. */
const FROM_RIGHT = /^(ar|arc|ckb|dv|fa|he|ks|ps|sd|ug|ur|yi)$/;

/** The publication's language, if it is written as one, else English. */
function languageOf(tag: string): string {
  try {
    return Intl.getCanonicalLocales(tag)[0] ?? "en";
  } catch {
    return "en";
  }
}

function zoneOf(timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en", { timeZone }).resolvedOptions()
      .timeZone;
  } catch {
    return "UTC";
  }
}

export function localeOf(blog: Blog | null) {
  const language = languageOf(blog?.language ?? "en");
  const primary = language.split("-")[0];
  // The runtime would fill in a language of its own for one it doesn't know.
  const dateLanguage =
    Intl.DateTimeFormat.supportedLocalesOf([language])[0] ?? "en";
  const format = new Intl.DateTimeFormat(dateLanguage, {
    dateStyle: "long",
    timeZone: zoneOf(blog?.timezone ?? "UTC"),
  });
  return {
    language,
    dateLanguage,
    direction: FROM_RIGHT.test(primary) ? "rtl" : "ltr",
    words: primary === "de" ? GERMAN : ENGLISH,
    /** Whether the words are in the publication's language. */
    ownWords: primary === "de" || primary === "en",
    day: (date: Date) => format.format(date),
  };
}
