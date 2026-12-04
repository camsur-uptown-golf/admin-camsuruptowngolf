import { cert, getApps, initializeApp, type App, type ServiceAccount } from "firebase-admin/app";
import { getFirestore, type DocumentData, type Firestore } from "firebase-admin/firestore";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * Iisang database ng website, mobile app at admin: Firebase Firestore
 * (project `camsur-uptown-golf-e6baf`, Tokyo `asia-northeast1`).
 *
 * Kapareho ng mga dating table ang pangalan ng mga collection at ng mga field
 * (hal. `tee_reservations`, `created_at`), kaya pareho ang basa ng site at
 * admin. Numero pa rin ang `id` ng bawat record — galing sa `_counters` (tingnan
 * ang `nextId`), at iyon din ang ID ng document (`"12"`).
 *
 * Saan galing ang susi (service account), sa ganitong pagkakasunod:
 *   1. FIRESTORE_EMULATOR_HOST  → lokal na emulator, walang susi
 *   2. FIREBASE_SERVICE_ACCOUNT → ang JSON mismo, o naka-base64 (Vercel)
 *   3. firebase-service-account.json sa folder na ito (lokal; naka-gitignore)
 */

const PROJECT_ID = "camsur-uptown-golf-e6baf";
const KEY_FILE = path.join(/*turbopackIgnore: true*/ process.cwd(), "firebase-service-account.json");

function serviceAccount(): ServiceAccount {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT?.trim();
  if (raw) {
    const json = raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
    return JSON.parse(json) as ServiceAccount;
  }
  if (existsSync(/*turbopackIgnore: true*/ KEY_FILE)) {
    return JSON.parse(readFileSync(/*turbopackIgnore: true*/ KEY_FILE, "utf8")) as ServiceAccount;
  }
  throw new Error(
    "[db] Walang Firebase key: ilagay ang FIREBASE_SERVICE_ACCOUNT (Vercel) o ang firebase-service-account.json sa folder ng admin.",
  );
}

function app(): App {
  const existing = getApps()[0];
  if (existing) return existing;
  if (process.env.FIRESTORE_EMULATOR_HOST) return initializeApp({ projectId: PROJECT_ID });
  return initializeApp({ credential: cert(serviceAccount()) });
}

/* Isang Firestore bawat process, nakaimbak sa globalThis para hindi dumami sa hot reload. */
const cache = globalThis as unknown as { __adminFirestore?: Firestore };

export function db(): Firestore {
  if (!cache.__adminFirestore) {
    const firestore = getFirestore(app());
    /* Ang `undefined` sa isang field ay nilalaktawan sa halip na mag-error. */
    firestore.settings({ ignoreUndefinedProperties: true });
    cache.__adminFirestore = firestore;
  }
  return cache.__adminFirestore;
}

/**
 * Susunod na numerong ID ng isang collection — kapalit ng AUTOINCREMENT.
 * Sa loob ng transaction, kaya walang dalawang record na magkapareho ng ID
 * kahit sabay ang pagsulat. Ang tumatawag ang gumagawa ng document.
 */
export async function nextId(collection: string): Promise<number> {
  const counter = db().collection("_counters").doc(collection);
  return db().runTransaction(async (tx) => {
    const snap = await tx.get(counter);
    const id = Number(snap.get("value") ?? 0) + 1;
    tx.set(counter, { value: id });
    return id;
  });
}

/** Ang laman ng document, kasama ang `id` (numero kung numero ang document ID). */
export function rowOf(doc: { id: string; data(): DocumentData | undefined }): DocumentData {
  const data = doc.data() ?? {};
  return { ...data, id: data.id ?? (/^\d+$/.test(doc.id) ? Number(doc.id) : doc.id) };
}
