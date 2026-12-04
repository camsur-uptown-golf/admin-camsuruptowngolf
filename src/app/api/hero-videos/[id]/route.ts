import { activateHeroVideo, deleteHeroVideo, renameHeroVideo } from "@/lib/hero-videos";
import { currentAdmin, json, readJson, text } from "@/lib/session";

type Params = { params: Promise<{ id: string }> };

/** `{ active: true }` → ito na ang ipapakita ng site; `{ title }` → bagong pangalan. */
export async function PATCH(request: Request, { params }: Params) {
  if (!(await currentAdmin())) return json({ error: "Please sign in." }, 401);
  const { id } = await params;
  if (!/^\d+$/.test(id)) return json({ error: "Not found." }, 404);
  const body = await readJson(request);
  if (body.active === true) {
    return (await activateHeroVideo(Number(id))) ? json({ ok: true }) : json({ error: "Not found." }, 404);
  }
  const title = text(body, "title", 80);
  if (!title) return json({ error: "Give the video a name." }, 400);
  return (await renameHeroVideo(Number(id), title)) ? json({ ok: true }) : json({ error: "Not found." }, 404);
}

/** Burahin ang video at ang mga file nito sa S3. */
export async function DELETE(_request: Request, { params }: Params) {
  if (!(await currentAdmin())) return json({ error: "Please sign in." }, 401);
  const { id } = await params;
  if (!/^\d+$/.test(id)) return json({ error: "Not found." }, 404);
  const result = await deleteHeroVideo(Number(id));
  if (result === "deleted") return json({ ok: true });
  if (result === "active") return json({ error: "This video is on the site now. Choose another one first." }, 409);
  if (result === "builtin") return json({ error: "The site’s original video can’t be deleted." }, 409);
  return json({ error: "Not found." }, 404);
}
