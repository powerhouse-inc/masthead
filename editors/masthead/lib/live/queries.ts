/** What the page asks Masthead's API: see `docs/page-api.md`. */

const AI_USE = "{ model mayKeep privacy problem }";

export const ROOM = `
  query Room($driveId: String!, $since: String, $from: DateTime) {
    mastheadRoom(driveId: $driveId, since: $since, from: $from) {
      mark isAll time from
      me { id name role }
      publication {
        id revision state
        rules { requiredApprovals allowSelfApproval reviewers }
      }
      around {
        ai {
          key missing ownKeyMissing
          text ${AI_USE} image ${AI_USE} video ${AI_USE}
          videosLostOnNewKey videosLostOnKeyRemoval
        }
        workflowsMissing workflowsNearby driveAddress blogAddress warning
      }
      posts {
        id revision changedAt state approved authors changedBy
        outside mayBeOut { channelId state at url }
      }
      gone
      here { postId personId isWriting }
    }
  }`;

export const TIME = "{ mastheadTime }";
export const FEATURES = "{ mastheadFeatures { ready missing } }";
/** What keeps posts from going out. Everybody may ask for it. */
export const PUBLISHING =
  "{ mastheadFeatures { publishing publishingTroubles publicAddressMissing } }";
const HELD_POST = "{ postId reason since passes }";
/** For admins. */
export const HELD = `
  query Held($driveId: String!) {
    mastheadHeld(driveId: $driveId) ${HELD_POST}
  }`;
export const WHO = "{ mastheadMe { mayCreate reason } }";

export const LOOK_AT = `
  mutation LookAt(
    $driveId: String! $postId: OID $isWriting: Boolean $page: String
  ) {
    mastheadLookAt(
      driveId: $driveId postId: $postId isWriting: $isWriting page: $page
    )
  }`;

export const CREATE_PUBLICATION = `
  mutation CreatePublication(
    $origin: String! $name: String! $timezone: String! $language: String!
    $me: MastheadFounderInput!
  ) {
    mastheadCreatePublication(
      origin: $origin name: $name timezone: $timezone language: $language me: $me
    ) { driveId address }
  }`;

export const SEND = `
  mutation Send(
    $postId: OID! $actions: [JSONObject!]!
    $expectedRevision: Int $seenReviews: Int
    $seenPlaces: [MastheadSeenPlaceInput!] $seenBrief: String
  ) {
    mastheadSend(
      postId: $postId actions: $actions
      expectedRevision: $expectedRevision seenReviews: $seenReviews
      seenPlaces: $seenPlaces seenBrief: $seenBrief
    ) { postId revision madeOn contentRevision status }
  }`;

// ── a post ────────────────────────────────────────────────────────────────

export const CREATE_POST = `
  mutation CreatePost(
    $driveId: String! $origin: String! $title: String! $brief: String
    $status: MastheadFirstStatus! $destinations: [MastheadDestinationInput!]
    $slot: MastheadSlotInput
  ) {
    mastheadCreatePost(
      driveId: $driveId origin: $origin title: $title brief: $brief
      status: $status destinations: $destinations slot: $slot
    ) { postId contentRevision slotAt slotId withoutSlot { code message } }
  }`;

export const SCHEDULE = `
  mutation Schedule($postId: OID!, $slotAt: DateTime!, $slotId: OID) {
    mastheadSchedule(postId: $postId, slotAt: $slotAt, slotId: $slotId) {
      revision
    }
  }`;

/** For what takes nothing but the post. */
const onPost = (field: string) => `
  mutation OnPost($postId: OID!) { ${field}(postId: $postId) { status } }`;

export const UNSCHEDULE = onPost("mastheadUnschedule");
export const PUBLISH_NOW = onPost("mastheadPublishNow");
export const TAKE_OFF_BLOG = onPost("mastheadTakeOffBlog");

export const SWAP = `
  mutation Swap($postA: OID!, $postB: OID!, $seen: MastheadSeenTimesInput) {
    mastheadSwapSlots(postA: $postA, postB: $postB, seen: $seen) { postId }
  }`;

