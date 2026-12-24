/**
 * New feedback (`feedback/{id}`, SET-041): firestore.rules check who may write and how big each
 * field is; this runs after the write and does what rules can't:
 *   - keeps at most FEEDBACK_PER_USER documents per (guest or Google) account, so nobody can fill
 *     the database: anything beyond that is deleted again;
 *   - sets `expireAt`, for Firestore's TTL policy (DEPLOY.md Part 7 step 3);
 *   - logs one info line with a stable marker, which the owner's email alert matches. It never
 *     contains the text or the email address: read those in the Firestore console.
 */
import { ALERT, type LogLike } from "./alerts";
import { isNotFound } from "./deleteUserData";

export const FEEDBACK_PER_USER = 20;
export const FEEDBACK_TTL_MS = 365 * 24 * 60 * 60 * 1000;

interface FeedbackRef {
  update(data: Record<string, unknown>): Promise<unknown>;
  delete(): Promise<unknown>;
}
export interface FeedbackDeps {
  firestore: {
    doc(path: string): FeedbackRef;
    collection(path: string): {
      where(
        field: string,
        op: "==",
        value: string,
      ): { limit(n: number): { get(): Promise<{ size: number }> } };
    };
  };
  now: () => number;
  log: LogLike;
}

export async function handleNewFeedback(
  deps: FeedbackDeps,
  id: string,
  data: Record<string, unknown> | undefined,
): Promise<"kept" | "dropped"> {
  const { firestore, log } = deps;
  const ref = firestore.doc(`feedback/${id}`);
  const uid = data?.uid;
  if (typeof uid === "string") {
    const mine = await firestore
      .collection("feedback")
      .where("uid", "==", uid)
      .limit(FEEDBACK_PER_USER + 1)
      .get();
    if (mine.size > FEEDBACK_PER_USER) {
      await ref.delete();
      log.warn("Feedback dropped: this account already sent the maximum", { id, uid });
      return "dropped";
    }
  }
  try {
    await ref.update({ expireAt: new Date(deps.now() + FEEDBACK_TTL_MS) });
  } catch (err) {
    // Deleted meanwhile (account deletion): nothing to keep. gRPC NOT_FOUND is code 5.
    if (!isNotFound(err) && (err as { code?: unknown }).code !== 5) throw err;
  }
  log.info("New feedback received", {
    alert: ALERT.feedbackReceived,
    id,
    category: data?.category,
    appVersion: data?.appVersion,
  });
  return "kept";
}
