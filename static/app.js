"use strict";
// fMily Cloud web app. File and folder names from other people are put on the page with textContent or
// append(string), never as HTML.
const $ = (id) => document.getElementById(id);
const state = { me: null, tab: "files", folder: null, path: [], role: "owner", items: [], rootView: true };
const VIEWABLE = /^(image\/(jpeg|png|gif|webp)|video\/(mp4|webm|quicktime)|audio\/(mpeg|mp4|ogg|webm|wav|x-wav)|application\/pdf)$/;

function el(tag, props, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === "class") node.className = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (v === true) node.setAttribute(k, "");
    else if (v !== false && v !== null && v !== undefined) node.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) node.append(kid);
  return node;
}

async function api(path, body) {
  const opts = { credentials: "same-origin", headers: {} };
  if (body !== undefined) {
    opts.method = "POST";
    opts.headers = { "Content-Type": "application/json", "X-Requested-With": "family-cloud" };
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(path, opts);
  let data = null;
  try { data = await res.json(); } catch (e) { /* no body */ }
  if (res.status === 401 && path !== "/api/login") { showLogin(); throw new Error("Signed out"); }
  if (res.status === 403 && data && data.error === "not_member") { showNoAccess(data); throw new Error("not_member"); }
  if (!res.ok) { const err = new Error((data && data.error) || "Request failed (" + res.status + ")"); err.status = res.status; err.data = data; throw err; }
  return data;
}

function fmtSize(n) {
  if (n < 1024) return n + " B";
  const units = ["KB", "MB", "GB", "TB"];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < units.length - 1);
  return (n >= 100 ? n.toFixed(0) : n.toFixed(1)) + " " + units[i];
}
function fmtDate(ts) {
  return new Date(ts * 1000).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
}
let toastTimer = 0;
function toast(text) {
  const t = $("toast");
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 4500);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- sign in / out -------------------------------------------------------------------------

// A signed-in person who was not given this app (the admin chooses under People): the family's message and a way to sign out, never a login form (the same words as Forms, Mail, Photos and Writer).
function showNoAccess(data) {
  state.me = null;
  state.noAccess = true;
  $("app").hidden = true;
  const box = $("login");
  box.hidden = false;
  const h = document.createElement("h1"); h.textContent = "fMily Cloud is private";
  const p = document.createElement("p"); p.textContent = data.message || "";
  const b = document.createElement("button"); b.type = "button"; b.textContent = "Sign out";
  b.addEventListener("click", async () => { try { await api("/api/logout", {}); } catch (e) { /* signed out anyway */ } location.reload(); });
  box.replaceChildren(h, p, b);
}

function showLogin() {
  state.me = null;
  $("app").hidden = true;
  $("login").hidden = false;
}
$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = new FormData(e.target);
  $("login-error").textContent = "";
  try {
    await api("/api/login", { username: form.get("username"), password: form.get("password") });
    e.target.reset();
    await start();
  } catch (err) { $("login-error").textContent = err.message; }
});
$("sign-out").addEventListener("click", async () => {
  try { await api("/api/logout", {}); } catch (e) { /* already out */ }
  showLogin();
});

async function start() {
  state.me = await api("/api/me");
  $("login").hidden = true;
  $("app").hidden = false;
  $("me-name").textContent = state.me.display_name;
  Object.assign(state, { tab: "files", folder: null });
  $("search").value = "";
  paintMe();
  await load();
}

function paintMe() {
  const m = state.me;
  $("storage").textContent = fmtSize(m.used) + " used" + (m.quota ? " of " + fmtSize(m.quota) : " · " + fmtSize(m.disk_free) + " free on the drive");
  $("drive-warning").hidden = m.drive_ok;
}
async function refreshMe() { try { state.me = await api("/api/me"); paintMe(); } catch (e) { /* shown next time */ } }

// ---- browsing ------------------------------------------------------------------------------

async function load() {
  const q = $("search").value.trim();
  try {
    if (q) {
      Object.assign(state, { items: await api("/api/search?q=" + encodeURIComponent(q)), path: [], role: "view", rootView: false });
    } else if (state.tab === "photos") {
      return loadPhotos(true);
    } else if (state.tab === "trash") {
      Object.assign(state, { items: await api("/api/trash"), path: [], role: "none", rootView: true });
    } else if (state.tab === "shared" && state.folder === null) {
      Object.assign(state, { items: await api("/api/shared"), path: [], role: "none", rootView: true });
    } else {
      const r = await api("/api/folder" + (state.folder === null ? "" : "?id=" + state.folder));
      Object.assign(state, { items: r.items, path: r.path, role: r.role, rootView: state.folder === null });
    }
  } catch (err) {
    if (err.status === 404 && state.folder !== null) { state.folder = null; return load(); }
    toast(err.message);
    return;
  }
  render();
}

function crumb(label, folderId) {
  return el("button", { type: "button", onclick: () => { state.folder = folderId; $("search").value = ""; load(); } }, label);
}

