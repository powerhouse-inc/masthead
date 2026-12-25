/**
 * One request to the AI service, and what its answer means: what it cost, and
 * what to tell people if it failed. No request is ever sent twice here, and
 * nothing that the service says gets into an error or a log line.
 */
import type { GraphQLError } from "graphql";
import { z } from "zod";
import { isAmount } from "./money.js";
import {
  keyRefused,
  modelGone,
  noCredit,
  notTaken,
  refused,
  tooBusy,
  tooLong,
  unclear,
  unreachable,
} from "./problems.js";

/** What came of a paid call. */
export type Outcome<T> = {
  /** Null if it isn't known. Then it has to count at its maximum. */
  costUsd: number | null;
  /** Whether a web search ran, though none was asked for, and is paid for. */
  searched?: boolean;
} & ({ ok: true; value: T } | { ok: false; error: GraphQLError });

export interface Answer {
  status: number;
  /** Undefined if it isn't JSON. */
  body: unknown;
}

/** Why there is no answer. After "lost", nobody knows what the service did. */
export type NoAnswer = "never-sent" | "lost";

/** Errors that come before anything is sent. */
const NEVER_SENT = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);

export function whyNoAnswer(error: unknown): NoAnswer {
  const cause = (error as { cause?: { code?: unknown } } | null)?.cause;
  const code = cause?.code;
  return typeof code === "string" && NEVER_SENT.has(code)
    ? "never-sent"
    : "lost";
}

export class TooLarge extends Error {}

/** The whole body, unless it is longer than `max` bytes. */
export async function readUpTo(
  response: Response,
  max: number,
): Promise<Uint8Array<ArrayBuffer>> {
  if (Number(response.headers.get("content-length") ?? 0) > max) {
    await response.body?.cancel();
    throw new TooLarge();
  }
  const chunks: Uint8Array[] = [];
  let length = 0;
  const reader = response.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > max) {
      await reader.cancel();
      throw new TooLarge();
    }
    chunks.push(value);
  }
  const all = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return all;
}

export async function readJson(
  response: Response,
  max: number,
): Promise<Answer> {
  const text = new TextDecoder().decode(await readUpTo(response, max));
  try {
    return { status: response.status, body: JSON.parse(text) as unknown };
  } catch {
    return { status: response.status, body: undefined };
  }
}

const Failure = z.object({
  error: z.object({
    code: z.number().optional().catch(undefined),
    metadata: z
      .object({
        error_type: z.string().optional().catch(undefined),
        limit_source: z.string().optional().catch(undefined),
      })
      .optional()
      .catch(undefined),
  }),
});

const Usage = z.object({
  usage: z.object({
    cost: z.number(),
    is_byok: z.boolean().optional().catch(undefined),
    cost_details: z
      .object({ upstream_inference_cost: z.number() })
      .optional()
      .catch(undefined),
  }),
});

/** What the answer says it cost, or null. */
export function costOf(body: unknown): number | null {
  const found = Usage.safeParse(body);
  if (!found.success) return null;
  const { cost, is_byok, cost_details } = found.data.usage;
  if (!is_byok) return isAmount(cost) ? cost : null;
  // On a provider's key that OpenRouter holds, `cost` is only its own fee.
  const total = cost + (cost_details?.upstream_inference_cost ?? NaN);
  return isAmount(total) ? total : null;
}

const Tools = z.object({ web_search_requests: z.number() });
const Searched = z.object({
  usage: z
    .object({
      server_tool_use_details: Tools.optional().catch(undefined),
      server_tool_use: Tools.optional().catch(undefined),
    })
    .optional()
    .catch(undefined),
  choices: z
    .array(
      z.object({
        message: z.object({
          annotations: z.array(z.object({ type: z.string() })),
        }),
      }),
    )
    .optional()
    .catch(undefined),
});

/** Whether an answer shows that a web search ran for it. */
export function hasSearched(body: unknown): boolean {
  const { usage, choices = [] } = Searched.safeParse(body).data ?? {};
  const { server_tool_use_details, server_tool_use } = usage ?? {};
  return (
    [server_tool_use_details, server_tool_use].some(
      (tools) => tools !== undefined && tools.web_search_requests > 0,
    ) ||
    choices.some(({ message }) =>
      message.annotations.some(({ type }) => type === "url_citation"),
    )
  );
}

/** What to tell people about a failure with this status. */
function meaning(status: number, type?: string, limit?: string): GraphQLError {
  if (type === "context_length_exceeded" || type === "string_too_long") {
    return tooLong();
  }
  switch (status) {
    case 401:
      return keyRefused();
    case 402:
      // Its own calls that still run have taken up what it may spend at once.
      return limit === "openrouter_in_flight_budget" ? tooBusy() : noCredit();
    case 403:
      if (limit) return noCredit();
      return type === "permission_denied" ? keyRefused() : refused();
    case 404:
      return modelGone();
    case 413:
      return tooLong();
    case 429:
    case 502:
    case 503:
    case 529:
      return tooBusy();
    default:
      return status >= 400 && status < 500 ? notTaken() : unclear();
  }
}

/** Statuses after which the call may still have been carried out. */
const isOpen = (status: number) =>
  status === 408 ||
  status === 409 ||
  (status >= 500 && ![502, 503, 529].includes(status));

export interface Failed {
  ok: false;
  costUsd: number | null;
  error: GraphQLError;
}

const lost = (): Failed => ({ ok: false, costUsd: null, error: unclear() });

/** What a call without an answer comes to. */
export const withoutAnswer = (why: NoAnswer): Failed =>
  why === "never-sent"
    ? { ok: false, costUsd: 0, error: unreachable() }
    : lost();

/**
 * What a failure comes to, or null if the answer is none.
 *
 * What it costs is OpenRouter's word, read on 2026-12-25. An error status is
 * only sent before the first token: after it, "every failure is reported
 * inside the response instead of in the status" (docs/api_reference/
 * errors-and-debugging). And "when a response contains no output tokens and
 * either has a blank finish reason or an error, you will not be charged"
 * (docs/guides/features/zero-completion-insurance). So 502, 503 and 529 are
 * free, but only from OpenRouter itself: another service, or something on the
 * way that answers for it, never said so. Statuses that leave it open whether
 * the call went on count as unknown all the same.
 *
 * `opensJob` is for a video, which may have started after any 5xx. `failsFree`
 * is for images, which are paid for as a whole or not at all: there an error
 * in an answer of 200 is free, too (docs/guides/overview/multimodal/
 * image-generation#billing-and-cancellation).
 */
export function failureOf(
  { status, body }: Answer,
  {
    isOpenRouter,
    opensJob = false,
    failsFree = false,
  }: { isOpenRouter: boolean; opensJob?: boolean; failsFree?: boolean },
): Failed | null {
  const failure = Failure.safeParse(body);
  if (status >= 200 && status < 300) {
    if (body === undefined) return lost();
    if (!failure.success) return null;
    const { code = 500, metadata } = failure.data.error;
    const costUsd = costOf(body) ?? (failsFree && isOpenRouter ? 0 : null);
    return {
      ok: false,
      costUsd,
      error:
        isOpen(code) && costUsd !== null
          ? tooBusy()
          : meaning(code, metadata?.error_type, metadata?.limit_source),
    };
  }
  const saysFree = isOpenRouter && failure.success && !opensJob;
  if (isOpen(status) || (status >= 500 && !saysFree)) return lost();
  const metadata = failure.data?.error.metadata;
  return {
    ok: false,
    costUsd: 0,
    error: meaning(status, metadata?.error_type, metadata?.limit_source),
  };
}
