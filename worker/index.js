import { DurableObject } from "cloudflare:workers"; // 必须最先导入：DO 基类来自此模块

// ypm-comments — 匿名评论 + 插件评分后端（YesPlayMusic 插件汇总站）
// Cloudflare Worker + Durable Object。无 KV/R2 绑定，数据存 DO 内部存储。
//
// 设计目标：完全匿名、无需登录。防滥用靠 IP 限流 + 每个 IP 每插件只能评一次（可改分）。
// Cloudflare 自动给请求加 cf-connecting-ip 头（Worker 默认开启），据此取真实 IP。
// 评分不存明文 IP（存 hash），评论按 IP 绑定用于「只能删自己的」。
//
// API：
//   GET  /api/health                        → { ok, ver, count }
//   GET  /api/comments?plugin_id=owner/repo  → 某个插件的评论列表
//   GET  /api/ratings                        → 全量评分 { pid: {avg, count} }
//   GET  /api/data                           → 全量（评论 + 评分），网页一次性拉
//   POST /api/comments {pluginId,text,author} → 匿名发评论
//   POST /api/rate     {pluginId,score}       → 给插件打分（1-5）
//   POST /api/delete   {commentId}           → 删自己的评论（按 IP 校验）
// CORS: *（网页与 YesPlayMusic 插件沙箱都要调）

const MAX_TEXT = 500;
const MAX_AUTHOR = 24;
const RATE_CREATE = 10; // 每个 IP 每小时最多发多少条评论
const RATE_RATE = 60; // 每个 IP 每小时最多评分多少次
const RATE_WINDOW = 3600 * 1000;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const MIN_SCORE = 1;
const MAX_SCORE = 5;

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") return preflight();
    const id = env.COMMENTS.idFromName("main");
    const store = await env.COMMENTS.get(id);
    // DO 内 json() 已带上 CORS 头；不要再改 res.headers（跨边界后只读）。
    return store.fetch(request);
  },
};

function preflight() {
  const h = new Headers();
  h.set("access-control-allow-origin", "*");
  h.set("access-control-allow-methods", "GET, POST, OPTIONS");
  h.set("access-control-allow-headers", "content-type");
  h.set("access-control-max-age", "86400");
  return new Response(null, { status: 204, headers: h });
}

function json(body, status = 200) {
  // CORS 头在这里就设置好：DO fetch 返回的 Response 跨边界后 headers 只读，
  // 外层再去 res.headers.set() 会抛 "Can't modify immutable headers"。
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "content-type",
      "access-control-max-age": "86400",
    },
  });
}

function err(message, status = 400) {
  return json({ error: message }, status);
}

function ipOf(request) {
  const raw =
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for") ||
    "";
  return raw.split(",")[0].trim() || "unknown";
}

// 评分只存 IP 的 hash，避免评分记录里出现明文 IP
function ipHash(ip) {
  let h = 5381;
  for (let i = 0; i < ip.length; i++) h = ((h << 5) + h + ip.charCodeAt(i)) | 0;
  return "h" + (h >>> 0).toString(16);
}

function avgOf(by) {
  const v = Object.values(by);
  if (!v.length) return 0;
  return Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10;
}

export class CommentStore extends DurableObject {
  constructor(state, env) {
    super(state, env);
    // 基类不直接暴露 this.storage（在 this.ctx.storage），这里显式挂上。
    this.storage = state.storage;
    this.cache = new Map();
    this.ids = null; // 评论 id 列表（null = 未加载）
    this.ratingIds = null; // 被评过分的 pluginId 列表
  }

  async _load() {
    if (this.ids !== null) return;
    const idxRaw = await this.storage.kv.get("index");
    this.ids = idxRaw ? JSON.parse(idxRaw) : [];
    const rIdx = await this.storage.kv.get("ratingindex");
    this.ratingIds = rIdx ? JSON.parse(rIdx) : [];
  }

  async _put(c) {
    await this.storage.kv.put("comment:" + c.id, JSON.stringify(c));
    this.cache.set(c.id, c);
    if (!this.ids.includes(c.id)) {
      this.ids.push(c.id);
      await this.storage.kv.put("index", JSON.stringify(this.ids));
    }
  }

  async _remove(id) {
    await this.storage.kv.delete("comment:" + id);
    this.cache.delete(id);
    this.ids = this.ids.filter((x) => x !== id);
    await this.storage.kv.put("index", JSON.stringify(this.ids));
  }

  async _get(id) {
    if (this.cache.has(id)) return this.cache.get(id);
    const raw = await this.storage.kv.get("comment:" + id);
    const c = raw ? JSON.parse(raw) : null;
    if (c) this.cache.set(id, c);
    return c;
  }

  async _allComments() {
    const out = [];
    for (const id of this.ids) {
      const c = await this._get(id);
      if (c) out.push(c);
    }
    return out;
  }

  _allowed(ip, kind) {
    const r = (this.rate ||= {});
    let b = r[ip];
    const now = Date.now();
    if (!b || now - b.t > RATE_WINDOW) b = { n: 0, t: now };
    const limit = kind === "create" ? RATE_CREATE : RATE_RATE;
    const ok = b.n < limit;
    b.n = b.n + 1;
    r[ip] = b;
    return ok;
  }