function render() {
  const q = $("search").value.trim();
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", !q && b.dataset.tab === state.tab));
  const trail = [];
  if (q) trail.push(el("span", { class: "now" }, "Results for “" + q + "”"));
  else if (state.tab === "trash") trail.push(el("span", { class: "now" }, "Trash: kept for 30 days"));
  else {
    const home = state.tab === "shared" ? "Shared with me" : "My files";
    trail.push(state.folder === null ? el("span", { class: "now" }, home) : crumb(home, null));
    state.path.forEach((p, i) => { trail.push(" / "); trail.push(i === state.path.length - 1 ? el("span", { class: "now" }, p.name) : crumb(p.name, p.id)); });
  }
  $("crumbs").replaceChildren(...trail);
  const canWrite = !q && state.tab !== "trash" && (state.role === "owner" || state.role === "edit") && !(state.tab === "shared" && state.folder === null);
  $("new-folder").hidden = $("upload").hidden = !canWrite;
  $("empty-trash").hidden = !(state.tab === "trash" && !q && state.items.length);
  $("photos").hidden = true; $("list").hidden = false; $("upload-photos").hidden = true;
  const rows = state.items.map(row);
  $("list").replaceChildren(...rows);
  const empty = $("empty");
  empty.hidden = rows.length > 0;
  empty.textContent = q ? "Nothing found." : state.tab === "trash" ? "The trash is empty." : state.tab === "shared" && state.folder === null
    ? "Nothing has been shared with you yet." : "This folder is empty. Tap Upload to add files.";
}

function row(item) {
  const folder = item.kind === "folder";
  const thumb = el("div", { class: "thumb" + (folder ? " folder" : "") },
    folder ? "▸" : item.thumb ? el("img", { src: "/api/thumb/" + item.id, alt: "", loading: "lazy" }) : ((item.name.split(".").pop() || "").slice(0, 4).toUpperCase() || "FILE"));
  const meta = (folder ? "" : fmtSize(item.size) + " · ") + fmtDate(item.modified) +
    (item.role !== "owner" && item.role !== "none" && item.role ? " · " + item.role : "");
  const li = el("li", { class: state.tab === "trash" ? "" : "open" },
    thumb,
    el("div", { class: "body" }, el("div", { class: "name" }, item.name, item.shared ? el("span", { class: "tag" }, "shared") : null), el("div", { class: "meta" }, meta)),
    el("button", { class: "more", type: "button", "aria-label": "Actions for " + item.name, onclick: (e) => { e.stopPropagation(); actions(item); } }, "···"));
  if (state.tab !== "trash") li.addEventListener("click", () => openItem(item));
  return li;
}

function openItem(item) {
  if (item.kind === "folder") { state.folder = item.id; $("search").value = ""; load(); return; }
  // a file opens in the viewer over this list's files, so the ones beside it are a slide away (a file Cloud cannot show is a card there)
  const files = state.items.filter((i) => i.kind !== "folder");
  viewer(item, files, files.indexOf(item));
}
function download(item) {
  const a = el("a", { href: "/api/file/" + item.id + "?download=1", download: item.name });
  document.body.append(a);
  a.click();
  a.remove();
}

for (const b of document.querySelectorAll("#tabs button")) {
  b.addEventListener("click", () => { state.tab = b.dataset.tab; state.folder = null; $("search").value = ""; load(); });
}
let searchTimer = 0;
$("search").addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(load, 300); });

// ---- viewer: the files side by side, like iPhone Photos and Google Photos (BUG-0004) ---------------------------------------
// It opens over the list it was opened from (a folder, Shared, Search or Photos) and slides through that list's files. Three slides sit
// side by side (previous, this one, next) and follow the finger or the mouse; a quick or long drag goes to the next one, a short one
// springs back. Swipe down closes. A photo zooms with a pinch, a double-tap or the wheel, and a zoomed photo pans instead of sliding.
// A tap hides the bars. Photos and videos show in the slide (a video plays in Cloud and pauses when slid away); sound inside fMily
// goes to fMily's bar (one sound player); other files are a card with Open or Download. Touch Events for fingers and mouse events for
// the mouse (not Pointer Events), so a page that sends plain TouchEvents still swipes.

const framed = (() => { try { return window.self !== window.top; } catch (e) { return true; } })();
const fileSrc = (item) => "/api/file/" + item.id;
const kindOf = (item) => {
  const m = item.mime || "";
  if (!VIEWABLE.test(m)) return "other";
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("audio/")) return "audio";
  return "pdf";
};
// Inside fMily, sound plays in fMily's bar and Cloud stays in front (Explorer holds the same file under the key c:<id as 12 hex digits>).
function playInBar(item) {
  if (!framed || !Number.isInteger(+item.id)) return false;
  try { window.parent.postMessage({ fmily: "play", key: "c:" + (+item.id).toString(16).padStart(12, "0"), stay: true }, "*"); return true; } catch (e) { return false; }
}

const V = { list: null, index: -1, photos: false, slots: [], z: { s: 1, x: 0, y: 0 }, busy: false, stripFrom: 0, stripTo: 0 };
const stage = $("viewer-body"), track = $("viewer-track");
for (let k = 0; k < 3; k++) { const s = el("div", { class: "slide" }); V.slots.push(s); track.append(s); }
const SLIDE_MS = 260;

