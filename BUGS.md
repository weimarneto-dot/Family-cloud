# Bug register: family-cloud

> The autosave hook (`.git/hooks/post-commit`), if installed, must carry the default-branch guard (BUG-0002). Without it a commit on a branch tracking `main` is published to `main`.

Every bug found in family-cloud, worked through the debugging protocol (`DEBUGGING.md` in the Downloader repository, D-1..D-10).
IDs (`BUG-####`) are per repository, count up, and are never reused. Entry format: see `DEBUGGING.md`.

### BUG-0001 - The suites fail with "the server's drive is full" when the temp directory has less than 5 GB free
- Severity: S3          - Status: closed
- Opened: 2026-10-15 (first scorecard run, Q1; recorded first in the Downloader register as its BUG-0009, moved here because the bug lives in this repo)
- Evidence: 2026-10-15 15:39, `python3 test_cloud.py` and `test_photos.py` at family-cloud `a00574e`: `FAILED (failures=4, errors=19)` and `failures=3`, `AssertionError: 507 != 201 : {'error': "The server's drive is full."}`. The server refuses an upload when the free space minus the 5 GB margin (`FAMILY_CLOUD_FREE_MARGIN_GB`, server.py `FREE_MARGIN`) is less than the file, and the temp directory had less than 5 GB free.
- Verify: `df -h /tmp`; `python3 -m unittest test_cloud` (before the fix: 23 of 36 fail with 507).
- Fix: the suites set `FAMILY_CLOUD_FREE_MARGIN_GB=0` for their own server (test_cloud.py and test_photos.py, before `import server`). The margin stays the real server's rule: the quota test still checks it through `cloud.FREE_MARGIN`.
- Check: `python3 -m unittest test_cloud` (36 tests OK) and `python3 -m unittest test_photos` (4 tests OK), with `/tmp` 3.6 GB free (below the 5 GB margin).
- Done: 2026-10-16 on bug/cloud-test-free-margin: test_cloud 36/36, test_photos 4/4. Not verified: a run with `/tmp` at 90% used (the register's own check); the real drive's margin is unchanged.

### BUG-0002 - The autosave hook could publish to a shared default branch (the trap behind the family-chat incident)
- Severity: S2          - Status: closed
- Opened: 2026-10-16 (the family-chat incident: an unreviewed commit reached main; family-chat BUG-0001)
- Evidence: `.git/hooks/post-commit` pushes HEAD to the current branch's upstream when `push.autosave=true`. A local `main` tracked `origin/main` here, so a commit on it would have been published. Reproduced in a scratch repo before the fix: remote main moved to the new commit.
- Verify: a scratch repo with `main` tracking a bare remote, `push.autosave true`, the hook copied in, one commit: before the guard, the remote's `main` moves.
- Fix: the hook refuses to push when the upstream branch is `main`, `master`, `HEAD`, `trunk` or `develop` (the case statement after `remote=`/`rbranch=`); the local `main` upstream is removed in this repo. The hook lives in `.git/hooks` and is not versioned: the copy in this repo is the one this entry describes.
- Check: the same scratch test: remote `main` stays at its first commit; a feature branch still autosaves to its own upstream.
- Done: 2026-10-16 on this machine. Not verified: the other machines that clone this repo (each needs the same hook).

### BUG-0003 - .gitignore covers the databases but not the server's data directories and runtime files (blobs/, thumbs/, uploads/, *.log, .env)
- Severity: S3          - Status: closed
- Opened: 2026-10-17 (the 2026-10-17 exposure scan of this repository; same class as family-home/BUG-0004, the tracked-log-files finding)   - Closed: 2026-10-21
- Evidence: the 2026-10-17 exposure scan (43 commits, 9 branches) verified that zero data files, logs, .env or key files were ever committed — but .gitignore covers only `*.db`, `*.db-wal`, `*.db-shm` and build caches. The server's runtime directories (`blobs/`, `thumbs/`, `uploads/`), `*.log` and `.env` are not ignored, so the data-dir convention is the only thing keeping a future `git add -A` from staging family files. Tracked equals published-to-the-remote (PROTOCOL.md Section 0, merged 9d145fc).
- Verify: before the fix, `git check-ignore -v blobs/x thumbs/y uploads/z run.log .env` prints nothing for any of the five.
- Fix: .gitignore extended with `blobs/`, `thumbs/`, `uploads/`, `*.log`, `.env` — defence in depth behind the Section 0 visibility clause, not a substitute for it.
- Check: `git check-ignore -v` returns a .gitignore line for each of the five; `python3 -m unittest test_cloud` still 36/36. (Not verified in this session's sandbox — no clone or test run there; the P50 should confirm.)
  2026-10-21, on the merged tree (a throwaway branch from `main` `9d145fc` with this branch merged): `git check-ignore -v` matched 5/5; `python3 -m unittest test_cloud`: `Ran 36 tests ... OK`. The P50 checkout: (not verified, no access from that session).
- Done: 2026-10-17 on branch `fix/gitignore-data-dirs-2026-10-17`. Merged to `main` 2026-10-21 by PR #2 (merge commit `914e8ff`), on the owner's instruction "Finish the organisation and do not let anything open"; the owner had not read the diff, so the merging session owns any drift (AGENTS.md, approval follows evidence).

### BUG-0004 - The viewer is not interactive like iPhone or Google Photos: no side-by-side sliding through a folder's files, and videos leave Cloud to play
- Severity: S3          - Status: open
- Opened: 2026-12-11 14:07Z (owner's words: "Make the interface of fMily cloud interactive like photos IPhone and google photos. Make it possible to slide side by side files and play media inside the cloud")
- Evidence: `static/app.js` at `main` 1157fe1: (1) `viewer()` steps only through the Photos tab (`viewList` is null for a file opened from My files, Shared or Search, so a folder's files cannot be slid through); (2) the swipe is a `touchend` jump: the picture does not follow the finger and there is no slide animation, no swipe-down to close, no pinch or double-tap zoom; (3) inside fMily (`framed`) a video is posted to the parent (`fmily: "play"`, commit 66ad45c) and opens in Play, not in Cloud.
- Verify: `node tests/viewer_ui.js` (Playwright, throwaway data directory and port): open a file from a folder, drag it sideways, the next file shows; drag down closes; a video plays inside the viewer when Cloud is inside a frame; double-tap zooms a photo. Red on `main`.
- Fix: the viewer becomes a slider of three slides (previous, current, next) over the list it was opened from (a folder, Shared, Search or Photos): the slide follows the finger or mouse (Pointer Events) and settles with an animation; swipe down closes; pinch, double-tap and wheel zoom a photo, and a zoomed photo pans instead of sliding; a tap hides the bars; a strip of thumbnails along the bottom jumps to a file. Photos and videos play in the slide (a video pauses when slid away); sound still goes to fMily's bar when Cloud is inside fMily, so there stays one sound player (owner rule: one player per kind); other files show a card with Open or Download. In the Photos grid, pinching changes how many tiles go across.
- Check: `node tests/viewer_ui.js` green; `node tests/smoke.js`, `python3 -m unittest test_cloud test_photos` unchanged, three runs.
- Red: 2026-12-11T14:10:10Z at main's app.js (test-only commit c1b41e9): viewer_ui.js exit 1, 5 checks FAIL (no slide track; inside a frame the video is posted to Play; a pinch leaves the grid at 3 across).
- Green (three runs, head 2956a20, 2026-12-11T14:18:47Z-14:22:18Z, `~/.cache/qc-cloud-0004-gate.sh`, throwaway HOME/TMPDIR `~/.cache/qc-cloud-0004-home`/`-tmp`, Chromium 1255, Playwright 1.63 via NODE_PATH): each run `viewer_ui exit=0 23 ok, 0 FAIL`, `smoke exit=0 29 ok, 0 FAIL`, `python exit=0 Ran 62 tests ... OK` (test_cloud, test_photos, test_downloads, test_not_shared, test_sso); strays after each run 0.
- Not verified: `tests/photos_ui.py` (Firefox Marionette + family-home's mari.py, not set up in this session; its plain TouchEvent swipe is kept working by design, not by a run); a real iPhone or Android (pinch, swipe and video were driven through Chromium's touch emulation only); HEIC and H.264 files (Playwright's Chromium has no H.264, the test video is WebM); the live Cloud (:8778) is untouched: not merged, not restarted.
- Ruling to ask: inside fMily a video now plays in Cloud instead of Play (reverses 66ad45c for video only; sound still goes to fMily's bar). The owner's "one player per kind" rule meets his 2026-12-11 words "play media inside the cloud"; the merge is his call.
