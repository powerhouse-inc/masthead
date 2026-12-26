import { PieceAuth } from "@powerhousedao/pieces-framework";
import { connectionChecks } from "../../shared/connection.js";
import { nameOfHost } from "../../shared/hide.js";
import { checkAnswer, typedAddress } from "../../shared/http.js";
import { deliver, RECEIVER, type WebhookSignIn } from "./deliver.js";

const props = {
  // A secret as well: whoever knows a Zapier or Make address can post to it.
  address: PieceAuth.SecretText({
    displayName: "Address",
    description:
      "It starts with https://. Treat one from Zapier or Make like a password. A path you chose yourself, such as /articles, is no secret; the signing secret is.",
    required: true,
  }),
  secret: PieceAuth.SecretText({
    displayName: "Signing secret",
    description:
      "For whoever builds the other side: the header X-Masthead-Signature is sha256= and then the HMAC of the body with this secret, in hexadecimal.",
    required: true,
  }),
};

export const webhookAuth = PieceAuth.CustomAuth({
  description:
    "Masthead sends each post to an address of yours. With Zapier, Make or n8n, it can go on from there to other services. 1. In Zapier, Make or n8n, make a workflow that starts with a webhook. 2. Copy the webhook's address into this form. 3. Make up a signing secret: any long, random text. If the other side checks signatures, enter the same text there. 4. Let the workflow continue only if event is post.published. When you connect, Masthead sends a test with the event ping, which could start it with an empty post.",
  required: true,
  props,
  ...connectionChecks<WebhookSignIn>({
    props,
    check: async (auth) => {
      const event = { event: "ping" };
      const answer = await deliver(auth, event, { timeoutMs: 20_000 });
      checkAnswer(answer, RECEIVER);
    },
    account: ({ address }) =>
      Promise.resolve(nameOfHost(typedAddress(address))),
  }),
});
