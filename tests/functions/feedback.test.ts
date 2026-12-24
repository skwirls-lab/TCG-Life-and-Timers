// onFeedbackCreated (SET-041) against the Firestore emulator via the admin SDK.
// @req SET-041
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { deleteApp, initializeApp, type App } from "firebase-admin/app";
import { Timestamp, getFirestore, type Firestore } from "firebase-admin/firestore";
import {
  FEEDBACK_PER_USER,
  FEEDBACK_TTL_MS,
  handleNewFeedback,
} from "../../functions/src/logic/feedback";
import { recordingLog, type RecordingLog } from "./support/recordingLog";

process.env.FIRESTORE_EMULATOR_HOST ??= "127.0.0.1:8080";
const PROJECT_ID = "demo-tcg-life";
const NOW = 1_800_000_000_000;

let app: App;
let db: Firestore;
let log: RecordingLog;

const send = async (id: string, uid?: string) => {
  const data = {
    category: "bug",
    text: "secret text",
    email: "me@example.com",
    appVersion: "1.4.0",
    ...(uid ? { uid } : {}),
  };
  await db.doc(`feedback/${id}`).set(data);
  return handleNewFeedback({ firestore: db, now: () => NOW, log }, id, data);
};

beforeAll(() => {
  app = initializeApp({ projectId: PROJECT_ID }, "feedback-test");
  db = getFirestore(app);
});
afterAll(async () => {
  await deleteApp(app);
});
beforeEach(async () => {
  log = recordingLog();
  await fetch(
    `http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`,
    { method: "DELETE" },
  );
});

describe("handleNewFeedback", () => {
  it("sets the expiry and logs a marker without the text or the email", async () => {
    expect(await send("f1", "guest")).toBe("kept");
    const doc = (await db.doc("feedback/f1").get()).data()!;
    expect((doc.expireAt as Timestamp).toMillis()).toBe(NOW + FEEDBACK_TTL_MS);
    expect(doc.text).toBe("secret text");
    expect(log.lines).toEqual([
      {
        level: "info",
        message: "New feedback received",
        data: { alert: "feedback_received", id: "f1", category: "bug", appVersion: "1.4.0" },
      },
    ]);
  });

  it("keeps the first documents of an account and drops the rest", async () => {
    for (let i = 0; i < FEEDBACK_PER_USER; i++)
      await db.doc(`feedback/old${i}`).set({ uid: "guest", text: "x" });
    expect(await send("extra", "guest")).toBe("dropped");
    expect((await db.doc("feedback/extra").get()).exists).toBe(false);
    expect((await db.collection("feedback").get()).size).toBe(FEEDBACK_PER_USER);
    expect(log.markers()).toEqual([]);
    expect(await send("other", "someone-else")).toBe("kept");
  });

  it("a document that is already gone is fine", async () => {
    await expect(
      handleNewFeedback({ firestore: db, now: () => NOW, log }, "gone", { category: "idea" }),
    ).resolves.toBe("kept");
  });
});
