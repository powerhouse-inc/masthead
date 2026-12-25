/**
 * The text as Slack's `text` field needs it, where `<…>` would be a mention or a
 * link of its own. It is also the longer of the two forms a message has, so it
 * is the one that counts against the limit.
 * https://docs.slack.dev/messaging/formatting-message-text#escaping
 */
export const escaped = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
