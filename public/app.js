const $ = id => document.getElementById(id);
const decode = s => new DOMParser().parseFromString(s, "text/html").documentElement.textContent;
const seconds = t => { const m = t.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/) || []; return (+m[1]||0)*3600 + (+m[2]||0)*60 + (+m[3]||0); };
let list = [], token = "", run = 0, shorts = false, live = false, query = "", frame;

// Fetch through the same libcurl/Wisp connection Scramjet uses; fall back to a direct fetch.
let transport, starting, down = 0;
const carrier = () => transport ||= new LibcurlTransport.LibcurlClient({ wisp: WISP_URL });
async function via(url) {
  if (Date.now() < down) return fetch(url, { signal: AbortSignal.timeout(10000) });
  try {
    const t = carrier(), signal = AbortSignal.timeout(4000);
    const run = async () => {
      await (starting ||= Promise.resolve(t.init?.()));
      const r = await t.request(new URL(url), "GET", null, [["referer", location.origin + "/"]], signal);
      return new Response(await new Response(r.body).blob(), { status: r.status });
    };
    return await Promise.race([run(), new Promise((_, no) => signal.addEventListener("abort", no))]);
  } catch {
    down = Date.now() + 60000; // skip the slow route for a minute
    return fetch(url, { signal: AbortSignal.timeout(10000) });
  }
}
// A short topic from a video title, used to find more like it.
const topic = t => t.replace(/#\S+|[|()\[\]!?:"-]/g, " ").trim().split(/\s+/).slice(0, 6).join(" ");
let seed = "";

const HOUR = 36e5;
async function api(path, params) {
  const q = new URLSearchParams({ ...params, maxResults: "24", ...(path === "search" ? { safeSearch: "strict" } : {}) });
  const saved = `yt:${path}?${q}`;
  try {
    const hit = JSON.parse(localStorage.getItem(saved));
    if (hit && Date.now() - hit.at < (params.eventType ? HOUR / 12 : path === "search" ? HOUR * 12 : HOUR)) return hit.d;
  } catch {}
  q.set("key", YT_KEY);
  let r, d;
  try {
    r = await via(`https://www.googleapis.com/youtube/v3/${path}?${q}`);
    d = await r.json();
  } catch {
    throw new Error("can’t reach YouTube. Check your connection and try again.");
  }
  if (d.error) {
    const why = d.error.errors?.[0]?.reason;
    throw new Error(why === "quotaExceeded" ? "today’s video limit is used up. Try again tomorrow." : d.error.message);
  }
  try { localStorage.setItem(saved, JSON.stringify({ at: Date.now(), d })); } catch {}
  return d;
}

// Scramjet starts once, on the first video.
let ready;
function startProxy() {
  return ready ||= (async () => {
    // Service workers need HTTPS and a browser that allows them; otherwise use YouTube's own embed.
    if (!("serviceWorker" in navigator)) {
      if (location.protocol === "http:" && !["localhost", "127.0.0.1"].includes(location.hostname)) {
        location.protocol = "https:";
        return new Promise(() => {});
      }
      frame = { go: url => { $("player").src = url; } };
      return;
    }
    const reg = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    const controller = new $scramjetController.Controller({
      serviceworker: navigator.serviceWorker.controller ?? reg.active,
      transport: carrier()
    });
    await controller.wait();
    frame = controller.createFrame($("player"));
  })().catch(e => { ready = null; throw e; });
}

// Load thumbnails only as they get close to the screen.
const seen = new IntersectionObserver(entries => entries.forEach(({ target: img, isIntersecting }) => {
  if (!isIntersecting) return;
  seen.unobserve(img);
  const src = img.dataset.src;
  via(src).then(async r => { if (!r.ok) throw 0; img.src = URL.createObjectURL(await r.blob()); }).catch(() => img.src = src);
}), { rootMargin: "300px" });

function card(v) {
  const a = document.createElement("a");
  a.className = "card";
  a.href = "#watch/" + v.id;
  a.innerHTML = '<img alt="" loading="lazy"><div class="info"><span class="avatar"></span><div><b></b><small></small><small></small></div></div>';
  const img = a.querySelector("img"), src = `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`;
  img.dataset.src = src;
  seen.observe(img);
  a.querySelector(".avatar").textContent = v.channel[0] || "?";
  a.querySelector("b").textContent = v.title;
  const [who, when] = a.querySelectorAll("small");
  who.textContent = v.channel;
  when.textContent = new Date(v.date).toLocaleDateString(undefined, { dateStyle: "medium" });
  return a;
}
const toVideo = (id, s) => ({ id, title: decode(s.title), channel: decode(s.channelTitle), date: s.publishedAt, desc: s.description });

async function load() {
  const mine = run;
  $("status").textContent = "Loading…";
  $("more").hidden = true;
  $("more").textContent = "Show more";
  const ghosts = list.length ? [] : Array.from({ length: 8 }, () => Object.assign(document.createElement("div"), { className: "skel" }));
  $("grid").append(...ghosts);
  try {
    const page = token ? { pageToken: token } : {};
    let d, items;
    if (!query && !shorts && !live && !seed) {
      d = await api("videos", { part: "snippet", chart: "mostPopular", regionCode: "US", ...page });
      items = d.items.map(i => toVideo(i.id, i.snippet));
    } else {
      d = await api("search", { part: "snippet", type: "video", videoEmbeddable: "true",
        q: shorts ? `${query} #shorts` : query || seed || "live", ...(live ? { eventType: "live" } : {}), ...(shorts ? { videoDuration: "short" } : {}), ...page });
      items = d.items.map(i => toVideo(i.id.videoId, i.snippet));
      if (shorts && items.length) {
        const info = await api("videos", { part: "contentDetails", id: items.map(i => i.id).join() });
        const ok = new Set(info.items.filter(i => seconds(i.contentDetails.duration) <= 180).map(i => i.id));
        items = items.filter(i => ok.has(i.id));
      }
    }
    if (mine !== run) return;
    ghosts.forEach(g => g.remove());
    token = d.nextPageToken || "";
    list.push(...items);
    $("grid").append(...items.map(card));
    $("status").textContent = list.length ? "" : "No videos found. Try another search.";
    $("more").hidden = !token;
  } catch (e) {
    ghosts.forEach(g => g.remove());
    if (mine !== run) return;
    $("status").textContent = "Couldn’t load videos: " + e.message;
    $("more").textContent = "Try again";
    $("more").hidden = false;
  }
}

const get = k => { try { return JSON.parse(localStorage.getItem(k)) || []; } catch { return []; } };
const put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
let current;
const mark = () => $("save").textContent = get("saved").some(x => x.id === current?.id) ? "★ Saved" : "☆ Save";
$("save").onclick = () => {
  if (!current) return;
  const s = get("saved"), rest = s.filter(x => x.id !== current.id);
  put("saved", rest.length < s.length ? rest : [current, ...s]);
  mark();
};
function step(n) {
  const v = list[list.findIndex(x => x.id === current?.id) + n];
  if (v) location.hash = "watch/" + v.id;
}
$("prev").onclick = () => step(-1);
$("next").onclick = () => step(1);
addEventListener("keydown", e => {
  if ($("watch").hidden || e.target === $("q")) return;
  if (e.key === "ArrowRight") step(1);
  if (e.key === "ArrowLeft") step(-1);
});
$("clear").onclick = () => { put("history", []); list = []; $("grid").replaceChildren(); $("status").textContent = "Nothing here yet."; $("clear").hidden = true; };

async function comments(id) {
  const box = $("comments");
  box.replaceChildren();
  try {
    const d = await api("commentThreads", { part: "snippet", videoId: id, order: "relevance", textFormat: "plainText" });
    if (current?.id !== id) return;
    box.append(Object.assign(document.createElement("h2"), { textContent: "Comments" }), ...d.items.map(i => {
      const c = i.snippet.topLevelComment.snippet, p = document.createElement("p");
      p.append(Object.assign(document.createElement("b"), { textContent: c.authorDisplayName }), document.createElement("br"), c.textDisplay);
      return p;
    }));
  } catch {
    if (current?.id === id) box.textContent = "Comments aren’t available for this video.";
  }
}

async function more(v) {
  try {
    const d = await api("search", { part: "snippet", type: "video", videoEmbeddable: "true", q: topic(v.title) });
    if (current?.id !== v.id) return;
    const found = d.items.map(i => toVideo(i.id.videoId, i.snippet)).filter(x => x.id !== v.id);
    list.push(...found.filter(x => !list.some(y => y.id === x.id)));
    $("related").replaceChildren(...found.map(card));
  } catch {}
}

async function watch(id) {
  if (shown === "#") shown = null;
  current = null; mark();
  $("player").src = "about:blank";
  $("browse").hidden = true;
  $("watch").hidden = false;
  $("watch").className = shorts ? "tall" : "";
  document.body.classList.add("mini");
  scrollTo(0, 0);
  let v = list.find(x => x.id === id);
  try {
    if (!v) {
      const d = await api("videos", { part: "snippet", id });
      v = toVideo(id, d.items[0].snippet);
    }
    if (location.hash !== "#watch/" + id) return;
    current = v; mark();
    put("history", [v, ...get("history").filter(x => x.id !== id)].slice(0, 50));
    $("title").textContent = v.title;
    comments(id);
    $("channel").textContent = v.channel;
    $("avatar").textContent = v.channel[0] || "?";
    $("desc").textContent = v.desc || "No description.";
    $("related").replaceChildren(...list.filter(x => x.id !== id).slice(0, 20).map(card));
    $("loading").hidden = false;
    more(v);
    await startProxy();
    $("loading").hidden = true;
    if (location.hash === "#watch/" + id) frame.go(`https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1`);
  } catch (e) {
    $("loading").hidden = true;
    $("desc").textContent = "Couldn’t play this video: " + e.message;
  }
}

let shown = null;
function route() {
  const [view, arg = ""] = location.hash.slice(1).split("/");
  if (view === "watch") return watch(arg);
  $("watch").hidden = true;
  $("browse").hidden = false;
  $("player").src = "about:blank";
  document.body.classList.remove("mini");
  const hash = location.hash || "#";
  document.querySelectorAll("nav a, .chips a").forEach(a => a.classList.toggle("on", a.getAttribute("href") === hash));
  if (hash === shown && view !== "saved" && view !== "history") return;
  shown = hash;
  shorts = view === "shorts";
  live = view === "live";
  seed = hash === "#" && get("history")[0] ? topic(get("history")[0].title) : "";
  $("hero").hidden = hash !== "#";
  query = view === "search" ? decodeURIComponent(arg) : "";
  $("q").value = query;
  run++; token = ""; list = [];
  $("grid").replaceChildren();
  $("grid").className = shorts ? "shorts" : "";
  $("clear").hidden = true;
  if (view === "saved" || view === "history") {
    list = get(view);
    $("grid").append(...list.map(card));
    $("status").textContent = list.length ? "" : "Nothing here yet.";
    $("more").hidden = true;
    $("clear").hidden = view !== "history" || !list.length;
    return;
  }
  load();
}

$("search").onsubmit = e => { e.preventDefault(); const q = $("q").value.trim(); location.hash = q ? "search/" + encodeURIComponent(q) : ""; };
$("more").onclick = load;
$("theater").onclick = () => $("theater").setAttribute("aria-pressed", $("watch").classList.toggle("theater"));
addEventListener("keydown", e => { if (e.key === "/" && e.target !== $("q")) { e.preventDefault(); $("q").focus(); } });
$("menu").onclick = () => document.body.classList.toggle("mini");
$("share").onclick = async () => { await navigator.clipboard.writeText(location.href); $("share").textContent = "Copied"; setTimeout(() => $("share").textContent = "Copy link", 1500); };
addEventListener("hashchange", route);
route();

// Warm up the player so the first video starts sooner.
(window.requestIdleCallback || setTimeout)(() => startProxy().catch(() => {}));
