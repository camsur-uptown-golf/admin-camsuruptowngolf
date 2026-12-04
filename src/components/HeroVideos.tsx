"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useDashboard } from "./DashboardProvider";
import Topbar from "./Topbar";
import { EmptyState } from "./ui";
import type { HeroVideo } from "@/lib/hero-videos";

const size = (bytes: number | null) => (bytes == null ? "" : bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`);
const day = (iso: string) => new Date(iso).toLocaleDateString("en-PH", { day: "numeric", month: "short", year: "numeric" });

/**
 * Ina-upload ang isang file nang DIREKTA sa S3 gamit ang presigned na link
 * (XHR, para may progress). Ibinabalik ang susi sa S3.
 */
async function uploadToS3(file: File, kind: "video" | "poster", onProgress: (fraction: number) => void): Promise<string> {
  const response = await fetch("/api/hero-videos/upload-url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, filename: file.name, contentType: file.type }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Couldn't start the upload.");

  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", body.uploadUrl);
    /* Dapat kapareho ng nasa link (kasama sa pirma). */
    xhr.setRequestHeader("Content-Type", file.type);
    xhr.setRequestHeader("Cache-Control", "public, max-age=31536000, immutable");
    xhr.upload.onprogress = (event) => event.lengthComputable && onProgress(event.loaded / event.total);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`S3 said ${xhr.status}.`)));
    xhr.onerror = () => reject(new Error("The upload was blocked. Check the bucket’s CORS settings or your connection."));
    xhr.send(file);
  });
  return body.key as string;
}

/** Hero video ng homepage: mag-upload sa S3, piliin ang ipapakita, palitan ang pangalan, burahin. */
export default function HeroVideos() {
  const { showToast } = useDashboard();
  const [videos, setVideos] = useState<HeroVideo[] | null>(null);

  const load = useCallback(async () => {
    const response = await fetch("/api/hero-videos", { cache: "no-store" });
    if (response.ok) setVideos((await response.json()).videos);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function patch(video: HeroVideo, change: { active: true } | { title: string }, done: string) {
    const response = await fetch(`/api/hero-videos/${video.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(change),
    });
    const body = await response.json().catch(() => ({}));
    showToast(response.ok ? done : body.error || "Couldn't save.", response.ok ? "" : "error");
    load();
  }

  function rename(video: HeroVideo) {
    const title = prompt("New name for this video", video.title)?.trim();
    if (title && title !== video.title) patch(video, { title }, "Renamed.");
  }

  async function remove(video: HeroVideo) {
    if (!confirm(`Delete “${video.title}”? Its files will be removed from S3 too.`)) return;
    const response = await fetch(`/api/hero-videos/${video.id}`, { method: "DELETE" });
    const body = await response.json().catch(() => ({}));
    showToast(response.ok ? "Deleted." : body.error || "Couldn't delete it.", response.ok ? "" : "error");
    load();
  }

  return (
    <>
      <Topbar title="Hero video" />
      <p className="content-lede">
        The video at the top of the website’s homepage. Upload a new one or choose which one is showing. The site picks up a change within a
        minute.
      </p>

      <div className="hero-grid">
        <section className="card">
          <div className="card-head">
            <h3>Upload a video</h3>
            <small>Stored in AWS S3</small>
          </div>
          <div className="card-body">
            <UploadForm onSaved={load} />
          </div>
        </section>

        <section className="card">
          <div className="card-head">
            <h3>Videos</h3>
            <small>{videos ? `${videos.length} ${videos.length === 1 ? "video" : "videos"}` : "Loading…"}</small>
          </div>
          <div className="card-body">
            {videos && videos.length === 0 ? <EmptyState title="No videos yet. The site shows its original video." small /> : null}
            <ul className="hero-list">
              {(videos ?? []).map((video) => (
                <li key={video.id} className={video.active ? "is-active" : undefined}>
                  <video src={video.desktopUrl} poster={video.posterUrl ?? undefined} muted playsInline controls preload="metadata" />
                  <div className="hero-meta">
                    <div className="hero-title">
                      <strong>{video.title}</strong>
                      {video.active ? <span className="pill confirmed">On the site</span> : null}
                      {video.builtin ? <span className="pill closed">Original</span> : null}
                    </div>
                    <small>
                      {[size(video.desktopSize), video.mobileUrl ? "phone version" : "same file on phones", video.hasScenes ? "hole labels" : null, day(video.createdAt)]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                    <div className="hero-actions">
                      {!video.active ? (
                        <button className="btn-ghost" onClick={() => patch(video, { active: true }, "Now showing on the site.")}>
                          Show on site
                        </button>
                      ) : null}
                      <button className="btn-ghost" onClick={() => rename(video)}>
                        Rename
                      </button>
                      {!video.active && !video.builtin ? (
                        <button className="btn-ghost danger" onClick={() => remove(video)}>
                          Delete
                        </button>
                      ) : null}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </div>
    </>
  );
}

function UploadForm({ onSaved }: { onSaved: () => void }) {
  const { showToast } = useDashboard();
  const [error, setError] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const desktop = data.get("desktop") as File | null;
    const mobile = data.get("mobile") as File | null;
    const poster = data.get("poster") as File | null;
    if (!desktop || desktop.size === 0) {
      setError("Choose a video to upload.");
      return;
    }
    setError("");
    const files = [desktop, mobile, poster].filter((file): file is File => !!file && file.size > 0);
    const total = files.reduce((sum, file) => sum + file.size, 0);
    let done = 0;
    const step = (file: File) => (fraction: number) => setProgress((done + fraction * file.size) / total);

    try {
      setStatus("Uploading the video…");
      const desktopKey = await uploadToS3(desktop, "video", step(desktop));
      done += desktop.size;
      let mobileKey: string | null = null;
      if (mobile && mobile.size > 0) {
        setStatus("Uploading the phone version…");
        mobileKey = await uploadToS3(mobile, "video", step(mobile));
        done += mobile.size;
      }
      let posterKey: string | null = null;
      if (poster && poster.size > 0) {
        setStatus("Uploading the poster…");
        posterKey = await uploadToS3(poster, "poster", step(poster));
      }
      setStatus("Saving…");
      setProgress(1);
      const response = await fetch("/api/hero-videos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: data.get("title"), desktopKey, mobileKey, posterKey, activate: data.get("activate") === "on" }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Couldn't save the video.");
      form.reset();
      onSaved();
      showToast(data.get("activate") === "on" ? "Uploaded · now showing on the site." : "Uploaded.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The upload failed.");
    } finally {
      setStatus(null);
      setProgress(0);
    }
  }

  const busy = status !== null;
  return (
    <form className="content-form hero-form" onSubmit={submit}>
      {error ? <p className="form-error">{error}</p> : null}
      <label className="field">
        <span>Name</span>
        <input name="title" required maxLength={80} placeholder="Course flyover · December 2026" disabled={busy} />
      </label>
      <label className="field">
        <span>Video (desktop)</span>
        <input type="file" name="desktop" accept="video/mp4,video/webm,video/quicktime" required disabled={busy} />
        <small className="hint">MP4 works everywhere. It is stored exactly as uploaded, with no re-compression.</small>
      </label>
      <label className="field">
        <span>Phone version (optional)</span>
        <input type="file" name="mobile" accept="video/mp4,video/webm,video/quicktime" disabled={busy} />
        <small className="hint">A smaller copy for phones. Without it, phones load the desktop file.</small>
      </label>
      <label className="field">
        <span>Poster image (optional)</span>
        <input type="file" name="poster" accept="image/jpeg,image/png,image/webp" disabled={busy} />
        <small className="hint">Shown while the video loads. Use the video’s first frame.</small>
      </label>
      <label className="content-notify">
        <input type="checkbox" name="activate" defaultChecked disabled={busy} /> Show it on the site right away
      </label>
      {busy ? (
        <div className="hero-progress" role="status">
          <div className="hero-bar">
            <span style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
          <small>
            {status} {Math.round(progress * 100)}%
          </small>
        </div>
      ) : null}
      <button className="btn-primary" disabled={busy}>
        {busy ? "Uploading…" : "Upload video"}
      </button>
    </form>
  );
}
