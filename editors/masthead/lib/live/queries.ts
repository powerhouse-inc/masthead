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
        id revision changedAt state approved authors changedBy outside
      }
      gone
      here { postId personId isWriting }
    }
  }`;

export const TIME = "{ mastheadTime }";
export const FEATURES = "{ mastheadFeatures { ready missing } }";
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