function card(item, ...actions) {
  const ext = (item.name.split(".").pop() || "").slice(0, 4).toUpperCase() || "FILE";
  return el("div", { class: "card" },
    item.thumb ? el("img", { class: "card-thumb", src: "/api/thumb/" + item.id, alt: "" }) : el("div", { class: "badge" }, ext),
    el("div", { class: "card-name" }, item.name),
    el("div", { class: "card-meta" }, fmtSize(item.size || 0) + " · " + fmtDate(item.modified || item.created || 0)),
    el("div", { class: "card-actions" }, ...actions));
}
function fill(slot, item) {
  slot.replaceChildren();
  slot.item = item || null;
  slot.kind = item ? kindOf(item) : null;
  if (!item) return;
  const src = fileSrc(item);
  const dl = () => el("a", { class: "btn", href: src + "?download=1", download: item.name }, "Download");
  if (slot.kind === "image") {
    const img = el("img", { src, alt: item.name, draggable: "false", decoding: "async" });
    if (item.thumb) img.style.backgroundImage = "url(/api/thumb/" + item.id + ")";     // the small picture shows while the big one loads
    slot.append(el("div", { class: "zoom" }, img));
  } else if (slot.kind === "video") {
    slot.append(el("video", { src, controls: true, playsinline: true, preload: "metadata", poster: item.thumb ? "/api/thumb/" + item.id : null }));
  } else if (slot.kind === "audio") {
    slot.append(framed ? card(item, el("button", { type: "button", onclick: () => { playInBar(item); toast("Playing in fMily's player."); } }, "▶ Play"), dl())
      : card(item, el("audio", { src, controls: true, preload: "metadata" })));
  } else if (slot.kind === "pdf") {
    slot.append(card(item, el("button", { type: "button", onclick: () => slot.replaceChildren(el("iframe", { src, title: item.name })) }, "Open"), dl()));
  } else slot.append(card(item, dl()));
}
const cur = () => V.slots[1];
const zoomEl = () => cur().querySelector(".zoom");
function place(dx, animate) {
  track.style.transition = animate ? "transform " + SLIDE_MS + "ms cubic-bezier(.2,.8,.2,1)" : "none";
  track.style.transform = dx ? "translate3d(" + dx + "px,0,0)" : "";
}
function layout() { V.slots.forEach((s, k) => { s.style.left = (k - 1) * 100 + "%"; s.classList.toggle("cur", k === 1); }); }

// the bars: name, date and size, where it is in the list; Delete for the owner's own files
function paintBars() {
  const item = V.list[V.index];
  $("viewer-name").textContent = item.name;
  $("viewer-meta").textContent = (V.list.length > 1 ? (V.index + 1) + " of " + V.list.length + (V.photos && photos.more ? "+" : "") + " · " : "") +
    fmtDate((V.photos && takenOf(item)) || item.modified || item.created || 0) + (item.size ? " · " + fmtSize(item.size) : "");
  $("viewer-download").setAttribute("href", fileSrc(item) + "?download=1");
  $("viewer-download").setAttribute("download", item.name);
  $("viewer-prev").hidden = V.index <= 0;
  $("viewer-next").hidden = !(V.index < V.list.length - 1 || (V.photos && photos.more));
  $("viewer-trash").hidden = item.role !== "owner";
  paintStrip();
}
// a strip of small pictures along the bottom (a window of the list around this one): tap one to jump to it
function paintStrip() {
  const strip = $("viewer-strip");
  strip.hidden = V.list.length < 2;
  if (strip.hidden) return;
  if (V.index < V.stripFrom + 8 && V.stripFrom > 0 || V.index > V.stripTo - 8 && V.stripTo < V.list.length || V.stripTo > V.list.length || !strip.firstChild) {
    V.stripFrom = Math.max(0, V.index - 40); V.stripTo = Math.min(V.list.length, V.index + 40);
    const btns = [];
    for (let i = V.stripFrom; i < V.stripTo; i++) {
      const it = V.list[i], k = kindOf(it);
      const b = el("button", { type: "button", class: k === "video" ? "video" : "", "aria-label": it.name },
        it.thumb ? el("img", { src: "/api/thumb/" + it.id, alt: "", loading: "lazy", decoding: "async" }) : el("span", {}, (it.name.split(".").pop() || "").slice(0, 4).toUpperCase()));
      b.addEventListener("click", (e) => { e.stopPropagation(); jump(i); });
      btns.push(b);
    }
    strip.replaceChildren(...btns);
  }
  [...strip.children].forEach((b, j) => b.classList.toggle("on", j + V.stripFrom === V.index));
  const on = strip.children[V.index - V.stripFrom];
  if (on) on.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
}
function settle() {          // this slide is the one in front: its video plays, every other one stops
  V.slots.forEach((s, k) => s.querySelectorAll("video, audio").forEach((m) => { if (k !== 1) m.pause(); }));
  const v = cur().querySelector("video");
  if (v) v.play().catch(() => { /* the browser wants a tap first: the controls are there */ });
  for (const d of [1, 2]) { const it = V.list[V.index + d]; if (it && kindOf(it) === "image") new Image().src = fileSrc(it); }   // the next ones load early
}
function showAt(i) {
  V.index = i;
  fill(V.slots[0], V.list[i - 1]); fill(V.slots[1], V.list[i]); fill(V.slots[2], V.list[i + 1]);
  resetZoom(false); layout(); place(0, false); paintBars(); settle();
}

