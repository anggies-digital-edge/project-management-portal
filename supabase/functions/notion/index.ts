// ADE Portal: the only bridge between the portal website and Notion.
// The Notion token lives here as a secret (NOTION_TOKEN) and never reaches the browser.
// Every call must come from a signed-in Supabase user, and when ALLOWED_EMAIL is set,
// only that email gets through.
import { createClient } from "npm:@supabase/supabase-js@2.120.0";

const NOTION = "https://api.notion.com/v1";
const VERSION = "2026-03-11";
const DS = {
  space: "2a22a6a8-f072-8115-af8b-000baf7f0be3",
  proj: "2a22a6a8-f072-8166-9a62-000bfe397b4d",
  task: "2a22a6a8-f072-81b8-acb4-000b544cd9d4",
};
const STATUSES = ["", "Idea/Plan", "To-Do", "FOR SCHEDULE", "In progress", "For Review", "Approved", "Done", "Archived"];
const PRIORITIES = ["", "TODAY", "THIS WEEK", "THIS MONTH", "TO SCHEDULE", "On Hold", "On Review", "Sent to Client"];

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
class HttpErr extends Error {
  constructor(public status: number, message: string) { super(message); }
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const isId = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{32}$/.test(s);
const dashed = (id: string) => id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
const nid = (id: string) => id.replace(/-/g, "").toLowerCase();
const plain = (arr: any[] | undefined) => (arr || []).map((x) => x.plain_text || "").join("");
const isDay = (s: unknown) => typeof s === "string" && /^\d{4}-\d\d-\d\d$/.test(s);
const text = (s: unknown, max: number) => (typeof s === "string" ? s.trim().slice(0, max) : "");

async function notion(path: string, method: string, body?: unknown) {
  const token = Deno.env.get("NOTION_TOKEN");
  if (!token) throw new HttpErr(500, "The Notion token isn't set in Supabase yet (secret NOTION_TOKEN).");
  const r = await fetch(NOTION + path, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Notion-Version": VERSION, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = r.status === 401 ? "Notion rejected the token. Check NOTION_TOKEN in Supabase."
      : r.status === 404 ? "Notion can't see that database or page. Make sure the Data Engine page is shared with your portal connection."
      : r.status === 429 ? "Notion is busy. Try again in a moment."
      : j.message || "Notion returned an error.";
    throw new HttpErr(r.status === 429 ? 503 : 502, msg);
  }
  return j;
}

async function query(ds: string, filter: unknown, props: string[]) {
  const qs = props.map((p) => "filter_properties=" + encodeURIComponent(p)).join("&");
  const out: any[] = [];
  let cursor: string | undefined, guard = 0;
  do {
    const j = await notion(`/data_sources/${ds}/query?${qs}`, "POST", { filter, page_size: 100, start_cursor: cursor });
    out.push(...j.results);
    cursor = j.has_more ? j.next_cursor : undefined;
  } while (cursor && ++guard < 20);
  return out;
}
const relOr = (prop: string, ids: string[]) => ({ or: ids.map((id) => ({ property: prop, relation: { contains: dashed(id) } })) });
const selName = (p: any) => p?.select?.name || p?.status?.name || "";

async function load(boards: string[]) {
  const sp = await query(DS.space, undefined, ["Space", "Status"]);
  const spaces = sp.map((p) => ({ id: nid(p.id), name: plain(p.properties.Space?.title), status: selName(p.properties.Status) }));
  const ids = boards.filter((b) => spaces.some((s) => s.id === b && s.status !== "End Contract"));
  let projects: any[] = [], tasks: any[] = [], done: any[] = [];
  if (ids.length) {
    const pr = await query(DS.proj, relOr("Space", ids), ["Project", "Status", "Space"]);
    projects = pr.map((p) => ({
      id: nid(p.id), name: plain(p.properties.Project?.title), status: selName(p.properties.Status),
      spaces: (p.properties.Space?.relation || []).map((r: any) => nid(r.id)),
    }));
    const pids = projects.filter((p) => p.status !== "End Contract").map((p) => p.id);
    if (pids.length) {
      const byProj = relOr("Projects Database", pids);
      const tr = await query(DS.task, { and: [byProj, { property: "Status", select: { does_not_equal: "Done" } }, { property: "Status", select: { does_not_equal: "Archived" } }] },
        ["Task", "Status", "Priority", "Date", "Projects Database", "NOTES"]);
      tasks = tr.map((p) => ({
        id: nid(p.id), title: plain(p.properties.Task?.title), status: selName(p.properties.Status), pri: selName(p.properties.Priority),
        dateStart: p.properties.Date?.date?.start || "", projs: (p.properties["Projects Database"]?.relation || []).map((r: any) => nid(r.id)),
        notes: plain(p.properties.NOTES?.rich_text),
      }));
      const dn = await query(DS.task, { and: [byProj, { property: "Status", select: { equals: "Done" } }] }, ["Date", "Projects Database"]);
      done = dn.map((p) => ({ dateStart: p.properties.Date?.date?.start || "", projs: (p.properties["Projects Database"]?.relation || []).map((r: any) => nid(r.id)) }));
    }
  }
  return { spaces, projects, tasks, done };
}

function taskProps(c: Record<string, unknown>) {
  const props: Record<string, unknown> = {};
  if ("title" in c) { const t = text(c.title, 500); if (!t) throw new HttpErr(400, "A task needs a name."); props.Task = { title: [{ text: { content: t } }] }; }
  if ("status" in c) { if (!STATUSES.includes(c.status as string)) throw new HttpErr(400, "Unknown status."); props.Status = { select: c.status ? { name: c.status } : null }; }
  if ("pri" in c) { if (!PRIORITIES.includes(c.pri as string)) throw new HttpErr(400, "Unknown priority."); props.Priority = { select: c.pri ? { name: c.pri } : null }; }
  if ("date" in c) { if (c.date && !isDay(c.date)) throw new HttpErr(400, "Bad date."); props.Date = { date: c.date ? { start: c.date } : null }; }
  if ("proj" in c) { if (!isId(c.proj)) throw new HttpErr(400, "Bad project."); props["Projects Database"] = { relation: [{ id: dashed(c.proj) }] }; }
  if ("notes" in c) { const n = text(c.notes, 2000); props.NOTES = { rich_text: n ? [{ text: { content: n } }] : [] }; }
  return props;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    if (req.method !== "POST") throw new HttpErr(405, "Use POST.");
    // 1. Who is calling? Only a signed-in user, and only the allowed email.
    const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!);
    const { data, error } = await sb.auth.getUser(jwt);
    if (error || !data?.user) throw new HttpErr(401, "Please sign in again.");
    const allowed = (Deno.env.get("ALLOWED_EMAIL") || "").toLowerCase().trim();
    if (allowed && (data.user.email || "").toLowerCase() !== allowed) throw new HttpErr(403, "This portal is private.");

