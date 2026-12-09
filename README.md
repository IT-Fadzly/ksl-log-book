# KSL · IT Service Request Form

A futuristic, phone-first replacement for the paper/Forms service-request sheet.
Plain HTML + CSS + JavaScript with Tailwind — no build step, no framework, no npm.

```
index.html                 the request form + "my requests" (no sign-in)
it.html                    IT Desk: the work queue (Google sign-in, IT staff)
admin.html                 admin console: dashboard, edit/delete, staff list, alerts
assets/js/store.js         the data layer: every page talks to Firebase through it
assets/js/app.js           form, signature pad, my requests
assets/js/it.js            queue, Start / Hold / Resume / Finish
assets/js/admin.js         dashboard, edit, delete, appearance, staff, alerts
firestore.rules            who may do what — paste into the Firebase console
firebase-config.js         public Firebase web config
firebase-messaging-sw.js   push worker for new-request alerts
apps-script/Code.gs        push alerts + the one-time import from the old Google Sheet
```

## Where the data lives

Everything is in **Firebase Firestore** (free Spark plan). The old Google Sheet
is no longer used; `apps-script/Code.gs` copies it across once with
`migrateToFirestore()` and then only sends push alerts.

| Who | Sign-in | Can |
|---|---|---|
| Anyone with the link | none | file a request; follow the requests filed from *their own phone* for 60 days |
| IT staff | Google, once per phone | see every job; Start / Hold / Resume / Finish |
| Admin | Google, once per phone | all of that, plus edit, delete, the logo/name, and the staff list |

The rules in `firestore.rules` enforce this on Google's side, so nobody can get
round it from the browser. The staff list is edited on the Admin page.

### One-time setup

1. **Firestore** — Firebase console → *Build → Firestore Database → Create database*, location `asia-southeast1 (Singapore)`, *production mode*.
2. **Rules** — *Firestore Database → Rules*: paste all of `firestore.rules`, **Publish**.
3. **Google sign-in** — *Build → Authentication → Get started → Sign-in method → Google → Enable*. Under *Settings → Authorized domains* add the site's domain (e.g. `it-fadzly.github.io`).
4. **Import the sheet** — in the sheet's Apps Script, paste the new `Code.gs`, type your Google email into `FIRST_ADMIN`, save, choose `migrateToFirestore` and **Run**. It is safe to run again; jobs already copied are skipped.
5. **Alerts** — *Deploy → Manage deployments → Edit → New version → Deploy* (same URL).
6. Publish the website, sign in on the Admin page, and add your IT staff under **Staff access**.


## What it does

| | |
|---|---|
| **New Entry** | Ticket number from the database, one-tap "Now" timestamp, name + department, category chips, priority, request text, optional camera photo (auto-downscaled), and a signature pad. |
| **My requests** | The requests filed from this phone, updating live as IT starts, holds and finishes them. |
| **IT Desk** | The queue: Waiting / Running / On hold / Finished, with Start, Hold, Resume, Finish and a closing note. Each job shows the date and time of every step. |
| **Admin** | Stat tiles and charts, search and filters by period, edit and delete, CSV export, logo and name, staff list, and push alerts. |

Also: dark/light theme, English/Bahasa Melayu toggle, haptics, install-to-home-screen, and a print stylesheet.

## Running it

Host the folder anywhere static (GitHub Pages, Netlify, Cloudflare Pages) and
open it on the phone, then **Add to Home Screen**. Google sign-in only works on
a domain listed under *Authentication → Settings → Authorized domains*.

## Admin on the phone, with notifications

Open `admin.html` on the phone and install it — Chrome on Android shows an **Install** button in the Notifications panel; on iPhone use Share → **Add to Home Screen**. The only service worker is `firebase-messaging-sw.js`, which receives pushes and has no fetch handler, so nothing is ever cached.

New requests are pushed to admin phones with **Firebase Cloud Messaging**. One-time setup:

1. [Firebase console](https://console.firebase.google.com) → **Add project** (Analytics can be off).
2. Project settings → General → **Add app → Web**. Copy the `firebaseConfig` values into `firebase-config.js`.
3. Project settings → **Cloud Messaging** → Web Push certificates → **Generate key pair**. Put that key in `FIREBASE_VAPID_KEY` in the same file. Both are public; commit and deploy the site.
4. Project settings → **Service accounts** → **Generate new private key**. In Apps Script → Project Settings → **Script properties**, add `FCM_SERVICE_ACCOUNT` with the whole JSON file as its value. This is the private half — it never goes in the repo. The same key lets the script read Firestore (to check who is staff, and to read a new job before ringing).
5. Run `setup` in Apps Script; it should log `Firebase ready: project …`. Deploy a new version.
6. On each admin phone press **Turn on for this phone**, then **Send test**.

Only brand-new entries ring — a re-sent or edited entry does not — and High/Critical requests are sent as urgent. Tokens of phones that uninstall or block alerts are dropped automatically. iPhone needs iOS 16.4+ and the page opened from the Home Screen.

## Notes

* Tailwind comes from the CDN (`cdn.tailwindcss.com`), which is ideal for a drop-in file like this. For a production deployment you can swap it for a built `tailwind.css` to cut the runtime compile and work without internet on first load.
* Chart colours are not decorative: the categorical set (`--c-blue`, `--c-orange`, `--c-aqua`, `--c-yellow`, `--c-red` in `style.css`) was validated for colour-vision separation and contrast against both the dark `#0e1424` and light `#f4f6fb` surfaces. Light mode's yellow/aqua sit below 3:1, which is why every bar carries a visible value label and the dashboard also has a text table. Re-validate if you change them.
* Photos are downscaled to at most ~45 KB and signatures are cropped PNGs, kept in `media/` apart from the jobs so lists stay fast. At about 10 jobs a day that is roughly 120 MB a year of the free 1 GB.
* The Admin page's **Export CSV** gives a spreadsheet of whatever the filters show, timeline included.
