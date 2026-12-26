import { PieceAuth, Property } from "@powerhousedao/pieces-framework";
import { connectionChecks } from "../../shared/connection.js";
import { PostRefused } from "../../shared/errors.js";
import { ask, chatOf, type TelegramSignIn } from "./api.js";

interface Chat {
  type?: string;
  title?: string;
  username?: string;
  /** What every member of a group may do. */
  permissions?: { can_send_messages?: boolean };
}

interface Member {
  status?: string;
  is_member?: boolean;
  can_post_messages?: boolean;
  can_send_messages?: boolean;
}

const chatInfo = async (auth: TelegramSignIn) =>
  (await ask(auth, "getChat", { chat_id: chatOf(auth.chat) })) as Chat;

/** https://core.telegram.org/bots/api#chatmember */
function mayPost(chat: Chat, member: Member): boolean {
  if (member.status === "creator") return true;
  const isAdmin = member.status === "administrator";
  if (chat.type === "channel") {
    return isAdmin && member.can_post_messages === true;
  }
  if (isAdmin) return true;
  if (member.status === "restricted") {
    return member.is_member === true && member.can_send_messages === true;
  }
  return (
    member.status === "member" && chat.permissions?.can_send_messages !== false
  );
}

async function check(auth: TelegramSignIn) {
  const me = (await ask(auth, "getMe")) as { id?: number };
  const chat = await chatInfo(auth);
  const member = (await ask(auth, "getChatMember", {
    chat_id: chatOf(auth.chat),
    user_id: String(me.id),
  })) as Member;
  if (!mayPost(chat, member)) {
    throw new PostRefused(
      chat.type === "channel"
        ? "The bot may not post to this channel. In the channel's settings, add it as an administrator that may post messages."
        : "The bot may not write in this chat. Add it to the group, and allow it to send messages.",
    );
  }
}

const props = {
  botToken: PieceAuth.SecretText({
    displayName: "Bot token",
    description:
      "From @BotFather, after /newbot. Whoever knows it can post as your bot, so treat it like a password.",
    required: true,
  }),
  chat: Property.ShortText({
    displayName: "Channel or group",
    description:
      "Such as @mychannel. A private one has a number instead: write a new message there, open https://api.telegram.org/bot<your token>/getUpdates in a private window, and look for “chat”, then “id”: -1001234567890.",
    required: true,
  }),
};

export const telegramAuth = PieceAuth.CustomAuth({
  description:
    "Masthead posts through a bot of your own. That is free and takes a few minutes. 1. In Telegram, open a chat with @BotFather, send /newbot and follow the questions. 2. BotFather then gives you a token, such as 123456:ABC-def. Copy it into this form. 3. Open your channel or group in Telegram and add the bot. In a channel, make it an administrator that may post messages and needs no other right. In a group, a member is enough. 4. Enter the name of the channel or group below, such as @mychannel.",
  required: true,
  props,
  ...connectionChecks<TelegramSignIn>({
    props,
    check,
    account: async (auth) => {
      const { username, title } = await chatInfo(auth);
      return username ? `@${username}` : (title ?? "");
    },
  }),
});
