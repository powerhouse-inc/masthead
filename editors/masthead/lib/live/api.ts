/** Asks Masthead's API of one Switchboard, as one person. */
import type { Action } from "document-model";
import { curly } from "../time.js";
import { Cancelled, NoAnswer, NotLetIn, Refused, SignedOut } from "./errors.js";

/** Who works here, and with which key. In Connect, Renown has both. */
export interface Desk {
  /** In lower case, which is how ids are written everywhere. */
  address: string;
  /** Null once this person isn't signed in here any more. */
  token: () => Promise<string | null>;
  /**
   * Signs each action for this document and its branch `main`. Null once this
   * person isn't signed in here any more.
   */
  sign: (documentId: string, actions: Action[]) => Promise<Action[] | null>;
  /**
   * Looks whether the sign-in still counts, and ends it here if it doesn't. If
   * that can't be found out, nothing happens.
   */
  recheck: () => Promise<void>;
}

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export interface ApiOptions {
  /** Of the Switchboard, without a slash at the end. */
  base: string;
  driveId: string;
  desk: Desk;
  fetch?: Fetch;
}

export interface CallOptions {
  /** How long to wait for the answer, in milliseconds. */
  limit?: number;
  /** For the few questions that anybody may ask. */
  isOpen?: boolean;
  /** Aborted, it ends in `Cancelled`, and nobody waits for the answer. */
  signal?: AbortSignal;
}

/** So long most calls may take. */
const LIMIT = 20_000;

export type Api = ReturnType<typeof createApi>;

interface Body {
  data?: Record<string, unknown> | null;
  errors?: { message: string; extensions?: Record<string, unknown> }[];
}

/** The body, or nothing if whatever answered isn't the API. */
async function bodyOf(response: Response): Promise<Body | null> {
  try {
    const body = (await response.json()) as Body | null;
    return typeof body === "object" ? body : null;
  } catch {
    return null;
  }
}

export function createApi({
  base,
  driveId,
  desk,
  fetch = (url, init) => globalThis.fetch(url, init),
}: ApiOptions) {
  /** With the person's token, for the API and for the routes of the files. */
  async function headers(): Promise<{ authorization: string }> {
    const token = await desk.token();
    if (token === null) throw new SignedOut("Nobody is signed in");
    return { authorization: `Bearer ${token}` };
  }

  /**
   * The whole answer, or an error of `errors.ts`. Always ends. The path is one of
   * the Switchboard's, or an address that it has given for a file.
   */
  async function request<T>(
    path: string,
    init: RequestInit,
    limit: number,
    read: (response: Response) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    if (signal?.aborted) throw new Cancelled("Nobody waits for it");
    const stop = new AbortController();
    const abort = () => stop.abort();
    signal?.addEventListener("abort", abort);
    const timer = setTimeout(() => stop.abort(), limit);
    try {
      return await read(
        await fetch(path.startsWith("/") ? `${base}${path}` : path, {
          ...init,
          ...{ signal: stop.signal, cache: "no-store", credentials: "omit" },
        }),
      );
    } catch (error) {
      if (error instanceof Refused || error instanceof NotLetIn) throw error;
      if (signal?.aborted) throw new Cancelled("Nobody waits for it");
      // Not what `fetch` said: it can hold the address.
      throw new NoAnswer("There was no answer");
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  }

  /** Calls one field of the API, and gives what it gives. */
  async function call<T>(
    query: string,
    variables: object = {},
    { limit = LIMIT, isOpen = false, signal }: CallOptions = {},
  ): Promise<T> {
    const init = {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(isOpen ? {} : await headers()),
      },
      body: JSON.stringify({ query, variables }),
    };
    const read = async (response: Response) => {
      const body = await bodyOf(response);
      const error = body?.errors?.at(0);
      if (error) {
        const { code = "FAILED", ...more } = error.extensions ?? {};
        if (code === "UNAUTHENTICATED") throw new NotLetIn(error.message);
        // The API writes straight apostrophes, and the app curly ones.
        throw new Refused(curly(error.message), String(code), more);
      }
      if (response.status === 401) throw new NotLetIn("401");
      if (response.status === 413) {
        const message = "This is too much for one change. Save it in parts.";
        throw new Refused(message, "TOO_MUCH");
      }
      if (!response.ok || !body?.data) throw new NoAnswer("No answer of ours");
      return Object.values(body.data)[0] as T;
    };
    return request("/graphql/masthead-api", init, limit, read, signal);
  }

  return { base, driveId, desk, call, headers, request };
}
