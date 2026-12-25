/**
 * The current way to upload: ask for an address, send the bytes there, and then
 * complete the upload, which shares the file.
 * https://docs.slack.dev/messaging/working-with-files#uploading_files
 */
import { Unclear } from "../../shared/errors.js";
import { checkAnswer, request } from "../../shared/http.js";
import { call, jsonOf, SLACK, type SlackSignIn } from "./api.js";

/**
 * Uploads one file, which nobody sees until the upload is completed. Returns its
 * id.
 */
export async function upload(
  auth: SlackSignIn,
  file: File,
  alt: string,
): Promise<string> {
  const answer = await call(auth, "files.getUploadURLExternal", {
    form: new URLSearchParams({
      filename: file.name,
      length: String(file.size),
      alt_txt: alt,
    }),
    timeoutMs: 15_000,
  });
  const { upload_url: url, file_id: id } = jsonOf(answer) ?? {};
  if (typeof url !== "string" || typeof id !== "string") {
    throw new Unclear("Slack's answer to the upload can't be read.");
  }
  // The address takes the file without the token.
  const sent = await request({
    method: "POST",
    url,
    body: file,
    timeoutMs: 120_000,
  });
  checkAnswer(sent, SLACK);
  return id;
}
