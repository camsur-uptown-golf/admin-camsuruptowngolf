import { uploadUrl } from "@/lib/s3";
import { currentAdmin, json, readJson, text } from "@/lib/session";

export const dynamic = "force-dynamic";

/* Mga uri ng file na tinatanggap, at ang extension na gagamitin sa S3. */
const TYPES: Record<"video" | "poster", Record<string, string>> = {
  video: { "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" },
  poster: { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" },
};

/**
 * Panandaliang link para i-upload ng browser ang isang file nang direkta sa
 * S3: `{ kind: "video" | "poster", filename, contentType }`.
 */
export async function POST(request: Request) {
  if (!(await currentAdmin())) return json({ error: "Please sign in." }, 401);
  const body = await readJson(request);
  const kind = body.kind === "poster" ? "poster" : body.kind === "video" ? "video" : null;
  const contentType = text(body, "contentType", 60);
  const extension = kind ? TYPES[kind][contentType] : undefined;
  if (!kind || !extension) {
    return json({ error: kind === "poster" ? "Use a JPG, PNG or WebP image." : "Use an MP4, WebM or MOV video." }, 400);
  }
  try {
    return json(await uploadUrl("hero/uploads", text(body, "filename", 120), contentType, extension));
  } catch {
    return json({ error: "Uploads aren't set up here (missing AWS settings)." }, 503);
  }
}
