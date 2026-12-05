# Demo script, 75 seconds (live, and the same path for the recorded backup)

For the Wednesday 2 December presentation (slide 5, live demonstration). Rules from `docs/presentation/COURSE_PRESENTATION_REQUIREMENTS.md`: no terminal, bash, PowerShell or kubectl on screen; everything is driven from the web app and the browser; a live demo is required and a recording is only a backup. The speaker is Nabeegh. The two demo accounts are named below and never written out with their passwords: the admin account `admin@contentcollab.app` (owner of the seeded document, allowed into the operations panel) and the reviewer account `reviewer@contentcollab.app` (commenter, refused by the operations panel).

What each step does was checked against the live site on 23 November 2026 through the API and the live URLs: 17 of 18 checks passed in the run, and the one failure (4b) was a wrong field name in the check itself; the same snapshot read again passes: `docs/evidence/2026-11-23-cloud-test.txt`. The clicks themselves have not been tried in a browser by this script; the first rehearsal does that. A second pass on the evening of 23 November, again through the API and Socket.IO only, passed 20 of 20 checks after the missing "Design review draft" was seeded (`docs/evidence/2026-11-23-rehearsal.txt`).

## Set up before the slot (not part of the 75 seconds)

0. Once the pull request for #174 is merged, run the preflight on the presenting laptop, an hour before the slot and again after the last practice restart. It checks the pods, the autoscaler, the HTTPS address, the two accounts, the operations panel's access rules, the two documents and the file download from Spaces, and it creates a missing account or document; it stops at the first failure with one line that starts `FAIL:`. In Windows PowerShell, one line each:

```
$env:KUBE_CONTEXT = "do-nyc3-contentcollab"
$env:DEMO_ADMIN_PASSWORD = [System.Net.NetworkCredential]::new("", (Read-Host "Admin password" -AsSecureString)).Password
$env:DEMO_REVIEWER_PASSWORD = [System.Net.NetworkCredential]::new("", (Read-Host "Reviewer password" -AsSecureString)).Password
& "C:\Program Files\Git\bin\bash.exe" scripts\demo-preflight.sh
```

   It ends with `preflight passed`. It needs `kubectl` and `jq` on the path and prints the address of each document. It does not post the comment of step 2 and does not restart anything. A run on 23 November found that the draft of step 3 had never been created; the script now creates it (D34).
1. Two browser windows side by side on the presenting laptop, each half the screen, display mirrored. Left window: signed out, on `https://contentcollab.app/`. Right window: signed in as the reviewer, on the seeded document's version page (the address is in the local demo notes), showing "Comments".
2. In the left window, sign in as the admin once, post one comment on the seeded document ("Reviewed the architecture section"), and sign out again. The seeded document starts with no comments, and the restart step is only convincing if something is there to survive it.
3. Upload a small text file titled "Design review draft" as the admin, and do not share it. The share step needs one document the reviewer cannot see yet. If the reviewer can see it, remove that share before the slot. The preflight (step 0) does both: it uploads the file if it is missing and removes the reviewer's share if there is one.
4. Chrome has the admin's saved login for the sign-in page, and Grafana's admin login saved for `https://contentcollab.app/grafana/`, so no password is typed on stage. The Grafana sign-in is done once in Chrome ahead of time.
   Put a small text file `demo-notes.txt` on the desktop for the upload at 0:05. Each upload stays in the admin's list, so delete the uploaded copies after a rehearsal (the owner may delete a document through the API).
5. One practice restart of the database pod five minutes before the slot, so the pod and its image are warm; reload the right window afterwards. The pause was 13 seconds on the second run on 23 November, and the first run's first answer came only at 62 seconds (cause not proven); plan for up to a minute.
6. Do not merge or deploy in the 20 minutes before the slot: a deploy replaces the API pods.

## The path

