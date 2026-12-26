/**
 * For tests: every platform that a piece of ours posts to, played on this
 * computer, and what the real piece sends it. Never import this from a piece.
 * What the platforms answer is what the tests of each piece have them answer.
 */
import https from "node:https";
import { vi } from "vitest";
import type { PublishInput } from "../../integrations/types.js";
import { renderMarkdown } from "../../lib/markdown.js";
import { blueskyPublishAction } from "../bluesky/lib/actions/publish.js";
import { buttondownPublishAction } from "../buttondown/lib/actions/publish.js";
import { devPublishAction } from "../dev/lib/actions/publish.js";
import { DEV_API } from "../dev/lib/api.js";
import { discordPublishAction } from "../discord/lib/actions/publish.js";
import { ghostPublishAction } from "../ghost/lib/actions/publish.js";
import { hashnodePublishAction } from "../hashnode/lib/actions/publish.js";
import { HASHNODE_API } from "../hashnode/lib/api.js";
import { linkedinPublishAction } from "../linkedin/lib/actions/publish.js";
import { linkedinAuth } from "../linkedin/lib/auth.js";
import { mailchimpPublishAction } from "../mailchimp/lib/actions/publish.js";
import { mastodonPublishAction } from "../mastodon/lib/actions/publish.js";
import { mediumPublishAction } from "../medium/lib/actions/publish.js";
import { MEDIUM_API } from "../medium/lib/api.js";
import { slackPublishAction } from "../slack/lib/actions/publish.js";
import { telegramPublishAction } from "../telegram/lib/actions/publish.js";
import { webhookPublishAction } from "../webhook/lib/actions/publish.js";
import { wordpressPublishAction } from "../wordpress/lib/actions/publish.js";
import { xPublishAction } from "../x/lib/actions/publish.js";
import { xAuth } from "../x/lib/auth.js";
import {
  JPEG,
  MP4,
  oauthSignIn,
  PNG,
  type Received,
  redirectHttps,
  type Reply,
  runPublish,
  startPlatform,
} from "./testing.js";

/** The files that a post for these platforms can have, by their type. */
export const FILES: Record<string, Buffer> = {
  "image/png": PNG,
  "image/jpeg": JPEG,
  "video/mp4": MP4,
};
const FILE = "/masthead/m/";
/** A public address, as the pieces want it that only pass it on. */
const PUBLIC = `https://masthead.example${FILE}`;

interface Platform {
  /** Runs the piece with a connection to this address. */
  run: (address: string, input: PublishInput) => Promise<unknown>;
  reply: (request: Received, input: PublishInput) => Reply;
  /** The request that holds the post. */
  isPost: (request: Received) => boolean;
  /** Its readers load the files from Masthead's public address. */
  isPublic?: true;
}

const json = ({ body }: Received) =>
  JSON.parse(body.toString()) as Record<string, unknown>;
const route = ({ method, path }: Received) => `${method} ${path.split("?")[0]}`;
const ID = "urn:li:share:6844785523593134080";
const DID = "did:plc:anna";
const BLOB = { $type: "blob", ref: { $link: "bafk" }, mimeType: "x", size: 1 };
const HOOK = "/api/webhooks/998877665544/hook-geheim_Xy12345678";

/** Answers by method and path. */
const table =
  (answers: Record<string, Reply | undefined>) =>
  (request: Received): Reply =>
    answers[route(request)] ?? { status: 404 };