function viewer(item, list, index) {
  if (kindOf(item) === "audio" && playInBar(item)) return;            // inside fMily: sound in fMily's bar, Cloud stays in front
  V.photos = list === photos.items;
  V.list = list || [item];
  $("viewer").hidden = false;
  $("viewer").classList.remove("bare");
  $("viewer").style.removeProperty("--fade");
  V.stripFrom = V.stripTo = 0; $("viewer-strip").replaceChildren();
  showAt(index !== undefined && index >= 0 ? index : Math.max(0, V.list.indexOf(item)));
}
function closeViewer() {
  if ($("viewer").hidden) return;
  $("viewer").hidden = true;
  V.slots.forEach((s) => fill(s, null));                              // removing the elements stops playback
  V.list = null;
}
// to the next (d = 1) or the previous (d = -1) file, sliding; past the last photo the next page of Photos loads first
async function go(d) {
  if (!V.list || V.busy || $("viewer").hidden) return;
  if (d > 0 && V.index + 1 >= V.list.length && V.photos && photos.more) { await loadPhotos(false); V.list = photos.items; fill(V.slots[2], V.list[V.index + 1]); }
  const to = V.index + d;
  if (to < 0 || to >= V.list.length) { place(0, true); return; }
  V.busy = true;
  V.index = to;
  paintBars();
  place(-d * stage.clientWidth, true);
  await sleep(SLIDE_MS);
  if (d > 0) { const s = V.slots.shift(); V.slots.push(s); fill(s, V.list[to + 1]); }
  else { const s = V.slots.pop(); V.slots.unshift(s); fill(s, V.list[to - 1]); }
  track.prepend(cur());                                               // the slide in front comes first in the page
  resetZoom(false); layout(); place(0, false); settle();
  V.busy = false;
}
function jump(i) { if (V.list && i >= 0 && i < V.list.length && i !== V.index) showAt(i); }

// ---- zoom: a pinch, a double-tap or the wheel on a photo; a zoomed photo pans ----
function paintZoom(animate) {
  const z = zoomEl();
  if (!z) return;
  z.style.transition = animate ? "transform .22s ease-out" : "none";
  z.style.transform = V.z.s === 1 ? "" : "translate(" + V.z.x + "px," + V.z.y + "px) scale(" + V.z.s + ")";
  $("viewer").classList.toggle("zoomed", V.z.s > 1);
}
function clampZoom() {
  const img = zoomEl() && zoomEl().querySelector("img");
  if (!img) return;
  const mx = Math.max(0, (img.offsetWidth * V.z.s - stage.clientWidth) / 2), my = Math.max(0, (img.offsetHeight * V.z.s - stage.clientHeight) / 2);
  V.z.x = Math.min(mx, Math.max(-mx, V.z.x)); V.z.y = Math.min(my, Math.max(-my, V.z.y));
}
// zoom to scale s keeping the point (px, py) of the screen where it is
function zoomTo(s, px, py, animate) {
  if (!zoomEl()) return;
  s = Math.min(5, Math.max(1, s));
  const r = stage.getBoundingClientRect(), cx = px - r.left - r.width / 2, cy = py - r.top - r.height / 2;
  const f = s / V.z.s;
  V.z.x = cx - (cx - V.z.x) * f; V.z.y = cy - (cy - V.z.y) * f; V.z.s = s;
  if (s === 1) V.z.x = V.z.y = 0;
  clampZoom(); paintZoom(animate);
}
function resetZoom(animate) { V.z = { s: 1, x: 0, y: 0 }; paintZoom(animate); }
stage.addEventListener("wheel", (e) => {
  if (!zoomEl()) return;
  e.preventDefault();
  zoomTo(V.z.s * Math.exp(-e.deltaY * 0.0025), e.clientX, e.clientY, false);
}, { passive: false });

