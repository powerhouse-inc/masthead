import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { aiDoor } from "../../lib/ai-door.js";
import { usePhoneView } from "./use-phone-view.js";

function Shown({ postId }: { postId: string }) {
  const [shown] = usePhoneView(postId);
  return shown;
}
/** What a post shows first on a phone when it is opened now. */
const opened = (postId: string) =>
  renderToStaticMarkup(<Shown postId={postId} />);

it("opens a post with its text", () => {
  expect(opened("plain")).toBe("text");
});

it("opens it with the AI if somebody has asked for that before", () => {
  aiDoor.open("called", "draft");
  expect(opened("called")).toBe("ai");
  // Not a second time: they may have gone on to the text since.
  aiDoor.answer("called");
  expect(opened("called")).toBe("text");
  aiDoor.open("called", "draft");
  expect(opened("called")).toBe("ai");
});

it("opens it with its text once the AI is closed again", () => {
  aiDoor.open("closed", "video");
  aiDoor.close("closed");
  expect(opened("closed")).toBe("text");
});
