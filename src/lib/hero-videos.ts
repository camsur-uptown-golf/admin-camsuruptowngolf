import type { DocumentData } from "firebase-admin/firestore";
import { db, nextId, rowOf } from "./db.ts";
import { deleteObject } from "./s3.ts";

/**
 * Mga video sa hero ng homepage ng site. Isa lang ang `active` — iyon ang
 * ipinapakita ng site (binabasa nito ang `hero_videos` sa Firestore, at may
 * sariling default kapag walang aktibo).
 *
 *   hero_videos/{id}  id, title, desktop_url, desktop_key, desktop_size,
 *                     mobile_url, mobile_key, poster_url, poster_key,
 *                     scenes, active, builtin, created_at
 *
 * `*_key`: susi sa S3 ng file na in-upload dito — binubura kasama ng video.
 * `builtin`: ang orihinal na video ng site; hindi binubura ang file nito.
 * `scenes`: kailan lumalabas ang "Hole 05", atbp. Para lang sa orihinal na
 *   video; walang label ang bagong upload (iba ang mga eksena nito).
 *
 * KAPAREHO ng `camsuruptowngolf/src/lib/hero-video-db.ts` ang mga field.
 */

export type HeroScene = { start: number; holes: number[] };

export type HeroVideo = {
  id: number;
  title: string;
  desktopUrl: string;
  desktopSize: number | null;
  mobileUrl: string | null;
  posterUrl: string | null;
  hasScenes: boolean;
  active: boolean;
  builtin: boolean;
  createdAt: string;
};

const videos = () => db().collection("hero_videos");

function toVideo(row: DocumentData): HeroVideo {
  const text = (value: unknown) => (value == null || value === "" ? null : String(value));
  return {
    id: Number(row.id),
    title: String(row.title ?? ""),
    desktopUrl: String(row.desktop_url),
    desktopSize: row.desktop_size == null ? null : Number(row.desktop_size),
    mobileUrl: text(row.mobile_url),
    posterUrl: text(row.poster_url),
    hasScenes: Array.isArray(row.scenes) && row.scenes.length > 0,
    active: row.active === true,
    builtin: row.builtin === true,
    createdAt: String(row.created_at),
  };
}

export async function listHeroVideos(): Promise<HeroVideo[]> {
  const snap = await videos().orderBy("id", "desc").get();
  return snap.docs.map((doc) => toVideo(rowOf(doc)));
}

export type NewHeroVideo = {
  title: string;
  desktop: { url: string; key: string | null; size: number | null };
  mobile: { url: string; key: string | null } | null;
  poster: { url: string; key: string | null } | null;
  scenes?: HeroScene[] | null;
  builtin?: boolean;
  activate: boolean;
};

export async function createHeroVideo(input: NewHeroVideo): Promise<number> {
  const id = await nextId("hero_videos");
  await videos()
    .doc(String(id))
    .create({
      id,
      title: input.title,
      desktop_url: input.desktop.url,
      desktop_key: input.desktop.key,
      desktop_size: input.desktop.size,
      mobile_url: input.mobile?.url ?? null,
      mobile_key: input.mobile?.key ?? null,
      poster_url: input.poster?.url ?? null,
      poster_key: input.poster?.key ?? null,
      scenes: input.scenes ?? null,
      builtin: input.builtin === true,
      active: false,
      created_at: new Date().toISOString(),
    });
  if (input.activate) await activateHeroVideo(id);
  return id;
}

/** Gawing aktibo ang isa, at hindi aktibo ang lahat ng iba — iisang transaction. */
export async function activateHeroVideo(id: number): Promise<boolean> {
  const target = videos().doc(String(id));
  return db().runTransaction(async (tx) => {
    const [snap, current] = await Promise.all([tx.get(target), tx.get(videos().where("active", "==", true))]);
    if (!snap.exists) return false;
    for (const doc of current.docs) if (doc.id !== target.id) tx.update(doc.ref, { active: false });
    tx.update(target, { active: true });
    return true;
  });
}

export async function renameHeroVideo(id: number, title: string): Promise<boolean> {
  const ref = videos().doc(String(id));
  if (!(await ref.get()).exists) return false;
  await ref.update({ title });
  return true;
}

export type DeleteResult = "deleted" | "not-found" | "active" | "builtin";

/**
 * Binubura ang video at ang mga file nito sa S3. Hindi puwede ang aktibo
 * (palitan muna) at ang orihinal na video ng site.
 */
export async function deleteHeroVideo(id: number): Promise<DeleteResult> {
  const ref = videos().doc(String(id));
  const snap = await ref.get();
  if (!snap.exists) return "not-found";
  const row = snap.data()!;
  if (row.active === true) return "active";
  if (row.builtin === true) return "builtin";
  await ref.delete();
  const keys = [row.desktop_key, row.mobile_key, row.poster_key].filter((key): key is string => typeof key === "string" && key !== "");
  /* Pagkatapos mabura sa database: kung pumalya ang S3, naiiwan lang ang file
     (walang sirang video sa site). */
  await Promise.allSettled(keys.map(deleteObject));
  return "deleted";
}