// ---- the gesture: one finger or the mouse slides, pans or pulls down to close; two fingers pinch; taps hide the bars or zoom ----
const G = { on: false, mode: null, x0: 0, y0: 0, x: 0, y: 0, t0: 0, zx: 0, zy: 0, d0: 0, s0: 1, lastTap: null, tapTimer: 0 };
function leaveAlone(target, y) {       // a press on a control (a button, the video's own bar, a card) is the control's, not a slide
  if (target.closest("button, a, input, iframe, audio, .card")) return true;
  const v = target.closest("video");
  return !!(v && y > v.getBoundingClientRect().bottom - 56);
}
function gStart(x, y, target) {
  if (V.busy || leaveAlone(target, y)) { G.on = false; return false; }
  Object.assign(G, { on: true, mode: null, x0: x, y0: y, x, y, t0: performance.now(), zx: V.z.x, zy: V.z.y });
  return true;
}
function gMove(x, y) {
  if (!G.on || G.mode === "pinch") return;
  G.x = x; G.y = y;
  const dx = x - G.x0, dy = y - G.y0;
  if (!G.mode) {
    if (Math.hypot(dx, dy) < 8) return;
    G.mode = V.z.s > 1 ? "pan" : Math.abs(dx) > Math.abs(dy) ? "slide" : dy > 0 ? "close" : "none";
  }
  if (G.mode === "pan") { V.z.x = G.zx + dx; V.z.y = G.zy + dy; clampZoom(); paintZoom(false); }
  else if (G.mode === "slide") {
    const edge = (dx > 0 && V.index === 0) || (dx < 0 && V.index === V.list.length - 1 && !(V.photos && photos.more));
    place(edge ? dx / 3 : dx, false);                                  // at either end it gives a little and springs back
  } else if (G.mode === "close") {
    track.style.transition = "none";
    track.style.transform = "translate3d(0," + Math.max(0, dy) + "px,0) scale(" + Math.max(.7, 1 - dy / 1500) + ")";
    $("viewer").style.setProperty("--fade", String(Math.max(0, 1 - dy / 500)));
  }
}
function gEnd(x, y) {
  if (!G.on) return;
  G.on = false;
  const dx = x - G.x0, dy = y - G.y0, ms = Math.max(1, performance.now() - G.t0);
  if (!G.mode && Math.hypot(dx, dy) > 50) G.mode = Math.abs(dx) > Math.abs(dy) * 1.5 ? "slide" : dy > 0 ? "close" : "none";   // a jump with no moves in between
  if (G.mode === "slide") {
    const fast = Math.abs(dx) / ms > 0.45 && Math.abs(dx) > 30;
    if (Math.abs(dx) > stage.clientWidth * 0.22 || fast) go(dx < 0 ? 1 : -1); else place(0, true);
  } else if (G.mode === "close") {
    if (dy > 110 || (dy / ms > 0.5 && dy > 40)) closeViewer();
    else { place(0, true); $("viewer").style.removeProperty("--fade"); }
  } else if (!G.mode) tap(x, y);
}
function tap(x, y) {
  const now = performance.now(), last = G.lastTap;
  if (last && now - last.t < 320 && Math.hypot(x - last.x, y - last.y) < 40) {      // a double-tap: zoom in there, or back out
    clearTimeout(G.tapTimer); G.lastTap = null;
    if (zoomEl()) { if (V.z.s > 1) resetZoom(true); else zoomTo(2.5, x, y, true); }
    return;
  }
  G.lastTap = { t: now, x, y };
  clearTimeout(G.tapTimer);
  G.tapTimer = setTimeout(() => { G.lastTap = null; if (!cur().querySelector("video")) $("viewer").classList.toggle("bare"); }, 300);
}
let lastTouch = 0;
const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
stage.addEventListener("touchstart", (e) => {
  lastTouch = Date.now();
  if (e.touches.length === 2 && zoomEl()) {                            // two fingers on a photo: pinch
    G.on = true; G.mode = "pinch"; G.d0 = dist(e.touches) || 1; G.s0 = V.z.s;
    G.px = (e.touches[0].clientX + e.touches[1].clientX) / 2; G.py = (e.touches[0].clientY + e.touches[1].clientY) / 2;
    place(0, true);
    return;
  }
  if (e.touches.length === 1) gStart(e.touches[0].clientX, e.touches[0].clientY, e.target);
}, { passive: true });
stage.addEventListener("touchmove", (e) => {
  lastTouch = Date.now();
  if (!G.on) return;
  if (G.mode === "pinch") {
    if (e.touches.length < 2) return;
    e.preventDefault();
    zoomTo(G.s0 * dist(e.touches) / G.d0, G.px, G.py, false);
    return;
  }
  e.preventDefault();
  gMove(e.touches[0].clientX, e.touches[0].clientY);
}, { passive: false });
stage.addEventListener("touchend", (e) => {
  lastTouch = Date.now();
  if (G.mode === "pinch") { if (!e.touches.length) { G.on = false; G.mode = null; if (V.z.s < 1.05) resetZoom(true); } return; }
  const t = e.changedTouches[0];
  if (G.on && e.cancelable) e.preventDefault();                       // handled here: no mouse events or click made up from it
  if (t) gEnd(t.clientX, t.clientY);
}, { passive: false });
stage.addEventListener("touchcancel", () => { if (G.on) { G.on = false; place(0, true); $("viewer").style.removeProperty("--fade"); } }, { passive: true });
stage.addEventListener("mousedown", (e) => {
  // a finger's tap also sends mouse events after it: that one is done already (Chrome says so; elsewhere, anything just after a touch)
  const fromTouch = e.sourceCapabilities ? e.sourceCapabilities.firesTouchEvents : Date.now() - lastTouch < 800;
  if (e.button !== 0 || fromTouch) return;
  if (!gStart(e.clientX, e.clientY, e.target)) return;
  if (!e.target.closest("video")) e.preventDefault();                 // no picture dragged out, no text selected
  const move = (m) => gMove(m.clientX, m.clientY);
  const up = (u) => { removeEventListener("mousemove", move); removeEventListener("mouseup", up); gEnd(u.clientX, u.clientY); };
  addEventListener("mousemove", move); addEventListener("mouseup", up);
});
document.addEventListener("gesturestart", (e) => { if (!$("viewer").hidden) e.preventDefault(); });   // iPhone: no page zoom behind the viewer

$("viewer-prev").addEventListener("click", () => go(-1));
$("viewer-next").addEventListener("click", () => go(1));
document.addEventListener("keydown", (e) => {
  if ($("viewer").hidden || !V.list || e.target.closest && e.target.closest("input, textarea, select")) return;
  if (e.key === "ArrowLeft") go(-1);
  else if (e.key === "ArrowRight") go(1);
  else if (e.key === "Home") jump(0);
  else if (e.key === "End") jump(V.list.length - 1);
  else if ((e.key === "+" || e.key === "=") && zoomEl()) { const r = stage.getBoundingClientRect(); zoomTo(V.z.s * 1.5, r.left + r.width / 2, r.top + r.height / 2, true); }
  else if (e.key === "-" && zoomEl()) { const r = stage.getBoundingClientRect(); zoomTo(V.z.s / 1.5, r.left + r.width / 2, r.top + r.height / 2, true); }
  else if (e.key === " " && cur().querySelector("video")) { e.preventDefault(); const v = cur().querySelector("video"); if (v.paused) v.play(); else v.pause(); }
});
addEventListener("resize", () => { if (!$("viewer").hidden) { clampZoom(); paintZoom(false); } });
$("viewer-trash").addEventListener("click", async () => {
  if (!V.list) return;
  const item = V.list[V.index];
  try { await api("/api/trash", { id: item.id }); } catch (e) { toast(e.message); return; }
  toast("Moved to the trash.");
  for (const arr of [V.list, photos.items, state.items]) { const k = arr.indexOf(item); if (k >= 0) arr.splice(k, 1); }
  if (state.tab === "photos") paintPhotos(); else render();
  refreshMe();
  if (!V.list.length) return closeViewer();
  V.stripFrom = V.stripTo = 0;
  showAt(Math.min(V.index, V.list.length - 1));
});
$("viewer-close").addEventListener("click", closeViewer);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeViewer(); closeSheet(); } });