    // 2. What do they want?
    const body = await req.json().catch(() => ({}));
    switch (body.op) {
      case "load": {
        const boards = Array.isArray(body.boards) ? body.boards.filter(isId).slice(0, 30) : [];
        return json(await load(boards));
      }
      case "update": {
        if (!isId(body.id)) throw new HttpErr(400, "Bad task id.");
        const props = taskProps(body.changes || {});
        if (!Object.keys(props).length) return json({ ok: true });
        await notion(`/pages/${dashed(body.id)}`, "PATCH", { properties: props });
        return json({ ok: true });
      }
      case "create": {
        const t = body.task || {};
        const props = taskProps({ title: t.title, status: t.status || "To-Do", proj: t.proj, ...(t.pri ? { pri: t.pri } : {}), ...(t.date ? { date: t.date } : {}) });
        const page = await notion("/pages", "POST", { parent: { type: "data_source_id", data_source_id: DS.task }, properties: props });
        return json({ id: nid(page.id) });
      }
      case "addClient": {
        const name = text(body.name, 120);
        if (!name) throw new HttpErr(400, "A client needs a name.");
        const space = await notion("/pages", "POST", {
          parent: { type: "data_source_id", data_source_id: DS.space },
          properties: { Space: { title: [{ text: { content: name } }] }, Status: { status: { name: "Active" } } },
        });
        await notion("/pages", "POST", {
          parent: { type: "data_source_id", data_source_id: DS.proj },
          properties: {
            Project: { title: [{ text: { content: `${name}: General tasks` } }] },
            Status: { select: { name: "Active" } },
            Space: { relation: [{ id: space.id }] },
          },
        });
        return json({ id: nid(space.id) });
      }
      default:
        throw new HttpErr(400, "Unknown request.");
    }
  } catch (e) {
    const status = e instanceof HttpErr ? e.status : 500;
    return json({ error: e instanceof Error ? e.message : "Something went wrong." }, status);
  }
});
