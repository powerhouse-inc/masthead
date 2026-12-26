/**
 * What the device or the tab keeps for a person goes when they sign out. All of
 * it is named here, so that one place deletes it for every screen.
 *
 * What belongs to the device stays, such as the switch for single letters.
 */
const OF_A_PERSON = [
  /** Unsaved words and half-written notes, of the Composer. */
  "masthead:words:",
  /** What is chosen and typed on New post, and what they used last. */
  "masthead:tray:",
  "masthead:last-post:",
];

export function forgetPeople(...storages: Storage[]) {
  for (const storage of storages) {
    const keys = Array.from({ length: storage.length }, (_, index) =>
      storage.key(index),
    );
    for (const key of keys) {
      if (key && OF_A_PERSON.some((start) => key.startsWith(start))) {
        storage.removeItem(key);
      }
    }
  }
}
