const $ = id => document.getElementById(id);
const decode = s => new DOMParser().parseFromString(s, "text/html").documentElement.textContent;
const seconds = t => { const m = t.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/) || []; return (+m[1]||0)*3600 + (+m[2]||0)*60 + (+m[3]||0); };
let list = [], token = "", run = 0, shorts = false, query = "", frame;

async function api(path, params) {
  const r = await fetch(`/api/${path}?` + new URLSearchParams(params));
  const d = await r.json();
  if (d.error) throw new Error(d.error.message);
  return d;
}

// Scramjet starts once, on the first video.
let ready;
function startProxy() {
  return ready ||= (async () => {
    const reg = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    const controller = new $scramjetController.Controller({
      serviceworker: navigator.serviceWorker.controller ?? reg.active,
      transport: new LibcurlTransport.LibcurlClient({ wisp: WISP_URL })
    });
    await controller.wait();
    frame = controller.createFrame($("player"));
  })().catch(e => { ready = null; throw e; });
}

function card(v) {
  const a = document.createElement("a");
  a.className = "card";
  a.href = "#watch/" + v.id;
  a.innerHTML = '<img alt="" loading="lazy"><div class="info"><span class="avatar"></span><div><b></b><small></small><small></small></div></div>';
  a.querySelector("img").src = "/api/thumb?id=" + v.id;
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
  const ghosts = list.length ? [] : Array.from({ length: 8 }, () => Object.assign(document.createElement("div"), { className: "skel" }));
  $("grid").append(...ghosts);
  try {
    const page = token ? { pageToken: token } : {};
    let d, items;
    if (!query && !shorts) {
      d = await api("videos", { part: "snippet", chart: "mostPopular", regionCode: "US", ...page });
      items = d.items.map(i => toVideo(i.id, i.snippet));
    } else {
      d = await api("search", { part: "snippet", type: "video", videoEmbeddable: "true",
        q: shorts ? `${query} #shorts` : query, ...(shorts ? { videoDuration: "short" } : {}), ...page });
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
    if (mine === run) $("status").textContent = "Couldn’t load videos: " + e.message;
  }
}

async function watch(id) {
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
    $("title").textContent = v.title;
    $("channel").textContent = v.channel;
    $("avatar").textContent = v.channel[0] || "?";
    $("desc").textContent = v.desc || "No description.";
    $("related").replaceChildren(...list.filter(x => x.id !== id).slice(0, 20).map(card));
    await startProxy();
    if (location.hash === "#watch/" + id) frame.go(`https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1`);
  } catch (e) {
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
  if (hash === shown) return;
  shown = hash;
  shorts = view === "shorts";
  $("hero").hidden = hash !== "#";
  query = view === "search" ? decodeURIComponent(arg) : "";
  $("q").value = query;
  run++; token = ""; list = [];
  $("grid").replaceChildren();
  $("grid").className = shorts ? "shorts" : "";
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
