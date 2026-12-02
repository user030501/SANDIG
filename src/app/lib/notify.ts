// Toast notifications.
//
// One thin wrapper over sonner rather than calling `toast` directly in every
// page, so the wording, duration and icon treatment stay consistent across
// sections — and so swapping the toast library later touches one file.

import { toast } from "sonner";

export const notify = {
  /** A completed action: saved, approved, submitted. */
  success: (message: string, detail?: string) =>
    toast.success(message, { description: detail, duration: 3500 }),

  /** A refused or failed action. Held longer — the user needs to read it. */
  error: (message: string, detail?: string) =>
    toast.error(message, { description: detail, duration: 6000 }),

  /** Something the user should notice but that is not a failure. */
  warning: (message: string, detail?: string) =>
    toast.warning(message, { description: detail, duration: 5000 }),

  info: (message: string, detail?: string) =>
    toast.info(message, { description: detail, duration: 3500 }),

  /**
   * Incomplete-form feedback. Named separately because it is the single most
   * common notification in this app and should always read the same way.
   */
  missingFields: (fields: string[]) =>
    toast.error(
      fields.length === 1 ? "One required field is empty" : `${fields.length} required fields are empty`,
      { description: fields.join(", "), duration: 6000 }
    ),
};

/** Turns an unknown caught value into a message worth showing a user. */
export function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}
