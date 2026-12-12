import { DurableObject } from "cloudflare:workers"; // 必须最先导入：DO 基类来自此模块

// ypm-comments — 匿名评论 + 点赞后端（YesPlayMusic 插件汇总站）
// Cloudflare Worker + Durable Object。无 KV/R2 绑定，数据存 DO 内部存储。
//
// 设计目标：完全匿名、无需登录。防滥用靠 IP 限流 + 每条评论每 IP 只能赞一次。
// Cloudflare 自动给请求加 cf-connecting-ip 头（Worker 默认开启），据此取真实 IP。
//
// API：
//   GET  /api/health                          → { ok: true, count }
//   GET  /api/comments?plugin_id=owner/repo   → 某个插件的评论列表
//   GET  /api/data                            → 全量（按插件分组），网页一次性拉
//   POST /api/comments  {pluginId,text,author} → 匿名发评论
//   POST /api/like      {commentId}           → 点赞（同 IP 同评论只生效一次）
//   POST /api/delete    {commentId}           → 删自己的评论（按 IP 校验）
// CORS: *（网页与 YesPlayMusic 插件沙箱都要调）

// 运行时自检：若构建环境没能注入 DurableObject，抛清晰错误而非晦涩的
// "DurableObject is not defined"。正常情况下不会触发（import 失败会直接模块加载失败）。
if (typeof DurableObject === "undefined") {
  throw new Error("DurableObject 未定义：请确认 wrangler >= 3.55（推荐 4.x），且 import 来自 cloudflare:workers");
}

const MAX_TEXT = 500;
const MAX_AUTHOR = 24;
const RATE_CREATE = 10; // 每个 IP 每小时最多发多少条评论
const RATE_LIKE = 60; // 每个 IP 每小时最多点赞多少次
const RATE_WINDOW = 3600 * 1000;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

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

// ---------------------------------------------------------------------------
// 存储：每条评论一个 key（comment:<id>），另有一个 index 存 id 列表。
// DO 的 storage.kv 单个 value 上限 1MB，所以不能把整个数据集塞进一个 value。
// ---------------------------------------------------------------------------
export class CommentStore extends DurableObject {
  // 注意：Durable Object 没有 init() 生命周期钩子！
  // 初始化必须在 constructor(state, env) 里做（super() 之后 storage 即可用）。
  // 之前用 async init() 加载数据，但该方法从未被调用，this.ids 一直是 undefined，
  // fetch 里 this.ids.length 抛 TypeError → 请求 500 (Error 1101)。
  constructor(state, env) {
    super(state, env);
    // 基类不直接暴露 this.storage（在 this.ctx.storage），这里显式挂上，方便 this.storage.kv 使用。
    this.storage = state.storage;
    this.cache = new Map();
    this.ids = null; // null 表示尚未从持久存储加载
  }

  async _load() {
    if (this.ids !== null) return; // 同一 actor 内已加载
    const idxRaw = await this.storage.kv.get("index");
    this.ids = idxRaw ? JSON.parse(idxRaw) : [];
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
    const limit = kind === "create" ? RATE_CREATE : RATE_LIKE;
    const ok = b.n < limit;
    b.n = b.n + 1;
    r[ip] = b;
    return ok;
  }

  async fetch(request) {
    await this._load(); // fetch 可能先于任何初始化被调用，必须先加载索引
    const url = new URL(request.url);
    const ip = ipOf(request);
    if (request.method === "GET" && url.pathname === "/api/health") {
      return json({ ok: true, ver: "v2", count: this.ids.length });
    }
    if (request.method === "GET" && url.pathname === "/api/comments") {
      return this._list(url.searchParams.get("plugin_id"));
    }
    if (request.method === "GET" && url.pathname === "/api/data") return this._data();
    if (request.method === "POST" && url.pathname === "/api/comments") {
      return this._create(request, ip);
    }
    if (request.method === "POST" && url.pathname === "/api/like") {
      return this._like(request, ip);
    }
    if (request.method === "POST" && url.pathname === "/api/delete") {
      return this._removeComment(request, ip);
    }
    return err("not found", 404);
  }

  async _list(pluginId) {
    const all = await this._allComments();
    const list = all
      .filter((c) => !pluginId || c.pluginId === pluginId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((c) => publicOf(c));
    return json({ comments: list });
  }

  async _data() {
    const all = await this._allComments();
    const byPlugin = {};
    for (const c of all) {
      const p = publicOf(c);
      (byPlugin[c.pluginId] ||= []).push(p);
    }
    for (const k of Object.keys(byPlugin)) {
      byPlugin[k].sort((a, b) => b.createdAt - a.createdAt);
    }
    return json({ generatedAt: new Date().toISOString(), plugins: byPlugin });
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
      likes: 0,
      likedBy: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await this._put(c);
    return json({ comment: publicOf(c) }, 201);
  }

  async _like(request, ip) {
    let body;
    try {
      body = await request.json();
    } catch {
      return err("body 不是 JSON");
    }
    const id = String(body.commentId || "");
    const c = await this._get(id);
    if (!c) return err("评论不存在", 404);
    if (c.likedBy.includes(ip)) return json({ likes: c.likes, already: true });
    if (!this._allowed(ip, "like")) return err("点赞太频繁", 429);
    c.likedBy.push(ip);
    c.likes += 1;
    c.updatedAt = Date.now();
    await this._put(c);
    return json({ likes: c.likes });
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

function publicOf(c) {
  return {
    id: c.id,
    pluginId: c.pluginId,
    author: c.author || "匿名用户",
    text: c.text,
    likes: c.likes || 0,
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