// ---- sheets (rename, move, share, actions) -------------------------------------------------

function closeSheet() { $("sheet").hidden = true; $("sheet-form").replaceChildren(); $("sheet-form").onsubmit = null; }
function openSheet(title, ...nodes) {
  $("sheet-form").replaceChildren(el("h2", {}, title), ...nodes.flat().filter((n) => n));
  $("sheet-form").onsubmit = (e) => e.preventDefault();
  $("sheet").hidden = false;
}
$("sheet").addEventListener("click", (e) => { if (e.target === $("sheet")) closeSheet(); });
const cancelBtn = () => el("button", { type: "button", class: "icon", onclick: closeSheet }, "Cancel");

function nameSheet(title, initial, label, action) {
  const input = el("input", { value: initial, "aria-label": "Name", maxlength: "255", autocomplete: "off" });
  const error = el("p", { id: "sheet-error", role: "alert" });
  openSheet(title, input, error, el("div", { class: "row" }, cancelBtn(), el("button", { type: "submit" }, label)));
  $("sheet-form").onsubmit = async (e) => {
    e.preventDefault();
    try { await action(input.value); closeSheet(); await load(); } catch (err) { error.textContent = err.message; }
  };
  input.focus();
  input.select();
}

function actions(item) {
  const mine = item.role === "owner";
  const shareRoot = !mine && state.tab === "shared" && state.folder === null;
  const canChange = (item.role === "owner" || item.role === "edit") && !shareRoot;
  const buttons = [];
  const b = (label, fn, cls) => buttons.push(el("button", { type: "button", class: cls || "", onclick: () => { closeSheet(); fn(); } }, label));
  if (state.tab === "trash") {
    b("Restore", async () => { try { await api("/api/restore", { id: item.id }); toast("Restored."); await load(); } catch (e) { toast(e.message); } });
    b("Delete forever", async () => {
      if (!confirm("Delete “" + item.name + "” forever? This cannot be undone.")) return;
      try { await api("/api/delete", { id: item.id }); await load(); refreshMe(); } catch (e) { toast(e.message); }
    }, "danger");
  } else {
    if (item.kind === "folder") b("Open", () => openItem(item));
    else { if (VIEWABLE.test(item.mime || "")) b("Open", () => openItem(item)); b("Download", () => download(item)); }
    if (canChange) b("Rename", () => nameSheet("Rename", item.name, "Save", (name) => api("/api/rename", { id: item.id, name })));
    if (canChange && mine) b("Move", () => movePicker(item));
    if (mine) b("Share with family", () => shareSheet(item));
    if (canChange) b("Move to trash", async () => { try { await api("/api/trash", { id: item.id }); toast("Moved to the trash."); await load(); } catch (e) { toast(e.message); } }, "danger");
  }
  openSheet(item.name, el("div", { class: "actions" }, buttons), el("div", { class: "row" }, cancelBtn()));
}

async function movePicker(item) {
  async function show(dest) {
    let listing;
    try { listing = await api("/api/folder" + (dest === null ? "" : "?id=" + dest)); } catch (e) { toast(e.message); closeSheet(); return; }
    const folders = listing.items.filter((i) => i.kind === "folder" && i.id !== item.id);
    const where = dest === null ? "My files" : listing.folder.name;
    const picker = el("div", { class: "picker" },
      dest !== null ? el("button", { type: "button", onclick: () => show(listing.path.length > 1 ? listing.path[listing.path.length - 2].id : null) }, "‹ Up") : null,
      folders.map((f) => el("button", { type: "button", onclick: () => show(f.id) }, "▸ " + f.name)));
    const error = el("p", { id: "sheet-error", role: "alert" });
    openSheet("Move “" + item.name + "” to", el("p", {}, "Now in: " + where), picker, error, el("div", { class: "row" }, cancelBtn(),
      el("button", { type: "button", onclick: async () => {
        try { await api("/api/move", { id: item.id, parent: dest }); closeSheet(); await load(); } catch (err) { error.textContent = err.message; }
      } }, "Move here")));
  }
  await show(state.tab === "files" ? state.folder : null);
}

async function shareSheet(item) {
  let people, current;
  try { [people, current] = await Promise.all([api("/api/users"), api("/api/shares?id=" + item.id)]); } catch (e) { toast(e.message); return; }
  const roles = new Map(current.map((s) => [s.user_id, s.role]));
  const rows = people.map((p) => {
    const select = el("select", { "aria-label": "Access for " + p.display_name },
      el("option", { value: "" }, "No access"), el("option", { value: "view" }, "Can view"), el("option", { value: "edit" }, "Can edit"));
    select.value = roles.get(p.id) || "";
    select.addEventListener("change", async () => {
      try { await api("/api/share", { id: item.id, user: p.id, role: select.value || null }); toast("Saved."); load(); } catch (e) { toast(e.message); }
    });
    return el("div", { class: "person" }, el("span", { class: "spacer" }, p.display_name), select);
  });
  openSheet("Share “" + item.name + "”", el("p", {}, item.kind === "folder" ? "Everything inside is shared too. People who can edit may add, rename and delete files; people who can view can only look and download." : "The person can open and download this file."),
    rows.length ? rows : el("p", {}, "There is nobody else on this server yet."), el("div", { class: "row" }, el("button", { type: "button", onclick: closeSheet }, "Done")));
}

