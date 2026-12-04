# Clubhouse Office — CamSur Uptown Golf Admin

This is where you see every tee time reserved through `/golf/book`, every
Villa Del Rey house booking, callback request, newsletter subscription, and
member sign-up. It requires a login — no page or API opens without one. It
runs on this computer and online (Vercel).

Next.js 16 (App Router) + TypeScript.

## Running it

```bash
npm install      # first time only
npm run dev
```

Then open <http://localhost:4000>. The first time you open it, you'll create
the first admin account.

Or in VS Code: **Run and Debug → "Admin dashboard"**.

## Structure

```
src/
  app/
    login/               ← sign in / first-time setup
    (dashboard)/         ← every page for signed-in admins
      page.tsx           ← Overview
      tee-times/ bookings/ callbacks/ newsletter/ members/
    api/                 ← login, setup, logout, data, [kind]/[id] (status)
  components/            ← Sidebar, Overview, ListView, Drawer, …
  lib/
    db.ts                ← Turso, or the local SQLite files
    site-db.ts           ← reads the site's data
    auth.ts              ← admin accounts and sessions
  proxy.ts               ← login required; blocks cross-site POST/PATCH
scripts/reset-password.ts
```

## Where the data comes from

One shared **Firebase Firestore** database for the website, mobile app, and
admin: project `camsur-uptown-golf-e6baf`, region Tokyo (`asia-northeast1`).
Collections keep the old table and column names (`tee_reservations`,
`created_at`, …) and records keep numeric ids (from `_counters`).

The admin finds its Firebase key in this order:

1. `FIRESTORE_EMULATOR_HOST` set → the local Firestore emulator, no key needed
2. `FIREBASE_SERVICE_ACCOUNT` → the service account JSON itself, or base64 of it
3. `firebase-service-account.json` in this folder (local; it is gitignored)

Admin accounts live in the `admins` collection, sessions in `admin_sessions`.
**Forgot your password?** Run `npm run reset-password` and type a new one. It
also shows your username.

## On Vercel

Under Project → Settings → Environment Variables, add `FIREBASE_SERVICE_ACCOUNT`
(paste the whole service account JSON). The session cookie is secure over
HTTPS. On first open, if Firestore has no admin yet, you'll see "Create the
first admin".

Requires Node.js 22.18 or later.
