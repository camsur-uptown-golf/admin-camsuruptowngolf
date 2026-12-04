import { createHeroVideo, listHeroVideos } from "@/lib/hero-videos";
import { objectSize, publicUrl } from "@/lib/s3";
import { currentAdmin, json, readJson, text } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Lahat ng hero video, pinakabago muna. */
export async function GET() {
  if (!(await currentAdmin())) return json({ error: "Please sign in." }, 401);
  return json({ videos: await listHeroVideos() });
}

/* Susi lang na galing sa sarili nating upload link ang tinatanggap. */
const UPLOAD_KEY = /^hero\/uploads\/[a-z0-9-]+\.(mp4|webm|mov|jpg|png|webp)$/;

/**
 * Itala ang bagong na-upload na video:
 * `{ title, desktopKey, mobileKey?, posterKey?, activate? }`.
 * Sinusuri sa S3 na naroon talaga ang bawat file bago itala.
 */
export async function POST(request: Request) {
  if (!(await currentAdmin())) return json({ error: "Please sign in." }, 401);
  const body = await readJson(request);
  const title = text(body, "title", 80);
  const desktopKey = text(body, "desktopKey", 200);
  const mobileKey = text(body, "mobileKey", 200) || null;
  const posterKey = text(body, "posterKey", 200) || null;
  if (!title) return json({ error: "Give the video a name." }, 400);
  for (const key of [desktopKey, mobileKey, posterKey]) {
    if (key !== null && !UPLOAD_KEY.test(key)) return json({ error: "Upload the video first." }, 400);
  }

  const [desktopSize, mobileSize, posterSize] = await Promise.all([
    objectSize(desktopKey),
    mobileKey ? objectSize(mobileKey) : Promise.resolve(0),
    posterKey ? objectSize(posterKey) : Promise.resolve(0),
  ]);
  if (desktopSize === null || mobileSize === null || posterSize === null) {
    return json({ error: "The upload didn't finish. Please try again." }, 400);
  }

  const id = await createHeroVideo({
    title,
    desktop: { url: publicUrl(desktopKey), key: desktopKey, size: desktopSize },
    mobile: mobileKey ? { url: publicUrl(mobileKey), key: mobileKey } : null,
    poster: posterKey ? { url: publicUrl(posterKey), key: posterKey } : null,
    activate: body.activate === true,
  });
  return json({ ok: true, id });
}