// ── a place, once the post is on its way ──────────────────────────────────

const onPlace = (field: string) => `
  mutation OnPlace($postId: OID!, $channelId: OID!, $seenAt: DateTime!) {
    ${field}(postId: $postId, channelId: $channelId, seenAt: $seenAt) { status }
  }`;
const withLink = (field: string, type: string) => `
  mutation WithLink(
    $postId: OID! $channelId: OID! $seenAt: DateTime!
    $url: ${type} $hasOpened: Boolean
  ) {
    ${field}(
      postId: $postId channelId: $channelId seenAt: $seenAt
      url: $url hasOpened: $hasOpened
    ) { status }
  }`;

/** What can be done about each place, and what it gets. */
export const DELIVERIES = `
  query Deliveries($postId: OID!) {
    mastheadDeliveries(postId: $postId) {
      held ${HELD_POST}
      deliveries {
        channelId status at error triedAt account
        canRetry stillWaiting canConfirm needsLink canSkip where steps
        copy {
          title text html excerpt tags link media { url alt kind mimeType }
        }
      }
    }
  }`;
export const RETRY = onPlace("mastheadRetryDelivery");
export const SKIP = onPlace("mastheadSkipDelivery");
export const CONFIRM = withLink("mastheadConfirmDelivery", "String");
export const SAVE_LINK = withLink("mastheadSaveLink", "String!");

export const COPY_IMAGE = `
  mutation CopyImage($postId: OID!, $address: String!) {
    mastheadCopyImage(postId: $postId, address: $address) { state }
  }`;
export const OUTSIDE_IMAGE = `
  query OutsideImage($postId: OID!, $address: String!) {
    mastheadOutsideImage(postId: $postId, address: $address) { mimeType data }
  }`;

// ── the publication ───────────────────────────────────────────────────────

/** For what changes one thing of a publication, and answers with its type. */
function settingOne(field: string, types: Record<string, string>): string {
  const names = Object.keys(types);
  const declared = names.map((name) => `$${name}: ${types[name]}`).join(" ");
  const given = names.map((name) => `${name}: $${name}`).join(" ");
  return `mutation Change($driveId: String! ${declared}) {
    ${field}(driveId: $driveId ${given})
  }`;
}

export const UPDATE_SETTINGS = settingOne("mastheadUpdateSettings", {
  ...{ name: "String", tagline: "String", slug: "String" },
  ...{ language: "String", timezone: "String", styleGuide: "String" },
  // Only after the person has said that they want an address all the same.
  takeOver: "Boolean",
});
export const REPLAN = settingOne("mastheadReplan", {
  slot: "MastheadSlotChangeInput",
  settings: "MastheadSettingsInput",
  seen: "[MastheadSeenPostInput!]!",
});
const SITE_FIELDS = `
      blogAddress feedAddress address refreshUrl hasSecret
      lastCall { event at tries ok problem }`;
export const SITE = `
  query Site($driveId: String!) {
    mastheadSite(driveId: $driveId) {${SITE_FIELDS}
    }
  }`;
export const SET_SITE = `
  mutation SetSite(
    $driveId: String! $address: String $refreshUrl: String $newSecret: Boolean
  ) {
    mastheadSetSite(
      driveId: $driveId address: $address
      refreshUrl: $refreshUrl newSecret: $newSecret
    ) {${SITE_FIELDS}
      secret warning
    }
  }`;
export const SET_REVIEW_RULES = settingOne("mastheadSetReviewRules", {
  requiredApprovals: "Int!",
  allowSelfApproval: "Boolean!",
});
export const SET_AI_SETTINGS = settingOne("mastheadSetAiSettings", {
  ...{ textModel: "String", imageModel: "String", videoModel: "String" },
  monthlyBudgetUsd: "Float",
});

