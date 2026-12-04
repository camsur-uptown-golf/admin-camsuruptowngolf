import { DeleteObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomBytes } from "node:crypto";

/**
 * AWS S3 na taguan ng media ng site (bucket `camsur-uptowngolf-media`,
 * Singapore). Pampubliko ang pagbasa (bucket policy); ang pag-upload at
 * pagbura ay sa pamamagitan lang ng IAM user na para sa bucket na ito.
 *
 * DIREKTA SA S3 ANG UPLOAD: ang admin ay gumagawa lang ng panandaliang
 * "presigned" na link, at ang browser mismo ang nagpapadala ng file sa S3.
 * Hindi dumadaan sa server ang video (may 4.5 MB na limit ang Vercel), at
 * kailangan ng CORS sa bucket para payagan ito ng browser.
 *
 * Mga setting: AWS_REGION, AWS_S3_BUCKET, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY
 * (.env.local, at sa Vercel).
 */

const REGION = process.env.AWS_REGION?.trim() || "ap-southeast-1";
const BUCKET = process.env.AWS_S3_BUCKET?.trim() || "camsur-uptowngolf-media";
export const MEDIA_BASE = `https://${BUCKET}.s3.${REGION}.amazonaws.com`;

const cache = globalThis as unknown as { __adminS3?: S3Client };

function client(): S3Client {
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY?.trim();
  if (!accessKeyId || !secretAccessKey) throw new Error("[s3] Walang AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY.");
  return (cache.__adminS3 ??= new S3Client({ region: REGION, credentials: { accessKeyId, secretAccessKey } }));
}

export const publicUrl = (key: string) => `${MEDIA_BASE}/${key.split("/").map(encodeURIComponent).join("/")}`;

/** Ligtas na pangalan ng file: maliliit na titik, numero at gitling lang. */
function slug(name: string) {
  return (
    name
      .replace(/\.[^.]+$/, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "file"
  );
}

/**
 * Link na magagamit ng browser para mag-PUT ng isang file sa loob ng 30 minuto.
 * Sa ilalim ng `folder/` ang susi, may petsa at random na dulo para hindi
 * kailanman mapalitan ang dating file (at hindi maapektuhan ang cache).
 */
export async function uploadUrl(folder: string, filename: string, contentType: string, extension: string) {
  const stamp = new Date().toISOString().slice(0, 10);
  const key = `${folder}/${stamp}-${slug(filename)}-${randomBytes(4).toString("hex")}.${extension}`;
  const url = await getSignedUrl(
    client(),
    new PutObjectCommand({ Bucket: BUCKET, Key: key, ContentType: contentType, CacheControl: "public, max-age=31536000, immutable" }),
    { expiresIn: 30 * 60 },
  );
  return { key, uploadUrl: url, publicUrl: publicUrl(key) };
}

/** Laki ng file sa S3 (bytes), o `null` kapag wala. */
export async function objectSize(key: string): Promise<number | null> {
  try {
    const head = await client().send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }));
    return head.ContentLength ?? 0;
  } catch {
    return null;
  }
}

export async function deleteObject(key: string): Promise<void> {
  await client().send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
}
