import type { DocumentData } from "firebase-admin/firestore";
import { db, rowOf } from "./db.ts";
import type {
  Booking,
  BookingStatus,
  Callback,
  CallbackStatus,
  DashboardData,
  EditableKind,
  Member,
  Subscriber,
  TeeStatus,
  TeeTime,
} from "./types.ts";

/**
 * Binabasa ng admin ang MISMONG datos ng site sa Firestore (tingnan ang
 * db.ts), kaya lumalabas agad dito ang bawat pasa ng form — walang sync,
 * walang kopya.
 *
 * Ang site ang sumusulat ng mga ito. Kapag wala pang laman ang collection,
 * walang laman ang listahan.
 */

const COLLECTIONS: Record<EditableKind, string> = { bookings: "availability_requests", callbacks: "callback_requests" };

type Row = DocumentData;

/** Pinakabago muna. Wala sa listahan ang document na walang `created_at`. */
async function latest(collection: string, limit: number): Promise<Row[]> {
  const snap = await db().collection(collection).orderBy("created_at", "desc").limit(limit).get();
  return snap.docs.map(rowOf);
}

const str = (value: unknown) => (value === null || value === undefined ? "" : String(value));
const strOrNull = (value: unknown) => (value === null || value === undefined ? null : String(value));

/** JSON na text (galing sa lumang SQL) o mismong object/array (Firestore). */
function parseJson<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value !== "string") return value as T;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

/* Kapareho ng src/lib/golf-booking.ts ng site — pangalan lang ang kailangan dito. */
const ADDON_NAMES: Record<string, string> = { caddie: "Caddie", cart: "Golf cart", clubs: "Club rental", range: "Range bucket" };
const VILLA_NAMES: Record<string, string> = { villas: "Villas", dwell: "Dwell", cabins: "Cabins", cabana: "Cabana" };

/**
 * Mga tee-time reservation mula sa /golf/book. Pambasa lang: ang site ang
 * may hawak ng bayad at ng mga slot lock. Ang `held` na lumipas na ang hold
 * ay ipinapakitang `expired`, kahit hindi pa ito naa-update ng site.
 */
export async function listTeeTimes(): Promise<TeeTime[]> {
  const now = new Date().toISOString();
  const rows = await latest("tee_reservations", 5000);
  return rows.map((r) => {
    const addons = parseJson<Record<string, number>>(r.addons, {});
    const status = str(r.status) as TeeStatus;
    const villa = strOrNull(r.villa_slug);
    return {
      id: Number(r.id),
      code: str(r.code),
      createdAt: str(r.created_at),
      date: str(r.date),
      tee: Number(r.tee),
      time: str(r.time),
      holes: Number(r.holes),
      players: Number(r.players),
      playerNames: parseJson<string[]>(r.player_names, []),
      contactName: str(r.contact_name),
      email: str(r.contact_email),
      mobile: str(r.contact_phone),
      memberId: r.member_id === null || r.member_id === undefined ? null : Number(r.member_id),
      addons: Object.entries(addons)
        .filter(([, qty]) => qty > 0)
        .map(([id, qty]) => ({ name: ADDON_NAMES[id] ?? id, qty })),
      villa: villa ? (VILLA_NAMES[villa] ?? villa) : null,
      amountTotal: Number(r.amount_total ?? 0),
      amountDeposit: Number(r.amount_deposit ?? 0),
      status: status === "held" && str(r.hold_expires_at) < now ? "expired" : status,
      holdExpiresAt: str(r.hold_expires_at),
      paymentRef: strOrNull(r.payment_ref),
      paidAt: strOrNull(r.paid_at),
    };
  });
}

export async function listBookings(): Promise<Booking[]> {
  const rows = await latest("availability_requests", 5000);
  return rows.map((r) => ({
    id: Number(r.id),
    createdAt: str(r.created_at),
    accommodationSlug: str(r.accommodation_slug),
    accommodationTitle: str(r.accommodation_title),
    preferredDate: str(r.preferred_date),
    guests: Number(r.guests ?? 0),
    firstName: str(r.first_name),
    lastName: str(r.last_name),
    email: str(r.email),
    mobile: str(r.mobile),
    message: strOrNull(r.message),
    status: (str(r.status) || "new") as BookingStatus,
  }));
}

export async function listCallbacks(): Promise<Callback[]> {
  const rows = await latest("callback_requests", 5000);
  return rows.map((r) => ({
    id: Number(r.id),
    createdAt: str(r.created_at),
    firstName: str(r.first_name),
    lastName: str(r.last_name),
    email: str(r.email),
    mobile: str(r.mobile),
    postalCode: strOrNull(r.postal_code),
    interest: str(r.interest),
    guests: Number(r.guests ?? 0),
    timeframe: str(r.timeframe),
    callWindows: str(r.call_windows),
    question: strOrNull(r.question),
    context: strOrNull(r.context),
    status: (str(r.status) || "new") as CallbackStatus,
  }));
}

export async function listSubscribers(): Promise<Subscriber[]> {
  const rows = await latest("subscribers", 20000);
  return rows.map((r) => ({ id: Number(r.id), createdAt: str(r.created_at), email: str(r.email), consented: Boolean(r.consented) }));
}

/** Walang password hash — hindi kailanman lumalabas iyon sa admin. */
export async function listMembers(): Promise<Member[]> {
  const rows = await latest("members", 20000);
  return rows.map((r) => ({
    id: Number(r.id),
    createdAt: str(r.created_at),
    email: str(r.email),
    firstName: str(r.first_name),
    lastName: str(r.last_name),
    mobile: strOrNull(r.mobile),
    lastLoginAt: strOrNull(r.last_login_at),
  }));
}

export async function dashboardData(): Promise<DashboardData> {
  /* Sabay-sabay, para isang hintay lang sa Firestore. */
  const [teetimes, bookings, callbacks, subscribers, members] = await Promise.all([
    listTeeTimes(),
    listBookings(),
    listCallbacks(),
    listSubscribers(),
    listMembers(),
  ]);
  return { teetimes, bookings, callbacks, subscribers, members };
}

/** `true` kapag may nabago. Ang `kind` at `status` ay sinuri na ng tumawag. */
export async function setStatus(kind: EditableKind, id: number, status: string): Promise<boolean> {
  /* Galing sa nakapirming mapa ang pangalan ng collection, hindi sa request. */
  const ref = db().collection(COLLECTIONS[kind]).doc(String(id));
  try {
    await ref.update({ status });
    return true;
  } catch (error) {
    /* 5 = NOT_FOUND: walang ganoong record. */
    if ((error as { code?: number }).code === 5) return false;
    throw error;
  }
}
