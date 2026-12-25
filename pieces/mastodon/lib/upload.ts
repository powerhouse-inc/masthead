import { PostRefused, Unclear } from "../../shared/errors.js";
import { checkAnswer, request } from "../../shared/http.js";
import { type access, MASTODON } from "./api.js";

const PAUSE = 2000;
const MINUTES_TO_WAIT = 3;

/**
 * Uploads one file and waits until Mastodon has processed it. The file is
 * visible to nobody until a post uses it. Returns its id.
 */
export async function upload(
  { server, headers }: ReturnType<typeof access>,
  file: File,
  alt: string,
): Promise<string> {
  const form = new FormData();
  form.set("file", file);
  form.set("description", alt);
  const answer = await request({
    method: "POST",
    url: `${server}/api/v2/media`,
    headers,
    form,
    timeoutMs: 120_000,
  });
  checkAnswer(answer, MASTODON);
  const id = (answer.json as { id?: unknown } | null)?.id;
  if (typeof id !== "string") {
    throw new Unclear("Mastodon's answer to the upload can't be read.");
  }
  // 202 means that it is still being processed, as videos are.
  if (answer.status !== 202) return id;

  const deadline = Date.now() + MINUTES_TO_WAIT * 60_000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, PAUSE));
    const state = await request({
      method: "GET",
      url: `${server}/api/v1/media/${encodeURIComponent(id)}`,
      headers,
      timeoutMs: 10_000,
    });
    checkAnswer(state, MASTODON);
    if (state.status !== 206) return id;
  }
  throw new PostRefused(
    `Mastodon is still processing the file after ${MINUTES_TO_WAIT} minutes. Nothing was posted. Try again later, or with a smaller file.`,
  );
}