  async fetch(request) {
    await this._load();
    const url = new URL(request.url);
    const ip = ipOf(request);
    if (request.method === "GET" && url.pathname === "/api/health") {
      return json({ ok: true, ver: "v4", count: this.ids.length });
    }
    if (request.method === "GET" && url.pathname === "/api/comments") {
      return this._list(url.searchParams.get("plugin_id"), ip);
    }
    if (request.method === "GET" && url.pathname === "/api/ratings") {
      return this._ratings();
    }
    if (request.method === "GET" && url.pathname === "/api/data") return this._data(ip);
    if (request.method === "POST" && url.pathname === "/api/comments") {
      return this._create(request, ip);
    }
    if (request.method === "POST" && url.pathname === "/api/rate") {
      return this._rate(request, ip);
    }
    if (request.method === "POST" && url.pathname === "/api/comment-like") {
      return this._commentLike(request, ip);
    }
    if (request.method === "POST" && url.pathname === "/api/delete") {
      return this._removeComment(request, ip);
    }
    return err("not found", 404);
  }

  async _list(pluginId, ip) {
    const all = await this._allComments();
    const list = all
      .filter((c) => !pluginId || c.pluginId === pluginId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((c) => publicOf(c, ip));
    return json({ comments: list });
  }

  async _ratings() {
    return json({ ratings: await this._ratingsMap() });
  }

  async _ratingsMap() {
    const out = {};
    for (const pid of this.ratingIds) {
      const raw = await this.storage.kv.get("rating:" + pid);
      if (!raw) continue;
      const by = JSON.parse(raw).by || {};
      const v = Object.values(by);
      out[pid] = { avg: avgOf(by), count: v.length };
    }
    return out;
  }

  async _data(ip) {
    const all = await this._allComments();
    const byPlugin = {};
    for (const c of all) {
      const p = publicOf(c, ip);
      (byPlugin[c.pluginId] ||= []).push(p);
    }
    for (const k of Object.keys(byPlugin)) {
      byPlugin[k].sort((a, b) => b.createdAt - a.createdAt);
    }
    return json({ generatedAt: new Date().toISOString(), plugins: byPlugin, ratings: await this._ratingsMap() });
  }

  // 给插件打分：1-5 分，同 IP 同插件只能评一次（可反复改分）
  async _rate(request, ip) {
    let body;
    try {
      body = await request.json();
    } catch {
      return err("body 不是 JSON");
    }
    const pluginId = String(body.pluginId || "");
    const score = Number(body.score);
    if (!REPO_RE.test(pluginId)) return err("pluginId 必须是 owner/repo");
    if (!Number.isFinite(score) || score < MIN_SCORE || score > MAX_SCORE || Math.floor(score) !== score) {
      return err("score 必须是 " + MIN_SCORE + "-" + MAX_SCORE + " 的整数");
    }
    if (!this._allowed(ip, "like")) return err("评分太频繁", 429);

    const key = "rating:" + pluginId;
    const raw = await this.storage.kv.get(key);
    const st = raw ? JSON.parse(raw) : { pluginId, by: {} };
    st.by[ipHash(ip)] = score;
    await this.storage.kv.put(key, JSON.stringify(st));

    if (!this.ratingIds.includes(pluginId)) {
      this.ratingIds.push(pluginId);
      await this.storage.kv.put("ratingindex", JSON.stringify(this.ratingIds));
    }
    const v = Object.values(st.by);
    return json({ pluginId, score, avg: avgOf(st.by), count: v.length });
  }

  // 评论点赞/取消（on=true 赞，on=false 取消），按 IP 去重
  async _commentLike(request, ip) {
    let body;
    try {
      body = await request.json();
    } catch {
      return err("body 不是 JSON");
    }
    const id = String(body.commentId || "");
    const on = !!body.on;
    const c = await this._get(id);
    if (!c) return err("评论不存在", 404);
    if (!this._allowed(ip, "like")) return err("操作太频繁", 429);

    const likedBy = c.likedBy || [];
    const has = likedBy.includes(ip);
    if (on && !has) {
      likedBy.push(ip);
    } else if (!on && has) {
      const idx = likedBy.indexOf(ip);
      if (idx >= 0) likedBy.splice(idx, 1);
    }
    c.likedBy = likedBy;
    c.updatedAt = Date.now();
    await this._put(c);
    return json({ likes: likedBy.length, liked: likedBy.includes(ip) });
  }

  async _create(request, ip) {
    let body;
    try {
      body = await request.json();
    } catch {
      return err("body 不是 JSON");
    }
    const pluginId = String(body.pluginId || "");
    const text = String(body.text || "").trim();
    const author = String(body.author || "").trim().slice(0, MAX_AUTHOR);
    if (!REPO_RE.test(pluginId)) return err("pluginId 必须是 owner/repo");
    if (!text || text.length > MAX_TEXT) return err("text 必填，且不超过 " + MAX_TEXT);

    if (!this._allowed(ip, "create")) return err("提交太频繁，请稍后再试", 429);

    // 去重：同一 IP 相同内容不重复入库
    for (const id of this.ids) {
      const c = await this._get(id);
      if (c && c.ip === ip && c.text === text) {
        return json({ comment: publicOf(c), duplicate: true }, 200);
      }
    }

    const c = {
      id: newId(),
      pluginId,
      author,
      text,
      ip,
      likedBy: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await this._put(c);
    return json({ comment: publicOf(c) }, 201);
  }

  async _removeComment(request, ip) {
    let body;
    try {
      body = await request.json();
    } catch {
      return err("body 不是 JSON");
    }
    const id = String(body.commentId || "");
    const c = await this._get(id);
    if (!c) return err("评论不存在", 404);
    if (c.ip !== ip) return err("只能删除自己的评论", 403);
    await this._remove(id);
    return json({ deleted: id });
  }
}

function publicOf(c, ip) {
  const likedBy = c.likedBy || [];
  return {
    id: c.id,
    pluginId: c.pluginId,
    author: c.author || "匿名用户",
    text: c.text,
    likes: likedBy.length,
    liked: !!ip && likedBy.includes(ip),
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

function newId() {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let s = "";
  for (let i = 0; i < 10; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return "c_" + s;
}