export const PLATFORMS: Record<string, Platform> = {
  x: {
    run(address, input) {
      const signIn = oauthSignIn(
        "x-token",
        "tweet.read tweet.write users.read media offline.access",
        xAuth.tokenUrl,
      );
      const props = { longPosts: "yes" };
      return runPublish(xPublishAction, { ...signIn, props }, input);
    },
    reply: table({
      "GET /2/users/me": { json: { data: { id: "7", username: "anna" } } },
      "POST /2/media/upload": { json: { data: { id: "88" } } },
      "POST /2/media/upload/initialize": { json: { data: { id: "99" } } },
      "POST /2/media/upload/99/append": { json: { data: {} } },
      "POST /2/media/upload/99/finalize": { json: { data: { id: "99" } } },
      "POST /2/media/metadata": { json: { data: { id: "88" } } },
      "POST /2/tweets": { status: 201, json: { data: { id: "13468" } } },
    }),
    isPost: (request) => route(request) === "POST /2/tweets",
  },
  mastodon: {
    run: (address, input) =>
      runPublish(
        mastodonPublishAction,
        { address, accessToken: "masto-token" },
        input,
      ),
    reply: table({
      "POST /api/v2/media": { json: { id: "22" } },
      "POST /api/v1/statuses": {
        json: { id: "11", url: "https://social.example/@anna/11" },
      },
    }),
    isPost: (request) => route(request) === "POST /api/v1/statuses",
  },
  bluesky: {
    run: (address, input) =>
      runPublish(
        blueskyPublishAction,
        {
          handle: "anna.example",
          appPassword: "abcd-efgh-ijkl-mnop",
          service: address,
        },
        input,
      ),
    reply: table({
      "GET /xrpc/com.atproto.identity.resolveHandle": { json: { did: DID } },
      "POST /xrpc/com.atproto.server.createSession": {
        json: {
          did: DID,
          handle: "anna.example",
          accessJwt: "j",
          active: true,
        },
      },
      "GET /xrpc/com.atproto.repo.getRecord": {
        status: 400,
        json: { error: "RecordNotFound" },
      },
      "POST /xrpc/com.atproto.repo.uploadBlob": { json: { blob: BLOB } },
      "GET /xrpc/com.atproto.server.getServiceAuth": { json: { token: "t" } },
      "POST /xrpc/app.bsky.video.uploadVideo": { json: { jobId: "job-1" } },
      "GET /xrpc/app.bsky.video.getJobStatus": {
        json: { jobStatus: { state: "JOB_STATE_COMPLETED", blob: BLOB } },
      },
      "POST /xrpc/com.atproto.repo.createRecord": {
        json: { uri: `at://${DID}/app.bsky.feed.post/1` },
      },
    }),
    isPost: (request) =>
      route(request) === "POST /xrpc/com.atproto.repo.createRecord",
  },
  linkedin: {
    run(address, input) {
      const scope = "openid,profile,w_member_social";
      const signIn = oauthSignIn("li-token", scope, linkedinAuth.tokenUrl);
      return runPublish(linkedinPublishAction, signIn, input);
    },
    reply(request): Reply {
      const { method, path } = request;
      const upload = "https://www.linkedin.com/dms-uploads/1";
      const video = "urn:li:video:C5505AQH";
      const uploadInstructions = [
        { uploadUrl: upload, firstByte: 0, lastByte: MP4.length - 1 },
      ];
      switch (`${method} ${path}`) {
        case "GET /v2/userinfo":
          return { json: { sub: "782bbtaQ", name: "Anna" } };
        case "POST /rest/images?action=initializeUpload":
          return {
            json: { value: { uploadUrl: upload, image: "urn:li:image:C4" } },
          };
        case "PUT /dms-uploads/1":
          return { status: 201, headers: { etag: '"a"' } };
        case "POST /rest/videos?action=initializeUpload":
          return {
            json: { value: { video, uploadToken: "u", uploadInstructions } },
          };
        case "POST /rest/videos?action=finalizeUpload":
          return {};
        case `GET /rest/videos/${encodeURIComponent(video)}`:
          return { json: { id: video, status: "AVAILABLE" } };
        case "POST /rest/posts":
          return { status: 201, headers: { "x-restli-id": ID } };
        default:
          return { status: 404 };
      }
    },
    isPost: (request) => route(request) === "POST /rest/posts",
  },
  telegram: {
    run(address, input) {
      const fields = { botToken: "4711:AAH-geheim_token99", chat: "@tide" };
      return runPublish(telegramPublishAction, fields, input);
    },
    reply: () => ({
      json: { ok: true, result: { message_id: 7, chat: { type: "channel" } } },
    }),
    isPost: ({ path }) => /\/send(?:Message|Photo|Video)$/.test(path),
  },
  discord: {
    run: (address, input) =>
      runPublish(
        discordPublishAction,
        { webhookUrl: `${address}${HOOK}` },
        input,
      ),
    reply: ({ method }) => ({
      json:
        method === "GET"
          ? { guild_id: "111", channel_id: "222", name: "Tide" }
          : { id: "333", channel_id: "222" },
    }),
    isPost: ({ method, path }) => method === "POST" && path.startsWith(HOOK),
  },
  slack: {
    run(address, input) {
      const fields = { botToken: "xoxb-4711-geheim", channel: "C0123ABCD" };
      return runPublish(slackPublishAction, fields, input);
    },
    reply: table({
      "GET /api/files.getUploadURLExternal": {
        json: {
          ok: true,
          upload_url: "https://files.slack.com/u",
          file_id: "F",
        },
      },
      "POST /api/files.getUploadURLExternal": {
        json: {
          ok: true,
          upload_url: "https://files.slack.com/u",
          file_id: "F",
        },
      },
      "POST /u": { body: "OK" },
      "POST /api/files.completeUploadExternal": {
        json: { ok: true, files: [{ id: "F" }] },
      },
      "POST /api/chat.postMessage": { json: { ok: true, ts: "1700.1" } },
      "GET /api/chat.getPermalink": {
        json: { ok: true, permalink: "https://crew.slack.com/1" },
      },
    }),
    isPost: (request) =>
      /chat\.postMessage|completeUploadExternal/.test(route(request)),
  },
  webhook: {
    run: (address, input) =>
      runPublish(
        webhookPublishAction,
        { address: `${address}/hook`, secret: "whsec-geheim" },
        input,
      ),
    reply: () => ({ json: { id: 7 } }),
    isPost: () => true,
  },
  ghost: {
    run: (address, input) =>
      runPublish(
        ghostPublishAction,
        { address, adminKey: `6489d3a1c0ffee0001aa11bb:${"9f".repeat(32)}` },
        input,
      ),
    reply(request) {
      if (request.path.includes("/images/upload/")) {
        const url = "https://blog.example.com/image.png";
        return { status: 201, json: { images: [{ url }] } };
      }
      const post = { id: "11", status: "published", visibility: "public" };
      const posts = request.method === "POST" ? [post] : [];
      return { json: { posts } };
    },
    isPost: ({ method, path }) =>
      method === "POST" && path.startsWith("/ghost/api/admin/posts/"),
  },
  hashnode: {
    run(address, input) {
      HASHNODE_API.address = address;
      const signIn = { token: "hn-geheim", blog: "https://anna.hashnode.dev" };
      return runPublish(hashnodePublishAction, signIn, input);
    },
    reply(request) {
      if (request.path === "/storage/1") return { status: 200 };
      const asked = request.body.toString();
      const data = (value: object) => ({ json: { data: value } });
      if (asked.includes("publishPost(")) {
        return data({ publishPost: { post: { id: "11", url: null } } });
      }
      if (asked.includes("createImageUploadURL(")) {
        const url = `http://${request.headers.host}/storage/1`;
        return data({
          createImageUploadURL: { presignedPut: { url, key: "1" } },
        });
      }
      if (asked.includes("confirmImageUpload(")) {
        const cdnUrl = "https://cdn.hashnode.com/1.png";
        return data({ confirmImageUpload: { ok: true, cdnUrl } });
      }
      const members = {
        edges: [{ node: { role: "OWNER", user: { id: "u1" } } }],
      };
      if (asked.includes("publication(")) {
        return data({ publication: { id: "p1", members } });
      }
      const publications = { edges: [{ node: { id: "p1" } }] };
      return data({ me: { id: "u1", username: "anna", publications } });
    },
    isPost: ({ body }) => body.includes("publishPost("),
  },
  medium: {
    run(address, input) {
      MEDIUM_API.address = address;
      return runPublish(mediumPublishAction, { token: "medium-geheim" }, input);
    },
    reply: table({
      "GET /v1/me": { json: { data: { id: "a1", username: "anna" } } },
      "POST /v1/images": {
        status: 201,
        json: { data: { url: "https://cdn-images-1.medium.com/1.png" } },
      },
      "POST /v1/users/a1/posts": {
        status: 201,
        json: { data: { id: "11", publishStatus: "public" } },
      },
    }),
    isPost: (request) => route(request) === "POST /v1/users/a1/posts",
  },
  dev: {
    run(address, input) {
      DEV_API.address = address;
      DEV_API.pauseMs = 0;
      return runPublish(devPublishAction, { apiKey: "dev-geheim" }, input);
    },
    reply(request, { markdown }) {
      if (request.method === "GET") return { json: [] };
      const { title, published } = json(request).article as Record<
        string,
        unknown
      >;
      const url = `https://dev.to/anna/a-title${published ? "" : "-temp-slug-1"}`;
      const at = published ? { published_at: "2026-12-25T12:00:00Z" } : {};
      const body_html = renderMarkdown(markdown).html;
      return { status: 201, json: { id: 11, title, url, body_html, ...at } };
    },
    isPost: (request) =>
      request.method === "PUT" && request.body.includes('"published":true'),
    isPublic: true,
  },
  wordpress: {
    run: (address, input) =>
      runPublish(
        wordpressPublishAction,
        { address, username: "anna", applicationPassword: "abcd efgh" },
        input,
      ),
    reply(request) {
      const { method, path, headers } = request;
      const rest = path.replace(/^\/wp-json|\?.*$/g, "");
      if (method === "HEAD") {
        const link = `<http://${headers.host}/wp-json/>; rel="https://api.w.org/"`;
        return { headers: { link } };
      }
      if (rest === "/wp/v2/posts" && method === "GET") return { json: [] };
      if (rest === "/wp/v2/tags" && method === "GET") return { json: [] };
      if (rest === "/wp/v2/tags") return { status: 201, json: { id: 44 } };
      if (rest === "/wp/v2/media") return { status: 201, json: { id: 22 } };
      if (rest === "/wp/v2/posts") {
        return { status: 201, json: { id: 11, status: "publish" } };
      }
      return { json: {} };
    },
    isPost: ({ method, path }) =>
      method === "POST" && path.includes("/wp/v2/posts"),
  },
  mailchimp: {
    run(address, input) {
      const fields = {
        apiKey: "0123456789abcdef0123456789abcdef-us21",
        audience: "Tide letter",
        fromName: "Anna",
        fromEmail: "anna@example.com",
      };
      return runPublish(mailchimpPublishAction, fields, input);
    },
    reply(request) {
      const lists = [
        { id: "list1", name: "Tide letter", stats: { member_count: 12 } },
      ];
      const fields = new URL(request.path, "http://x").searchParams.get(
        "fields",
      );
      switch (route(request)) {
        case "GET /3.0/lists":
          return { json: { lists } };
        case "GET /3.0/campaigns":
          return { json: { campaigns: [] } };
        case "POST /3.0/campaigns":
          return { json: { id: "c1", ...json(request) } };
        case "GET /3.0/campaigns/c1/send-checklist":
          return { json: { is_ready: true, items: [] } };
        case "GET /3.0/campaigns/c1":
          return fields === "status"
            ? { json: { status: "save" } }
            : { json: { id: "c1", recipients: { list_id: "list1" } } };
        default:
          return { json: {} };
      }
    },
    isPost: (request) =>
      request.method !== "GET" &&
      /\/campaigns(?:\/c1\/content)?$/.test(request.path),
    isPublic: true,
  },
  buttondown: {
    run(address, input) {
      const fields = { apiKey: "b0bb1e55-4711-4a1b-9c1d-geheim000001" };
      return runPublish(buttondownPublishAction, fields, input);
    },
    reply(request) {
      const newsletter = { id: "news_1", username: "tide", test_mode: false };
      const email = {
        id: "em_1",
        filters: { filters: [], groups: [] },
        email_type: "public",
      };
      switch (route(request)) {
        case "GET /v1/newsletters":
          return { json: { results: [newsletter] } };
        case "GET /v1/emails":
          return { json: { results: [] } };
        case "GET /v1/emails/em_1":
          return { json: { ...email, status: "in_flight" } };
        default: {
          const { status = "draft" } = json(request);
          return { status: 201, json: { ...email, status } };
        }
      }
    },
    isPost: (request) => route(request) === "POST /v1/emails",
    isPublic: true,
  },
};