const ONE = { id: "OID!" };
export const SAVE_SLOT = settingOne("mastheadSaveSlot", {
  ...{ id: "OID", weekday: "Int!", time: "String!" },
  ...{ label: "String", presetId: "OID" },
});
export const REMOVE_SLOT = settingOne("mastheadRemoveSlot", ONE);
export const SAVE_PRESET = settingOne("mastheadSavePreset", {
  ...{ id: "OID", name: "String!" },
  destinations: "[MastheadDestinationInput!]!",
});
export const REMOVE_PRESET = settingOne("mastheadRemovePreset", ONE);

const PERSON = { name: "String!", role: "MastheadRole!" };
export const ADD_MEMBER = settingOne("mastheadAddMember", {
  ...ONE,
  ...PERSON,
});
export const SET_MEMBER_ROLE = settingOne("mastheadSetMemberRole", {
  ...ONE,
  role: PERSON.role,
});
export const RENAME_MEMBER = settingOne("mastheadRenameMember", {
  ...ONE,
  name: PERSON.name,
});
export const REMOVE_MEMBER = settingOne("mastheadRemoveMember", ONE);

// ── its channels ──────────────────────────────────────────────────────────

export const ADD_CHANNEL = settingOne("mastheadAddChannel", {
  ...{ moduleId: "String!", name: "String!", address: "String" },
});
export const RENAME_CHANNEL = settingOne("mastheadRenameChannel", {
  ...ONE,
  name: "String!",
});
export const SET_CHANNEL_ENABLED = settingOne("mastheadSetChannelEnabled", {
  ...ONE,
  enabled: "Boolean!",
});
export const REMOVE_CHANNEL = settingOne("mastheadRemoveChannel", ONE);

const CHANNEL = { channelId: "OID!" };
const CONNECTION =
  "{ state account readers countedAt problem signIn needsKeys }";
export const START_SIGN_IN = settingOne("mastheadStartSignIn", CHANNEL);
export const DISCONNECT = settingOne("mastheadDisconnect", CHANNEL);
export const CHECK_CHANNEL = `
  mutation Check($driveId: String!, $channelId: OID!) {
    mastheadCheckChannel(driveId: $driveId, channelId: $channelId) ${CONNECTION}
  }`;
export const CONNECT = `
  mutation Connect(
    $driveId: String! $channelId: OID! $fields: [MastheadFieldInput!]!
  ) {
    mastheadConnect(
      driveId: $driveId channelId: $channelId fields: $fields
    ) ${CONNECTION}
  }`;
export const CONNECT_FORM = `
  query ConnectForm($moduleId: String!) {
    mastheadConnectForm(moduleId: $moduleId) {
      description signIn redirectUri
      fields {
        name label description required secret type defaultValue
        options { label value }
      }
    }
  }`;
export const CHANNEL_USE = `
  query ChannelUse($driveId: String!, $channelId: OID!) {
    mastheadChannelUse(driveId: $driveId, channelId: $channelId) {
      presets { id name disappears } postIds
    }
  }`;

// ── the AI ────────────────────────────────────────────────────────────────

export const AI_IDEAS = `
  mutation Ideas(
    $driveId: String! $request: String! $theme: String!
    $recentTitles: [String!]! $count: Int!
  ) {
    mastheadAiIdeas(
      driveId: $driveId request: $request theme: $theme
      recentTitles: $recentTitles count: $count
    ) { ideas { title } }
  }`;
export const AI_MODELS = `
  query Models($driveId: String!, $kind: MastheadAiKind!) {
    mastheadAiModels(driveId: $driveId, kind: $kind) {
      id name maxUsd priceFor privacy providerMayKeep isDefault
    }
  }`;
export const AI_BUDGET = `
  query Budget($driveId: String!) {
    mastheadAiBudget(driveId: $driveId) {
      month usedUsd reservedUsd limitUsd serverLimitReached
      failedVideos {
        reservationId postId countedUsd correctedUsd createdAt
      }
    }
  }`;
export const AI_CORRECT = settingOne("mastheadAiCorrect", {
  ...{ reservationId: "OID!", actualUsd: "Float!" },
});
export const AI_SET_KEY = settingOne("mastheadAiSetKey", { key: "String!" });
export const AI_REMOVE_KEY = settingOne("mastheadAiRemoveKey", {});
