import { PieceAuth } from "@powerhousedao/pieces-framework";
import { connectionChecks } from "../../shared/connection.js";
import { checkAnswer, typedAddress } from "../../shared/http.js";
import { deliver, RECEIVER, type WebhookSignIn } from "./deliver.js";

export const webhookAuth = PieceAuth.CustomAuth({
  description:
    'Masthead sends each post to this address. When you connect, it sends a test with the event "ping".',
  required: true,
  props: {
    // A secret as well: whoever knows a Zapier or Make address can post to it.
    address: PieceAuth.SecretText({
      displayName: "Address",
      description:
        "Where posts go. It starts with https://. In Zapier, Make or n8n, copy the address of the webhook that starts your workflow.",
      required: true,
    }),
    secret: PieceAuth.SecretText({
      displayName: "Signing secret",
      description:
        "Any long, random text. If the other side checks signatures, enter the same text there: the header X-Masthead-Signature is sha256= and the HMAC of the body with this secret.",
      required: true,
    }),
  },
  ...connectionChecks<WebhookSignIn>({
    secrets: ({ address, secret }) => [address, secret],
    check: async (auth) => {
      const answer = await deliver(
        auth,
        { event: "ping" },
        { timeoutMs: 20_000 },
      );
      checkAnswer(answer, RECEIVER);
    },
    account: ({ address }) => Promise.resolve(typedAddress(address).host),
  }),
});
