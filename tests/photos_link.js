// BUG-0005: with --photos-url, Cloud's page hands its Photos tab to fMily Photos, a picture gets "Open in Photos", and
// #/folder/<id> (fMily Photos' "Show in Cloud") opens that folder. Without --photos-url the Photos tab stays Cloud's own.
//
//   node tests/photos_link.js      # PORT=8961 (and 8962), CHROMIUM=/path/to/chrome; Playwright from npm install (or NODE_PATH)
//
// Starts server.py twice on throwaway data directories (with and without --photos-url) and a stand-in fMily Photos. Exit 0 = pass.
const { chromium } = require("playwright");
const { spawn, spawnSync } = require("child_process");
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");

const PORT = Number(process.env.PORT || 8961);       // not 8791-8792: other fMily apps listen there
const SERVER = path.join(__dirname, "..", "server.py");
const failures = [];
const check = (ok, what, extra) => { if (!ok) failures.push(what); console.log((ok ? "ok   " : "FAIL ") + what + (extra !== undefined && !ok ? "  [" + JSON.stringify(extra) + "]" : "")); };
const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000" +
  "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082", "hex");

function cloud(port, extra) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "family-cloud-link-"));
  const add = spawnSync("python3", [SERVER, "--data-dir", data, "add-user", "pia", "--name", "Pia", "--password-stdin"], { input: "correct horse\n" });
  if (add.status !== 0) throw new Error("add-user: " + add.stderr);
  const proc = spawn("python3", [SERVER, "--data-dir", data, "serve", "--port", String(port), ...extra], { stdio: ["ignore", "ignore", "pipe"] });
  return { proc, data, base: `http://127.0.0.1:${port}/` };
}
async function up(url) {
  for (let k = 0; k < 100; k++) {
    try { await new Promise((ok, no) => http.get(url, (r) => { r.resume(); ok(); }).on("error", no)); return; } catch (e) { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error("did not start: " + url);
}
async function signIn(page, base, hash) {
  await page.goto(base + (hash || ""));
  await page.fill("#login-form input[name=username]", "pia");
  await page.fill("#login-form input[name=password]", "correct horse");
  await page.click("#login-form button[type=submit]");
  await page.waitForSelector("#app:not([hidden])");
}
const api = (page, method, url, body, raw) => page.evaluate(async ([method, url, body, raw]) => {
  const h = { "X-Requested-With": "family-cloud" };
  if (!raw) h["Content-Type"] = "application/json"; else h["Content-Type"] = "application/octet-stream";
  const r = await fetch(url, { method, headers: h, body: raw ? new Uint8Array(raw) : body === undefined ? undefined : JSON.stringify(body) });
  return r.json();
}, [method, url, body, raw]);

(async () => {
  // a stand-in fMily Photos: every page says where it was asked for
  const photos = http.createServer((req, res) => { res.writeHead(200, { "Content-Type": "text/html" }); res.end("<!doctype html><title>fMily Photos stand-in</title><p id=at>" + req.url); });
  await new Promise((r) => photos.listen(0, "127.0.0.1", r));
  const PHOTOS = `http://127.0.0.1:${photos.address().port}/`;
  const a = cloud(PORT, ["--photos-url", PHOTOS]);
  const b = cloud(PORT + 1, []);
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || process.env.PW_CHROME || undefined });
  try {
    await Promise.all([up(a.base), up(b.base)]);
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await signIn(page, a.base);
    const folder = await api(page, "POST", "/api/folder", { parent: null, name: "Holidays" });
    const start = await api(page, "POST", "/api/upload/start", { parent: folder.id, name: "beach.png", size: PNG.length });
    await api(page, "PUT", `/api/upload/${start.id}?offset=0`, null, [...PNG]);
    const item = await api(page, "POST", `/api/upload/${start.id}/finish`, {});
    check(!!(item && item.id), "a picture uploaded into a folder", item);

    // #/folder/<id>: Show in Cloud
    await page.goto("about:blank");
    await page.goto(a.base + "#/folder/" + folder.id);
    await page.waitForSelector("#list li:has-text('beach.png')");
    check((await page.textContent("#app")).includes("Holidays"), "#/folder/<id> opens that folder");
    check(!/#\/folder/.test(page.url()), "and the link is not left in the address", page.url());

    // a picture's actions: Open in Photos
    await page.click("#list li:has-text('beach.png') button.more");
    const sheet = await page.textContent("#sheet");
    check(sheet.includes("Open in Photos"), "a picture's actions have Open in Photos", sheet);
    await Promise.all([page.waitForURL(PHOTOS + "**"), page.click("#sheet button:has-text('Open in Photos')")]);
    check(page.url() === PHOTOS + "#/photo/" + item.id, "Open in Photos opens fMily Photos at that picture", page.url());

    // the Photos tab opens fMily Photos
    await page.goto(a.base);
    await page.waitForSelector("#app:not([hidden])");
    await Promise.all([page.waitForURL(PHOTOS + "**"), page.click("#tabs button[data-tab=photos]")]);
    check(page.url() === PHOTOS, "the Photos tab opens fMily Photos", page.url());
    check(errors.length === 0, "no script errors", errors);

    // without --photos-url: Cloud's own Photos, no Open in Photos
    const page2 = await browser.newPage();
    await signIn(page2, b.base);
    await page2.click("#tabs button[data-tab=photos]");
    await page2.waitForSelector("#tabs button[data-tab=photos].on");                 // Cloud's own (empty) Photos view
    check(await page2.isVisible("#upload-photos"), "and shows Cloud's own Photos view");
    check(page2.url().startsWith(b.base), "without --photos-url the Photos tab stays in Cloud", page2.url());
  } catch (e) {
    failures.push("stopped");
    console.log("FAIL the run stopped: " + e.message.split("\n")[0]);
  } finally {
    await browser.close();
    for (const s of [a, b]) { s.proc.kill(); fs.rmSync(s.data, { recursive: true, force: true }); }
    photos.close();
  }
  console.log(failures.length ? `${failures.length} FAIL` : "all ok");
  process.exit(failures.length ? 1 : 0);
})();
