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

### BUG-0005 - Cloud's Photos tab is a second, simpler photo app beside fMily Photos, and neither links to the other
- Severity: S3          - Status: fixing (branch `feature/BUG-0005-photos-in-fmily-photos`, not merged, not live)
- Opened: 2026-12-12 06:15Z. The owner's words, after the new fMily Photos (family-OS/BUG-0008) went live: "Integrate it with cloud"; his answer to the question how: "Cloud's tab opens Photos (Recommended)": Cloud's Photos tab sends you to fMily Photos, so the family has one Photos; Photos gets Show in Cloud and Open Cloud links, and Cloud's file view gets Open in Photos.
- Existing-work check (PF-7), 2026-12-12 about 06:14Z: open pull requests: only #5 (`feature/BUG-0004-swipe-viewer`, Cloud's own viewer and Photos grid); no branch or register entry names fMily Photos. Highest number on main and every branch: BUG-0004. This branch starts from `main` `1157fe1`, not from #5, and does not touch the viewer.
- Evidence: `static/app.js` (`main` `1157fe1`): the Photos tab runs `loadPhotos()`, Cloud's own grid; no link to fMily Photos anywhere. `/api/photos` items (`Store.describe`) carry no folder, so another app cannot say where a photo is. The page reads no address from the URL, so no link can open a folder.
- Verify: `node tests/photos_link.js` on main's page stops at "#/folder/<id> opens that folder"; `python3 -m unittest test_cloud.PhotosLink` on main: `TypeError: make_server() got an unexpected keyword argument 'photos_url'`.
- Fix: `--photos-url` (`https://host:port/` or `:port` on the host the page came from; nothing else is taken): `/api/me` hands it to the page; the Photos tab opens fMily Photos (at the top window when Cloud is framed); a picture's actions get "Open in Photos" (`#/photo/<id>`); `#/folder/<id>` opens that folder and is taken out of the address; `/api/photos` items carry `parent`. Without `--photos-url` nothing changes.
- Check:
  - `test_cloud.PhotosLink` (4 tests): red 2026-12-12 06:16:49Z at `3771ec1` (`TypeError: make_server() got an unexpected keyword argument 'photos_url'`, 3 errors); the parent test alone red 06:18:18Z (`KeyError: 'parent'`, the server without that field); green from `4862916`.
  - `tests/browser/photos_link.js` (Playwright, ports 8961-8962): red 06:24:34Z on main's `static/app.js` (stopped at "#/folder/<id> opens that folder"); green at `4862916`.
- Done:
  - Three runs at `d9fc15e` (with family-OS `01b32fc`), `bash ~/logs/fos8/gate-links.sh <n>` with a throwaway HOME and TMPDIR, queued by `when-free.sh`, 2026-12-12 09:46:14Z, 09:48:56Z, 09:51:36Z: `test_cloud` Ran 40 OK, `test_photos` Ran 4 OK, `test_sso` Ran 12 OK, `test_not_shared` Ran 5 OK, `test_downloads` Ran 5 OK, `tests/smoke.js` 29 ok 0 FAIL, `tests/photos_link.js` all ok; strays none; in each run.
  - Not verified: a real iPhone; Cloud framed inside fMily Play (the tab opens Photos in the top window; not tried); merging beside #5 (both add a register entry after BUG-0003, so a splice).
  - Review: none yet (the author does not review this). Not live.
