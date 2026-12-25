import { createHmac } from "node:crypto";
import {
  type Answer,
  type PlatformAnswers,
  request,
  typedAddress,
} from "../../shared/http.js";

export interface WebhookSignIn {
  address: string;
  secret: string;
}

export const RECEIVER: PlatformAnswers = {
  name: "The receiver",
  reason: ({ json }) => {
    const said = json as { error?: unknown; message?: unknown } | undefined;
    return typeof said?.message === "string" ? said.message : said?.error;
  },
};

/** Sends one signed event. The signature is over the body, byte for byte. */
export function deliver(
  { address, secret }: WebhookSignIn,
  event: Record<string, unknown> & { event: string },
  options: { headers?: Record<string, string>; timeoutMs: number },
): Promise<Answer> {
  const body = JSON.stringify(event);
  const signature = createHmac("sha256", secret).update(body).digest("hex");
  return request({
    method: "POST",
    url: typedAddress(address),
    headers: {
      "Content-Type": "application/json",
      "X-Masthead-Signature": `sha256=${signature}`,
      ...options.headers,
    },
    body,
    timeoutMs: options.timeoutMs,
  });
}