$("new-folder").addEventListener("click", () => nameSheet("New folder", "", "Create", (name) => api("/api/folder", { parent: state.folder, name })));
$("empty-trash").addEventListener("click", async () => {
  if (!confirm("Delete everything in the trash forever?")) return;
  try { await api("/api/trash/empty", {}); await load(); refreshMe(); } catch (e) { toast(e.message); }
});

// ---- Photos: every photo and video in My files, newest first, in square tiles side by side, a heading per day ---------------

const photos = { items: [], more: false, loading: false };
const takenOf = (it) => it.taken || it.created;
function dayLabel(ts) {
  const d = new Date(ts * 1000), today = new Date();
  const start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(today) - start(d)) / 86400000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) });
}
async function loadPhotos(fresh) {
  if (photos.loading) return;
  if (!fresh && !photos.more) return;
  photos.loading = true;
  try {
    let url = "/api/photos";
    const last = photos.items[photos.items.length - 1];
    if (!fresh && last) url += "?before=" + takenOf(last) + "&before_id=" + last.id;
    const r = await api(url);
    photos.items = fresh ? r.items : photos.items.concat(r.items);
    photos.more = r.more;
  } catch (err) { toast(err.message); return; }
  finally { photos.loading = false; }
  paintPhotos();
}
function paintPhotos() {
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === "photos"));
  $("crumbs").replaceChildren(el("span", { class: "now" }, "Photos"));
  $("new-folder").hidden = $("upload").hidden = $("empty-trash").hidden = true;
  $("upload-photos").hidden = false;
  $("list").hidden = true;
  const box = $("photos");
  box.hidden = false;
  const out = [];
  let label = null, grid = null;
  photos.items.forEach((it, i) => {
    const l = dayLabel(takenOf(it));
    if (l !== label) { label = l; out.push(el("h3", { class: "day" }, l)); grid = el("div", { class: "pgrid" }); out.push(grid); }
    const video = (it.mime || "").startsWith("video/");
    const tile = el("button", { type: "button", class: "ptile" + (video ? " video" : ""), "aria-label": (video ? "Video " : "Photo ") + it.name },
      it.thumb ? el("img", { src: "/api/thumb/" + it.id, alt: "", loading: "lazy", decoding: "async" }) : el("span", { class: "noimg" }, (it.name.split(".").pop() || "").toUpperCase()));
    tile.addEventListener("click", () => viewer(it, photos.items, i));
    grid.append(tile);
  });
  box.replaceChildren(...out);
  const empty = $("empty");
  empty.hidden = photos.items.length > 0;
  empty.textContent = "No photos yet. Tap Upload photos to add some from this phone or computer: they go into your Photos folder.";
}
new IntersectionObserver((entries) => { if (entries[0].isIntersecting && state.tab === "photos") loadPhotos(false); }, { rootMargin: "800px" }).observe($("photos-more"));
// a pinch on the grid (or Ctrl and the wheel) puts more or fewer tiles across, like Google Photos; the choice is kept on this device
const COLS = [1, 2, 3, 4, 5, 6, 8, 10];
function gridCols() { const g = document.querySelector(".pgrid"); return g ? getComputedStyle(g).gridTemplateColumns.split(" ").length : 3; }
function setCols(n) {
  if (!n) { delete $("photos").dataset.cols; $("photos").style.removeProperty("--cols"); return; }
  $("photos").dataset.cols = String(n); $("photos").style.setProperty("--cols", String(n));
  try { localStorage.setItem("cloud.photoCols", String(n)); } catch (e) { /* private mode */ }
}
function stepCols(d) {          // d = 1: more across (smaller), -1: fewer (bigger)
  const now = gridCols();
  let k = COLS.findIndex((c) => c >= now); if (k < 0) k = COLS.length - 1;
  if (COLS[k] !== now && d < 0) k++;
  setCols(COLS[Math.min(COLS.length - 1, Math.max(0, k + d))]);
}
try { const n = +localStorage.getItem("cloud.photoCols"); if (COLS.includes(n)) setCols(n); } catch (e) { /* none kept */ }
(() => {
  let d0 = 0;
  const box = $("photos");
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  box.addEventListener("touchstart", (e) => { if (e.touches.length === 2) d0 = dist(e.touches) || 1; }, { passive: true });
  box.addEventListener("touchmove", (e) => {
    if (e.touches.length !== 2 || !d0) return;
    e.preventDefault();                                              // not the page's own zoom
    const r = dist(e.touches) / d0;
    if (r < 0.75) { stepCols(1); d0 = dist(e.touches); } else if (r > 1.33) { stepCols(-1); d0 = dist(e.touches); }
  }, { passive: false });
  box.addEventListener("touchend", (e) => { if (e.touches.length < 2) d0 = 0; }, { passive: true });
  box.addEventListener("wheel", (e) => { if (!e.ctrlKey) return; e.preventDefault(); stepCols(e.deltaY > 0 ? 1 : -1); }, { passive: false });
})();

// the Photos folder at the top of My files (made the first time): where Upload photos puts them
async function photosFolder() {
  const root = await api("/api/folder");
  const f = root.items.find((i) => i.kind === "folder" && i.name.toLowerCase() === "photos");
  if (f) return f.id;
  return (await api("/api/folder", { parent: null, name: "Photos" })).id;
}
$("upload-photos").addEventListener("click", () => $("photo-file").click());
$("photo-file").addEventListener("change", async () => {
  const files = [...$("photo-file").files];
  $("photo-file").value = "";
  if (!files.length) return;
  let parent;
  try { parent = await photosFolder(); } catch (e) { toast(e.message); return; }
  enqueue(files, parent);
});

