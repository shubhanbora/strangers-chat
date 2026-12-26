# Strangely — stranger text & video chat (v2)

Random chat site with accounts, gender filter, friends, history, reporting,
subscriptions and a separate admin site. Backend: your Firebase project
`omegle-1e1db` (already connected in `src/firebase.js`).
Design: liquid-glass, white + sky blue, iOS style. Left sidebar on desktop,
bottom nav (Chat / DMs / History / People / You) on mobile.
Do **not** use the "Omegle"/"Chitchat" name or logo — trademarks.

## Features
- **Landing page** → **Google login only** (no passwords)
- Profile: display name, @username, gender, 18+ DOB gate, interests,
  **profile picture free for everyone** (auto-resized, stored in Firestore)
- Random **text + video** matching (WebRTC peer-to-peer), Match-found screen,
  orange **SKIP**, blue **START**, emoji picker, GIF button
- **Premium (Plus ₹149 / Pro ₹299)**: Male/Female gender filter + **photo
  sharing in chat** — both enforced in Firestore rules, not just hidden in UI
- Add friend → People (requests) → DMs, chat History, report + block
  (spam / abuse / sexual-18+ / minor safety / scam)
- **Admin site separate**: users, reports, ban/unban, grant premium,
  chat metadata, payments
- Rules: nobody can make themselves admin/premium or unban themselves

## Safety decisions
- **Video is never recorded/stored** (peer-to-peer). Admin sees metadata and
  can review text/photo messages of a reported session.
- Before public launch: add a TURN server for video (STUN-only fails on some
  networks — see `ICE` in `src/App.jsx`), privacy policy + terms pages.

## One-time Firebase setup (console, ~5 min)
1. **Authentication → Sign-in method** → enable **Google** (only this is needed now)
2. **Firestore Database → Create database** (production mode, `asia-south1`)
3. **Authentication → Settings → Authorized domains** → add your domains
   (`*.web.app` is automatic; add `admin.yourdomain.com` later)

## Run / deploy
```bash
npm install
npm run dev          # local test: account A normal window + account B incognito
npm install -g firebase-tools && firebase login
npm run deploy       # builds + deploys Hosting and Firestore rules
```
Main site: `https://omegle-1e1db.web.app`
Admin right away: `https://omegle-1e1db.web.app/admin`

## Admin on its own subdomain (admin.yourdomain.com)
The same build auto-detects any host starting with `admin.` and shows only
the admin panel. To connect the subdomain:
1. Firebase Console → **Hosting → Add another site** (e.g. `omegle-admin`)
2. Deploy the same `dist` to it:
   `firebase deploy --only hosting:omegle-admin`
   (add a second hosting target in firebase.json, or deploy with
   `firebase hosting:channel:deploy` — simplest: `firebase target:apply hosting admin omegle-admin`
   then set `"target": "admin"` on a second hosting config)
3. In that site's Hosting settings → **Add custom domain** →
   `admin.yourdomain.com`, add the DNS records Firebase shows.
4. Add `admin.yourdomain.com` to Auth → Authorized domains.

## Make yourself admin
Sign up on the site → Firestore → `users` → your doc → set `role` to `admin`
→ open `/admin` (or the admin subdomain). Blocked for everyone else by rules.

## Payments (Razorpay)
Until connected, "Get Premium" saves a request; activate manually in
Admin → Payments (works with direct UPI). For automatic activation:
1. `.env` → `VITE_RAZORPAY_KEY_ID=rzp_live_xxxx`, redeploy
2. Firebase Blaze plan → `cd functions && npm install`
3. `firebase functions:secrets:set RAZORPAY_WEBHOOK_SECRET`
4. `firebase deploy --only functions`, add the URL as Razorpay webhook
   (`payment.captured`). Premium activates only via verified webhook.

## Data model
`users/{uid}` (profile, photo, role, plan, banned, blocked) ·
`queue/{uid}` · `sessions/{id}` + `messages` / ICE candidate subcollections ·
`friendRequests`, `friendships`, `directChats/{id}/messages` ·
`reports`, `payments`

## MVP limits
Client-side matching (fine for hundreds of users), self-declared gender,
no TURN server yet, GIF button opens emoji/stickers (connect Tenor/GIPHY API
for real GIFs), profile/chat photos stored as resized data-URLs in Firestore
(move to Firebase Storage at scale).

## SEO (done in code + what you must do after deploy)
Already in code: keyword title/description, canonical, Open Graph + Twitter
cards, JSON-LD (WebApplication + FAQ), robots.txt, sitemap.xml, PWA manifest,
favicon/OG image, and keyword-rich landing copy + FAQ targeting searches like
"stranger chat", "talk to strangers", "random chat app", "Omegle alternative".
Admin pages are noindex.

After deploying (this is what actually gets you ranked):
1. Google Search Console → add your site → submit `sitemap.xml`
2. Connect a short custom domain (e.g. strangely.chat) — update the canonical/
   OG/sitemap/robots URLs in index.html + public/ to that domain
3. Share the link (Instagram, YouTube, Reddit, Product Hunt) — backlinks and
   real users matter more than keywords; ranking takes weeks, not days
4. Never name the site "Omegle" or stuff that word everywhere — trademark
   takedown risk. "Omegle alternative" in honest comparison copy is the safe way.
