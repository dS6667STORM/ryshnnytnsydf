export async function onRequestGet({ request, env, params }) {
  const url = new URL(request.url), path = params.path.join("/");

  if (path === "thumb") {
    const id = url.searchParams.get("id") || "";
    if (!/^[\w-]{11}$/.test(id)) return new Response("Bad id", { status: 400 });
    return fetch(`https://i.ytimg.com/vi/${id}/hqdefault.jpg`, { cf: { cacheTtl: 86400 } });
  }
  if (path !== "videos" && path !== "search") return new Response("Not found", { status: 404 });

  const q = url.searchParams;
  q.set("key", env.YT_KEY);
  q.set("maxResults", "24");
  if (path === "search") q.set("safeSearch", "strict");
  const r = await fetch(`https://www.googleapis.com/youtube/v3/${path}?${q}`, { cf: { cacheTtl: 900 } });
  return new Response(r.body, { status: r.status, headers: { "content-type": "application/json", "cache-control": "max-age=300" } });
}