// ---- uploads: in chunks, one file at a time, retried and resumed if the connection drops ---------

const jobs = [];
let pumping = false;

function showUploads() {
  $("uploads").hidden = false;
  const done = jobs.filter((j) => j.state === "done").length;
  $("uploads-title").textContent = done === jobs.length ? "Uploads finished" : "Uploading " + (done + 1) + " of " + jobs.length;
}
$("uploads-close").addEventListener("click", () => {
  if (!jobs.some((j) => j.state === "waiting" || j.state === "running")) { jobs.length = 0; $("upload-list").replaceChildren(); }
  $("uploads").hidden = true;
});

function enqueue(files, parentId) {
  if (!files.length) return;
  for (const file of files) {
    const bar = el("progress", { max: String(Math.max(1, file.size)), value: "0" });
    const status = el("span", { class: "meta" }, "Waiting");
    const cancel = el("button", { type: "button", class: "icon", onclick: () => { job.cancelled = true; if (job.state === "waiting") finishJob(job, "cancelled", "Cancelled"); } }, "Cancel");
    const li = el("li", {}, el("div", { class: "row" }, el("span", { class: "name" }, file.name), status, cancel), bar);
    const job = { file, parent: parentId !== undefined ? parentId : state.folder, state: "waiting", cancelled: false, bar, status, li, cancel, id: null };
    jobs.push(job);
    $("upload-list").append(li);
  }
  showUploads();
  pump();
}

function finishJob(job, st, text) {
  job.state = st;
  job.status.textContent = text;
  job.status.classList.toggle("failed", st === "failed");
  job.cancel.hidden = true;
  showUploads();
}

async function pump() {
  if (pumping) return;
  pumping = true;
  let uploaded = false;
  for (const job of jobs) {
    if (job.state !== "waiting") continue;
    job.state = "running";
    job.status.textContent = "Starting…";
    try {
      await uploadOne(job);
      if (job.cancelled) throw Object.assign(new Error("Cancelled"), { cancelled: true });
      finishJob(job, "done", "Done");
      uploaded = true;
    } catch (err) {
      if (job.id) { try { await api("/api/upload/" + job.id + "/cancel", {}); } catch (e) { /* cleaned up later */ } }
      finishJob(job, err.cancelled ? "cancelled" : "failed", err.cancelled ? "Cancelled" : err.message);
    }
  }
  pumping = false;
  if (uploaded) { await load(); refreshMe(); }
}

async function uploadOne(job) {
  const file = job.file;
  const start = await api("/api/upload/start", { parent: job.parent, name: file.name, size: file.size, mime: file.type, modified: file.lastModified ? file.lastModified / 1000 : null });
  job.id = start.id;
  let offset = 0, failures = 0;
  while (offset < file.size) {
    if (job.cancelled) return;
    const end = Math.min(offset + start.chunk, file.size);
    try {
      const res = await fetch("/api/upload/" + start.id + "?offset=" + offset, { method: "PUT", credentials: "same-origin", body: file.slice(offset, end),
        headers: { "X-Requested-With": "family-cloud", "Content-Type": "application/octet-stream" } });
      if (res.status === 401) { showLogin(); throw new Error("Signed out"); }
      if (res.status === 409) { offset = (await res.json()).received; continue; }       // the server knows where it is: carry on from there
      if (!res.ok) { const data = await res.json().catch(() => ({})); throw Object.assign(new Error(data.error || "Upload failed (" + res.status + ")"), { fatal: true }); }
      offset = end;
      failures = 0;
      job.bar.value = offset;
      job.status.textContent = Math.floor((offset / file.size) * 100) + "%";
    } catch (err) {
      if (err.fatal || err.message === "Signed out" || ++failures > 6) throw err;
      job.status.textContent = "Connection lost, retrying…";
      await sleep(Math.min(8000, 800 * 2 ** failures));
      try { offset = (await api("/api/upload/" + start.id)).received; } catch (e) { /* try again next round */ }   // where did it get to?
    }
  }
  if (job.cancelled) return;
  job.status.textContent = "Finishing…";
  await api("/api/upload/" + start.id + "/finish", {});
}

$("upload").addEventListener("click", () => $("file").click());
$("file").addEventListener("change", () => { const files = [...$("file").files]; $("file").value = ""; enqueue(files); });
document.addEventListener("dragover", (e) => { if (!$("new-folder").hidden || state.tab === "photos") e.preventDefault(); });
document.addEventListener("drop", async (e) => {
  if (!e.dataTransfer || !e.dataTransfer.files.length) return;
  if (state.tab === "photos") {
    e.preventDefault();
    const files = [...e.dataTransfer.files].filter((f) => /^(image|video)\//.test(f.type));
    if (!files.length) return toast("Only photos and videos go here.");
    try { enqueue(files, await photosFolder()); } catch (err) { toast(err.message); }
    return;
  }
  if ($("new-folder").hidden) return;
  e.preventDefault();
  enqueue([...e.dataTransfer.files]);
});
window.addEventListener("beforeunload", (e) => { if (jobs.some((j) => j.state === "running")) { e.preventDefault(); e.returnValue = ""; } });

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => { /* needs HTTPS or localhost */ });
api("/api/me").then(start).catch(() => { if (!state.me && !state.noAccess) showLogin(); });
