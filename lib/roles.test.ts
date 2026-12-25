import { can, type Action } from "./roles.js";

/** Who may, on their own things and on others': author, editor, admin. */
type Row = [own: string, others: string];

const TABLE: Record<Action, Row> = {
  createPost: ["AEM", "AEM"],
  comment: ["AEM", "AEM"],
  useTextAi: ["AEM", "AEM"],
  useImageAi: ["AEM", "AEM"],
  editPost: ["AEM", "EM"],
  submitPost: ["AEM", "EM"],
  removeComment: ["AEM", "EM"],
  useVideoAi: ["EM", "EM"],
  review: ["EM", "EM"],
  schedule: ["EM", "EM"],
  publishNow: ["EM", "EM"],
  handleDelivery: ["EM", "EM"],
  takeOffBlog: ["EM", "EM"],
  archive: ["EM", "EM"],
  manageSettings: ["M", "M"],
  manageSlots: ["M", "M"],
  manageChannels: ["M", "M"],
  manageMembers: ["M", "M"],
};

const ROLES = [
  ["AUTHOR", "A"],
  ["EDITOR", "E"],
  ["ADMIN", "M"],
] as const;

const cases = Object.entries(TABLE).flatMap(([action, [own, others]]) =>
  ROLES.flatMap(([role, letter]) => [
    { role, action: action as Action, own: true, may: own.includes(letter) },
    {
      role,
      action: action as Action,
      own: false,
      may: others.includes(letter),
    },
  ]),
);

describe("can", () => {
  it.each(cases)(
    "$role $action (own: $own) is $may",
    ({ role, action, own, may }) => {
      expect(can(role, action, own)).toBe(may);
    },
  );
});
