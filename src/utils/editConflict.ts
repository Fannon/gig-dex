import { stableStringify } from "./recordFingerprint";

export class EditConflict extends Error {}

export function requireUnchanged(before: unknown, current: unknown, message: string) {
  if (stableStringify(before) !== stableStringify(current)) throw new EditConflict(message);
}