Version under test: the code of tag `demo-2026-11-28` (commit f2ea581), which has the Grafana dashboard inside the Operations page (D37, #179), the drop of several files with its toast (D40) and the version diff (D39). Rules for this path: nothing leaves the app (Grafana is the frame under the cards, never a new tab), no terminal on screen, and it shows every part the course asks for (containers, PostgreSQL with persistent storage, orchestration, monitoring) plus two advanced features: sharing with roles and live comments through Redis.

Live check of 28 November (`docs/evidence/2026-11-28-demo-path.txt`): 14 of 14 steps passed in two runs, 81 seconds apart (start to start), through the live API, Socket.IO and one scripted Chrome run. The browser run covers sign-in, Operations, the embedded Grafana frame, the restart from the action bar, the pod age and the comment after the restart; the upload, download, share and live comment were checked through the API behind them. The clicks of the upload, the download and the Share form have not been run in a browser by that check; the first rehearsal on the presenting laptop does that.

Each line is one click or one short action. Times are seconds from the start and add up to 75; "Measured" is what the machine took on 28 November.

| Time | Page | Do | The screen shows | Say | Measured |
|---|---|---|---|---|---|
| 0:00 | Sign in | Click the Email field, pick the saved admin login, click "Sign in" | The Documents page, "Signed in as Admin", the seeded document and "Design review draft" in the list | "I sign in as the admin, through the Gateway." | Sign-in 1.4 s |
| 0:05 | Documents | Drag the prepared file `demo-notes.txt` from the desktop onto the drop area ("Drop files here to upload") | A line "Uploaded demo-notes.txt" and the toast "1 file uploaded." | "Upload: the file goes to object storage, its record to PostgreSQL." | Upload 0.2 s (API) |
| 0:10 | Documents | Click "Operations" in the top bar | The Operations page: health summary, then the bar (Restart the database pod, Restart an API pod, Open Grafana for the details), then Containers (8 pods on 2 nodes), Recent events, Autoscaler, Storage | "We watch the cluster from here, no terminal. Eight pods, two nodes, a disk for the database." | Cards in 1.0 s |
| 0:16 | Operations | Click "Restart the database pod" in the bar | The question "Restart the database pod?" with Cancel and Restart | "Now I stop the database on purpose." | instant |
| 0:19 | Operations | Click "Restart" | "Kubernetes is stopping pod postgres-0. A new one will start: watch the events below." The cards may freeze until the database is back | "Kubernetes starts a new database pod on the same disk." | Message 0.5 s after the click |
| 0:22 | Operations | Scroll down to the "Grafana dashboard" section | The ContentCollab dashboard inside the page: request rate, 5xx share, p95 latency, API replicas, node memory | "Grafana, a separate pod, keeps showing request rate, errors and latency while the database restarts." | First chart 1.3 to 2.7 s after opening Operations |
| 0:40 | Operations | Scroll back to the cards (Home key) and wait a second | The postgres row is Running with an age of seconds, and Recent events lists the new pod. If the banner "The data on screen is older than 15 seconds" shows, the database is still coming back | "The new pod is running; its age is seconds." | Site back 12 s and 20 s after the click; pod age 14 to 23 s then |
| 0:46 | Documents | Click "Documents", "Open" on the seeded document, then "Download" on its version | The document page with the comment posted before the slot still listed, and the file saved | "The comment and the file are still here: the data lived on the volume and in object storage, not in the pod." | Page and file 0.6 to 0.7 s; download alone 0.1 to 0.2 s |
| 0:54 | Documents | Click "Back to documents", "Share" on the "Design review draft" row, type `reviewer@contentcollab.app`, choose "commenter", click "Share" | "Shared with reviewer@contentcollab.app as commenter." | "Sharing and roles, our security feature: the API enforces them, a viewer cannot comment, a commenter can." | Whole share step 0.3 to 0.4 s |
| 1:06 | Documents | Click "Open" on the seeded document, click the comment box, type "Approved", click "Add comment" | In the right window, without a reload, the new comment appears | "Live comments, our real-time feature. The right window is another user, maybe on the other API pod; the comment arrives through Redis." | Event 57 and 58 ms after the post |

Ends at 1:15. The slack is in the restart pause: the site was back 12 and 20 s after the click, and the step at 0:46 needs it back. The first run on 23 November took 62 s (cause not proven); if the pause is longer than the Grafana minute, say so plainly ("the app pauses while the database pod comes back, up to a minute") and stay on Grafana a few seconds longer.

Grafana's sign-in: in a browser without a Grafana session the frame shows Grafana's sign-in page (seen on 28 November). Chrome on the laptop keeps the admin login, entered once at `https://contentcollab.app/grafana/`; it is lost whenever the Grafana pod restarts, so sign in again before the slot.

## Backup recording list (what does not fit the 75 seconds)

These are recorded once, on the same laptop, and played only if a question asks for them or a live part fails:

1. "Restart an API pod": the other pod keeps serving (D31).
2. Drop of several files at once and the toast (D40; `docs/evidence/2026-11-25-upload-toast.txt`).
3. The line diff of two versions from the DigitalOcean Function, with the in-API fallback (D39).
4. The autoscaler under load and the load test results (`docs/evidence/2026-11-25-load-hpa.txt`).
5. The backup to Spaces and the restore check (`docs/evidence/2026-11-25-backup-restore.txt`).
6. Active sessions card (D38) and the job queue card.

## Why this order

The restart is the only step with dead time, so Grafana sits inside it. The team's first order put Grafana after the recovery; this script moves it before, so no seconds are spent waiting.

## What can go wrong, and the answer

- The share shows "already shared": the reviewer already had the document. Use a different untouched document, or remove the share.
- The Grafana frame shows Grafana's sign-in page (Chrome's saved login was not set, or Grafana's pod restarted): click "Open Grafana for the details" in the bar, which opens Grafana in a tab, or skip the Grafana line.
- Grafana asks for a login in that tab: Chrome's saved login was not set. Skip the Grafana line, stay on the Charts section of Operations, and keep the sentence about request rate and latency for the charts there.
- The comment does not appear in the right window: the right window lost its connection. Reload it, then post again.
- The restart button is greyed: another drill ran less than a minute ago ("Next drill allowed in ... s").

## Optional: the job queue card

Once the pull request for #30 is merged and deployed, the Operations page has a "Job queue" card (jobs waiting for the worker). It reads 0 almost always, because nothing in the API enqueues jobs yet, so it adds nothing to the 75 seconds; leave it out of the script and use it only to answer "where do background jobs show up".

## The recorded backup

The same path, recorded once on the same laptop at 1920x1080 as an MP4, played in VLC, muted. It stays open on the laptop and is played only if the network or the site fails; the talk narrates it while it plays, as the course allows for short clips that back up a network-dependent part. The recording is made after a rehearsal that follows this table without a miss.
