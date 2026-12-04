import type { DocumentData } from "firebase-admin/firestore";
import { db, nextId, rowOf } from "./db.ts";

/**
 * Events at members' offers ng member app — dito inilalagay ng staff,
 * binabasa ng app sa `/api/app/club` ng site.
 *
 * Firestore: `club_events/{id}` at `club_offers/{id}`, numero ang `id` (galing
 * sa `_counters`). KAPAREHO ng `camsuruptowngolf/src/lib/club-content-db.ts`
 * ang mga field at ang mga listahan sa ibaba, kaya baguhin nang sabay.
 */

export const EVENT_KINDS = ["Tournament", "Social", "Clinic"] as const;
export const CONTENT_IMAGES = ["tournament", "social", "lounge", "pool", "practice", "sky-bar", "course"] as const;

export type ClubEvent = {
  id: number;
  date: string;
  time: string;
  kind: string;
  title: string;
  detail: string;
  image: string;
  createdAt: string;
};

export type ClubOffer = {
  id: number;
  eyebrow: string;
  title: string;
  text: string;
  code: string;
  image: string;
  endsOn: string | null;
  createdAt: string;
};

const str = (value: unknown) => (value == null ? "" : String(value));

function toEvent(row: DocumentData): ClubEvent {
  return {
    id: Number(row.id),
    date: str(row.date),
    time: str(row.time),
    kind: str(row.kind),
    title: str(row.title),
    detail: str(row.detail),
    image: str(row.image),
    createdAt: str(row.created_at),
  };
}

function toOffer(row: DocumentData): ClubOffer {
  return {
    id: Number(row.id),
    eyebrow: str(row.eyebrow),
    title: str(row.title),
    text: str(row.text),
    code: str(row.code),
    image: str(row.image),
    endsOn: row.ends_on == null ? null : str(row.ends_on),
    createdAt: str(row.created_at),
  };
}

export async function listClubContent(): Promise<{ events: ClubEvent[]; offers: ClubOffer[]; available: boolean }> {
  const [events, offers] = await Promise.all([
    db().collection("club_events").orderBy("date", "desc").limit(300).get(),
    db().collection("club_offers").orderBy("id", "desc").limit(100).get(),
  ]);
  /* Petsa ang inuuna ng Firestore; ang oras sa loob ng araw ay dito na
     inaayos (para hindi na kailangan ng composite index). */
  const sortedEvents = events.docs
    .map((doc) => toEvent(rowOf(doc)))
    .sort((a, b) => (a.date === b.date ? b.time.localeCompare(a.time) : b.date.localeCompare(a.date)));
  return { events: sortedEvents, offers: offers.docs.map((doc) => toOffer(rowOf(doc))), available: true };
}

export type NewEvent = Omit<ClubEvent, "id" | "createdAt">;
export type NewOffer = Omit<ClubOffer, "id" | "createdAt">;

export async function createEvent(input: NewEvent): Promise<boolean> {
  const id = await nextId("club_events");
  await db()
    .collection("club_events")
    .doc(String(id))
    .create({
      id,
      date: input.date,
      time: input.time,
      kind: input.kind,
      title: input.title,
      detail: input.detail,
      image: input.image,
      created_at: new Date().toISOString(),
    });
  return true;
}

export async function createOffer(input: NewOffer): Promise<boolean> {
  const id = await nextId("club_offers");
  await db()
    .collection("club_offers")
    .doc(String(id))
    .create({
      id,
      eyebrow: input.eyebrow,
      title: input.title,
      text: input.text,
      code: input.code,
      image: input.image,
      ends_on: input.endsOn,
      created_at: new Date().toISOString(),
    });
  return true;
}

export async function deleteClubContent(type: "event" | "offer", id: number): Promise<boolean> {
  const ref = db()
    .collection(type === "event" ? "club_events" : "club_offers")
    .doc(String(id));
  if (!(await ref.get()).exists) return false;
  await ref.delete();
  return true;
}

/**
 * Push sa lahat ng phone na naka-sign-in sa app (`app_push_tokens` ng site).
 * Ilan ang naabot ang ibinabalik; 0 kapag wala pang phone na nakarehistro.
 */
export async function notifyAllMembers(message: { title: string; body: string; url?: string }): Promise<number> {
  const snap = await db().collection("app_push_tokens").get();
  const tokens = snap.docs.map((doc) => String(doc.get("token") ?? doc.id));
  /* Hanggang 100 mensahe bawat tawag sa Expo. */
  let sent = 0;
  for (let i = 0; i < tokens.length; i += 100) {
    const batch = tokens.slice(i, i + 100);
    const response = await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(
        batch.map((to) => ({ to, title: message.title, body: message.body, sound: "default", data: message.url ? { url: message.url } : {} })),
      ),
    });
    if (!response.ok) throw new Error(`expo push ${response.status}`);
    sent += batch.length;
  }
  return sent;
}