/** Between two questions about a video, some pieces wait a second or two. */
function skipPauses() {
  const { setTimeout: later } = globalThis;
  return vi
    .spyOn(globalThis, "setTimeout")
    .mockImplementation(((run: () => void, ms: number) =>
      later(run, ms <= 2000 ? 0 : ms)) as typeof setTimeout);
}

export interface Given {
  /** The requests that hold the post, in their order. */
  posts: Received[];
  /** All of them, without those for the post's files. */
  requests: Received[];
  /** Why the piece didn't send it. */
  error: Error | null;
}

/**
 * Runs the real piece of this module, and tells what its platform got. No
 * request reaches a real platform: some pieces have fixed addresses.
 */
export async function sendTo(
  moduleId: string,
  given: PublishInput,
): Promise<Given> {
  const { run, reply, isPost, isPublic } = PLATFORMS[moduleId];
  await using server = await startPlatform((request) => {
    const isFile = request.method === "GET" && request.path.startsWith(FILE);
    return isFile
      ? { body: FILES[decodeURIComponent(request.path.slice(FILE.length))] }
      : reply(request, input);
  });
  // Whatever a piece asks over https comes here, so nothing leaves the computer.
  redirectHttps(server.address);
  const pauses = skipPauses();
  const base = isPublic ? PUBLIC : `${server.address}${FILE}`;
  const input = {
    ...given,
    media: given.media.map((item) => ({
      ...item,
      url: `${base}${encodeURIComponent(item.mimeType)}`,
      bytes: FILES[item.mimeType].length,
    })),
  };
  const [result] = await Promise.allSettled([run(server.address, input)]);
  // Only these two, as a test may have others.
  pauses.mockRestore();
  vi.mocked(https.request).mockRestore();
  const requests = server.requests.filter(({ path }) => !path.startsWith(FILE));
  return {
    posts: requests.filter(isPost),
    requests,
    error: result.status === "rejected" ? (result.reason as Error) : null,
  };
}
