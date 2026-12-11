// fMily Cloud's viewer, the way iPhone Photos and Google Photos work (BUG-0004): open a file from a folder and slide side by side
// through that folder's files; the picture follows the finger or the mouse; videos play inside Cloud (also inside fMily's frame);
// swipe down closes; double-tap and pinch zoom a photo, and a zoomed photo pans instead of sliding; a strip of thumbnails jumps;
// in the Photos grid a pinch changes how many tiles go across.
//
//   node tests/viewer_ui.js        # PORT=8788, CHROMIUM=/path/to/chrome; Playwright from the repository's node_modules or NODE_PATH
//
// Starts server.py on a throwaway data directory (removed at the end). Exit 0 = pass.
const { chromium } = require("playwright");
const { spawn, spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const PORT = Number(process.env.PORT || 8788);
const SERVER = path.join(__dirname, "..", "server.py");
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "cloud-viewer-"));
const base = `http://127.0.0.1:${PORT}/`;
const failures = [];
const check = (ok, what) => { if (!ok) failures.push(what); console.log((ok ? "ok   " : "FAIL ") + what); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function media(args, ext) {
  const out = path.join(DATA, "src." + ext);
  const r = spawnSync("ffmpeg", ["-v", "error", "-y", ...args, out]);
  if (r.status !== 0) throw new Error("ffmpeg failed: " + r.stderr);
  const b = fs.readFileSync(out); fs.unlinkSync(out); return b;
}

(async () => {
  const red = media(["-f", "lavfi", "-i", "color=c=red:s=320x240", "-frames:v", "1"], "png");
  const blue = media(["-f", "lavfi", "-i", "color=c=blue:s=320x240", "-frames:v", "1"], "png");
  const webm = media(["-f", "lavfi", "-i", "testsrc=s=160x120:r=10:d=4", "-c:v", "libvpx", "-b:v", "200k"], "webm");
  const r = spawnSync("python3", [SERVER, "--data-dir", DATA, "add-user", "anna", "--name", "Anna", "--password-stdin"], { input: "correct horse\n" });
  if (r.status !== 0) throw new Error("add-user failed: " + r.stderr);
  const env = { ...process.env, FAMILY_CLOUD_FREE_MARGIN_GB: "0" };
  const proc = spawn("python3", [SERVER, "--data-dir", DATA, "serve", "--port", String(PORT)], { stdio: ["ignore", "ignore", "ignore"], env });
  const stop = () => { try { proc.kill("SIGTERM"); } catch (e) { /* gone */ } };
  process.on("exit", stop);                                   // the server goes with this script, whatever ends it
  for (let i = 0; i < 80; i++) { try { await fetch(base); break; } catch (e) { await sleep(100); } }
  const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, serviceWorkers: "block" });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("dialog", (d) => d.accept());
    await page.goto(base);
    await page.fill("#login-form input[name=username]", "anna");
    await page.fill("#login-form input[name=password]", "correct horse");
    await page.click("#login-form button[type=submit]");
    await page.waitForSelector("#app:not([hidden])");

    // a folder "Trip" with two photos, a video and a text file, uploaded through the API in the page (the same cookie)
    await page.evaluate(async (files) => {
      const H = { "Content-Type": "application/json", "X-Requested-With": "family-cloud" };
      const post = async (u, b) => (await fetch(u, { method: "POST", headers: H, body: JSON.stringify(b), credentials: "same-origin" })).json();
      const folder = await post("/api/folder", { parent: null, name: "Trip" });
      let t = 1700000000;
      for (const f of files) {
        const bytes = Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0));
        const s = await post("/api/upload/start", { parent: folder.id, name: f.name, size: bytes.length, mime: f.mime, modified: t++ });
        await fetch("/api/upload/" + s.id + "?offset=0", { method: "PUT", body: bytes, credentials: "same-origin", headers: { "X-Requested-With": "family-cloud", "Content-Type": "application/octet-stream" } });
        await post("/api/upload/" + s.id + "/finish", {});
      }
    }, [
      { name: "a.png", mime: "image/png", b64: red.toString("base64") },
      { name: "b.png", mime: "image/png", b64: blue.toString("base64") },
      { name: "c.webm", mime: "video/webm", b64: webm.toString("base64") },
      { name: "d.txt", mime: "text/plain", b64: Buffer.from("notes").toString("base64") },
    ]);
    await page.evaluate(() => document.querySelector("#tabs button[data-tab=files]").click());
    await page.click("#list li:has-text('Trip')");
    await page.waitForSelector("#list li:has-text('a.png')");
    const names = await page.$$eval("#list li .name", (n) => n.map((x) => x.firstChild.textContent));
    const order = names.filter((n) => /^[abcd]\./.test(n));
    const at = (n) => order.indexOf(n);
    const name = () => page.textContent("#viewer-name");

    // 1. a photo opened from a folder: the next file is beside it, and dragging with the mouse slides to it
    const first = order[0];
    await page.click(`#list li:has-text('${first}')`);
    await page.waitForSelector("#viewer:not([hidden])");
    check(await page.$("#viewer-track") !== null, "the viewer is a track of slides side by side");
    // the list must not show through behind the picture: the viewer's backdrop is black and opaque
    const backdrop = await page.$eval("#viewer", (v) => { const b = getComputedStyle(v, "::before"); return [b.backgroundColor, b.opacity]; }).catch(() => []);
    check(backdrop[0] === "rgb(0, 0, 0)" && +backdrop[1] === 1, "the viewer's backdrop is black and opaque " + JSON.stringify(backdrop));
    const box = await page.locator("#viewer-body").boundingBox().catch(() => null);
    check(!!box, "the viewer has a stage the slides move in");
    if (box) {
      const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
      await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx - 60, cy, { steps: 4 });
      const mid = await page.$eval("#viewer-track", (t) => new DOMMatrix(getComputedStyle(t).transform).m41).catch(() => 0);
      check(mid < -20, "mid-drag the slide follows the mouse (" + Math.round(mid) + " px)");
      await page.mouse.move(cx - 220, cy, { steps: 6 }); await page.mouse.up();
      await sleep(500);
      check(await name() === order[1], "dragging left slides to the next file in the folder (" + order[1] + "), got " + await name());
      // 2. a touch swipe right goes back (Pointer Events from a finger, through CDP)
      const cdp = await context.newCDPSession(page);
      const touch = async (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
      await touch("touchStart", [[cx - 100, cy]]);
      for (let i = 1; i <= 6; i++) await touch("touchMove", [[cx - 100 + i * 40, cy]]);
      await touch("touchEnd", []);
      await sleep(500);
      check(await name() === first, "a finger swiping right slides back to " + first + ", got " + await name());

      // 3. double-tap zooms the photo; then a drag pans it and does not slide
      await page.mouse.dblclick(cx, cy);
      await sleep(350);
      const scale = await page.$eval("#viewer-track .slide.cur .zoom", (z) => new DOMMatrix(getComputedStyle(z).transform).a).catch(() => 1);
      check(scale > 1.5, "double-tap zooms the photo (scale " + scale + ")");
      await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx - 200, cy, { steps: 6 }); await page.mouse.up();
      await sleep(400);
      check(await name() === first, "a zoomed photo pans instead of sliding");
      await page.mouse.dblclick(cx, cy);
      await sleep(350);
      const back = await page.$eval("#viewer-track .slide.cur .zoom", (z) => new DOMMatrix(getComputedStyle(z).transform).a).catch(() => 0);
      check(Math.abs(back - 1) < 0.01, "double-tap again zooms back out");

      // 4. pinch with two fingers zooms
      await touch("touchStart", [[cx - 30, cy], [cx + 30, cy]]);
      for (let i = 1; i <= 6; i++) await touch("touchMove", [[cx - 30 - i * 15, cy], [cx + 30 + i * 15, cy]]);
      await touch("touchEnd", []);
      await sleep(200);
      const pinched = await page.$eval("#viewer-track .slide.cur .zoom", (z) => new DOMMatrix(getComputedStyle(z).transform).a).catch(() => 1);
      check(pinched > 1.5, "a two-finger pinch zooms the photo (scale " + pinched.toFixed(2) + ")");
      await page.mouse.dblclick(cx, cy); await sleep(350);

      // 5. the thumbnail strip jumps to a file; a video plays inside the slide
      check(await page.locator("#viewer-strip button").count() === 4, "a strip of thumbnails shows the folder's four files");
      await page.locator("#viewer-strip button").nth(at("c.webm")).click();
      await sleep(400);
      check(await name() === "c.webm", "a thumbnail in the strip jumps to that file");
      const playing = await page.waitForFunction(() => { const v = document.querySelector("#viewer-track .slide.cur video"); return v && v.currentTime > 0.2; }, null, { timeout: 6000 }).then(() => true, () => false);
      check(playing, "the video plays inside Cloud's viewer");
      // 6. sliding away pauses it; a file Cloud cannot show is a card with Download
      await page.keyboard.press(at("d.txt") > at("c.webm") ? "ArrowRight" : "ArrowLeft");
      await sleep(500);
      check(await name() === "d.txt", "the arrow key slides to the text file");
      const paused = await page.$$eval("#viewer-track video", (vs) => vs.every((v) => v.paused));
      check(paused, "the video stops when it is slid away");
      check(await page.$("#viewer-track .slide.cur .card a[download]") !== null, "a file Cloud cannot show is a card with Download");

      // 7. tap hides the bars; swipe down closes
      await page.keyboard.press("Home"); await sleep(400);
      await page.mouse.click(cx, cy); await sleep(400);
      check(await page.$eval("#viewer", (v) => v.classList.contains("bare")), "a tap on the photo hides the bars");
      await page.mouse.click(cx, cy); await sleep(400);
      await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx, cy + 260, { steps: 8 }); await page.mouse.up();
      await sleep(500);
      check(await page.$eval("#viewer", (v) => v.hidden), "swiping down closes the viewer");
    }

    // 8. inside fMily's frame (a same-origin page holding Cloud in an iframe) a video still plays in Cloud, not in Play
    await page.route(base + "frame-test.html", (route) => route.fulfill({ contentType: "text/html",
      body: "<!doctype html><body style='margin:0'><script>window.sent=[];addEventListener('message',e=>{if(e.data&&e.data.fmily)sent.push(e.data)})</script><iframe id=f src='/' style='width:390px;height:800px;border:0'></iframe>" }));
    await page.goto(base + "frame-test.html");
    const frame = await (await page.waitForSelector("#f")).contentFrame();
    await frame.waitForSelector("#app:not([hidden])");
    await frame.click("#list li:has-text('Trip')");
    await frame.click("#list li:has-text('c.webm')");
    const inFrame = await frame.waitForFunction(() => { const v = document.querySelector("#viewer-track .slide.cur video"); return v && v.currentTime > 0.2; }, null, { timeout: 6000 }).then(() => true, () => false);
    check(inFrame, "inside fMily's frame the video plays in Cloud");
    check((await page.evaluate(() => window.sent.filter((m) => m.fmily === "play").length)) === 0, "inside fMily's frame Cloud does not send the video to Play");

    // 9. Photos: the viewer steps through every photo; a pinch on the grid changes how many tiles go across
    await page.goto(base);
    await page.waitForSelector("#app:not([hidden])");
    await page.click("#tabs button[data-tab=photos]");
    await page.waitForSelector(".ptile");
    const cols = () => page.$eval(".pgrid", (g) => getComputedStyle(g).gridTemplateColumns.split(" ").length);
    const before = await cols();
    const g = await page.locator("#photos").boundingBox();
    const cdp2 = await context.newCDPSession(page);
    const t2 = async (type, pts) => cdp2.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
    const gx = g.x + g.width / 2, gy = g.y + 60;
    await t2("touchStart", [[gx - 120, gy], [gx + 120, gy]]);
    for (let i = 1; i <= 6; i++) await t2("touchMove", [[gx - 120 + i * 15, gy], [gx + 120 - i * 15, gy]]);
    await t2("touchEnd", []);
    await sleep(300);
    const after = await cols();
    check(after > before, "pinching in on the Photos grid puts more tiles across (" + before + " -> " + after + ")");
    await page.locator(".ptile").first().click();
    await page.waitForSelector("#viewer:not([hidden])");
    const p1 = await name();
    await page.keyboard.press("ArrowRight"); await sleep(450);
    check(await name() !== p1, "in Photos the viewer slides to the next picture");

    check(errors.length === 0, "no script errors on the page " + JSON.stringify(errors));
  } finally {
    await browser.close();
    stop();
    fs.rmSync(DATA, { recursive: true, force: true });
  }
  console.log(failures.length ? `\n${failures.length} check(s) failed` : "\nall checks passed");
  process.exit(failures.length ? 1 : 0);
})().catch((e) => { console.error(e); fs.rmSync(DATA, { recursive: true, force: true }); process.exit(2); });
