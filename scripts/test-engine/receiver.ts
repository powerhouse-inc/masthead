/** Plays the other side of the webhook channel, and counts what arrives. */
import { createHmac } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";

interface Received {
  deliveryId: string;
  text: string;
  /** Whether it is signed with the channel's secret, over the raw body. */
  isSigned: boolean;
}

export async function startReceiver(port: number, path: string, key: string) {
  const received: Received[] = [];
  /** The addresses of the files that came with each delivery. */
  const files = new Map<string, string[]>();
  const held: ServerResponse[] = [];
  let status = 200;
  let isHolding = false;

  const answer = (response: ServerResponse) => {
    const headers = { "content-type": "application/json", "retry-after": "30" };
    const { length } = received;
    const url = `https://blog.example/posts/${length}`;
    response.writeHead(status, headers).end(JSON.stringify({ url }));
  };

  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks);
      const { event, deliveryId, text, media } = JSON.parse(
        body.toString(),
      ) as {
        event: string;
        deliveryId: string;
        text: string;
        media?: { url: string }[];
      };
      if (request.url !== path || event === "ping") {
        response.writeHead(request.url === path ? 200 : 404).end("{}");
        return;
      }
      const hmac = createHmac("sha256", key).update(body).digest("hex");
      const { "x-masthead-signature": signature } = request.headers;
      const isSigned = signature === `sha256=${hmac}`;
      received.push({ deliveryId, text, isSigned });
      files.set(
        deliveryId,
        (media ?? []).map(({ url }) => url),
      );
      if (isHolding) held.push(response);
      else answer(response);
    });
  });
  await new Promise<void>((go) => server.listen(port, "127.0.0.1", go));

  return {
    address: `http://127.0.0.1:${port}${path}`,
    received,
    files,
    /** How often a delivery arrived. */
    count: (deliveryId: string) =>
      received.filter((one) => one.deliveryId === deliveryId).length,
    /** With what it answers from now on. */
    answerWith(next: number) {
      status = next;
    },
    /** Leaves everything unanswered from now on, or answers it all. */
    hold(on: boolean) {
      isHolding = on;
      if (!on) held.splice(0).forEach(answer);
    },
    stop() {
      server.closeAllConnections();
      return new Promise((go) => server.close(go));
    },
  };
}
