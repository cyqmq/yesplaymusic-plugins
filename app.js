// YesPlayMusic 音源插件汇总页 —— 运行时逻辑
//
// 主来源：build.js 生成的 plugins.json（合并策展 + GitHub 话题，已解析好每个仓库的 logo）。
// 兜底来源：GitHub Search API（topic:yesplaymusic-plugin）+ curated.json，此时 logo 由 <img> 回退解析。

const GITHUB = "https://api.github.com";
const TOPIC = "yesplaymusic-plugin";
const PLAYER_REPO = "qier222/YesPlayMusic";

async function fetchJson(url) {
  const res = await fetch(url, { headers: { Accept: "application/vnd.github+json" } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

// 生成数据（已含 logo）→ 卡片字段
function fromGenerated(p) {
  return {
    repo: p.repo,
    name: p.name || p.repo.split("/")[1],
    desc: p.desc || "",
    stars: p.stars ?? 0,
    author: p.author || p.repo.split("/")[0],
    logo: p.logo || "",
    license: p.license || "",
    updated: p.updated || "",
    url: p.url || `https://github.com/${p.repo}`,
    install: p.install || `github.com/${p.repo}`,
    official: !!p.official,
    category: p.category || "其他"
  };
}

// 兜底：实时仓库 → 卡片字段
function fromRepo(repo) {
  const full = repo.full_name;
  const k = KNOWN[full] || {};
  return {
    repo: full,
    name: k.name || repo.name || full,
    desc: k.desc || repo.description || "",
    stars: repo.stargazers_count ?? 0,
    author: (repo.owner && repo.owner.login) || full.split("/")[0],
    logo: "",
    avatar: (repo.owner && repo.owner.avatar_url) || "",
    license: (repo.license && repo.license.spdx_id) || "",
    updated: repo.updated_at || "",
    url: repo.html_url || `https://github.com/${full}`,
    install: `github.com/${full}`,
    official: (repo.owner && repo.owner.login) === "qier222",
    category: k.category || "其他"
  };
}

// 兜底：策展条目 → 卡片字段
function fromCurated(c) {
  const repo = c.repo;
  const k = KNOWN[repo] || {};
  const author = c.author || repo.split("/")[0];
  return {
    repo,
    name: k.name || c.name || repo.split("/")[1],
    desc: k.desc || c.desc || "",
    stars: c.stars ?? 0,
    author,
    logo: c.logo || c.icon || c.avatar || "",
    avatar: c.avatar || "",
    license: c.license || "",
    updated: c.updated || "",
    url: c.url || `https://github.com/${repo}`,
    install: c.install || `github.com/${repo}`,
    official: c.official ?? author === "qier222",
    category: k.category || c.category || "其他"
  };
}

function merge(curated, topic) {
  const map = new Map();
  for (const c of curated) map.set(c.repo, fromCurated(c));
  for (const repo of topic) {
    const item = fromRepo(repo);
    const cur = map.get(item.repo);
    if (cur) {
      cur.stars = item.stars;
      cur.license = cur.license || item.license;
      cur.updated = item.updated || cur.updated;
    } else {
      map.set(item.repo, item);
    }
  }
  return [...map.values()].filter((x) => x.repo !== PLAYER_REPO);
}

async function loadPrimary() {
  try {
    const d = await fetchJson("plugins.json");
    if (d.plugins && d.plugins.length) return d.plugins.map(fromGenerated);
  } catch {
    // 忽略，走兜底
  }
  return null;
}

async function loadFallback() {
  let curated = [];
  let topic = [];
  try {
    curated = (await fetchJson("curated.json")).curated || [];
  } catch {
    // 忽略
  }
  try {
    const d = await fetchJson(`${GITHUB}/search/repositories?q=topic:${TOPIC}&sort=stars&order=desc&per_page=100`);
    topic = d.items || [];
  } catch {
    // 忽略
  }
  return merge(curated, topic);
}

function iconSources(item) {
  if (item.logo) return [item.logo];
  const base = `https://raw.githubusercontent.com/${item.repo}/HEAD/`;
  return [base + "icon.png", base + "icon.jpg", base + "icon.webp", item.avatar].filter(Boolean);
}

function formatStars(n) {
  if (n >= 1000) return (n / 1000).toFixed(n >= 10000 ? 0 : 1) + "k";
  return String(n);
}

function formatTime(iso) {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return "";
  const diff = Date.now() - t.getTime();
  const day = 86400000;
  if (diff < day) return "今天更新";
  if (diff < 30 * day) return `${Math.floor(diff / day)} 天前更新`;
  if (diff < 365 * day) return `${Math.floor(diff / (30 * day))} 个月前更新`;
  return `${Math.floor(diff / (365 * day))} 年前更新`;
}

function makeIcon(item) {
  const img = document.createElement("img");
  img.className = "card-icon";
  img.alt = item.name;
  img.loading = "lazy";
  const sources = iconSources(item);
  let idx = 0;
  img.src = sources[0];
  img.onerror = () => {
    idx += 1;
    if (idx < sources.length) {
      img.src = sources[idx];
    } else {
      img.onerror = null;
      img.style.visibility = "hidden";
    }
  };
  return img;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
}

// ---------------------------------------------------------------------------
// 社交：插件评分（1-5 星，匿名）+ 评论（匿名）
// 后端是 Cloudflare Worker（见仓库 worker/），完全匿名、无需登录。
// 评分/评论按插件（repo）维度存储，网页与 YesPlayMusic 插件共用同一 API。
// ---------------------------------------------------------------------------
const COMMENTS_API = "https://yesplaymusic.myeeee.de5.net";
let SOCIAL = { plugins: {}, ratings: {} }; // 评论 + 评分缓存

async function loadSocial() {
  try {
    const r = await fetch(COMMENTS_API + "/api/data?_t=" + Date.now(), { cache: "no-cache" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const d = await r.json();
    SOCIAL = { plugins: d.plugins || {}, ratings: d.ratings || {} };
  } catch {
    SOCIAL = { plugins: {}, ratings: {} };
  }
}

async function apiPost(path, payload) {
  try {
    const r = await fetch(COMMENTS_API + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, body };
  } catch {
    return { ok: false, status: 0, body: { error: "网络错误" } };
  }
}

function fmtCommentTime(ts) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const diff = Date.now() - ts;
  if (diff < 60000) return "刚刚";
  if (diff < 3600000) return Math.floor(diff / 60000) + " 分钟前";
  if (diff < 86400000) return Math.floor(diff / 3600000) + " 小时前";
  if (diff < 30 * 86400000) return Math.floor(diff / 86400000) + " 天前";
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function renderRating(el, pid) {
  const r = SOCIAL.ratings[pid] || { avg: 0, count: 0 };
  let rated = 0;
  try { rated = JSON.parse(localStorage.getItem("ypm_rated") || "{}")[pid] || 0; } catch {}
  const stars = el.querySelector(".rating-stars");
  for (const btn of stars.children) {
    const s = Number(btn.dataset.score);
    btn.classList.toggle("on", s <= Math.round(r.avg));
    btn.classList.toggle("mine", s === rated);
  }
  const info = el.querySelector(".rating-info");
  info.textContent = r.count
    ? `★ ${r.avg} · ${r.count} 人${rated ? `（你评了 ${rated} 星）` : ""}`
    : rated
      ? `你评了 ${rated} 星`
      : "还没有人评分";
}

function renderComments(listEl, pid, countEl) {
  const list = SOCIAL.plugins[pid] || [];
  countEl.textContent = "💬 " + list.length;
  listEl.innerHTML = "";
  if (!list.length) {
    const li = document.createElement("li");
    li.className = "c-none";
    li.textContent = "还没有评论，来抢沙发～";
    listEl.appendChild(li);
    return;
  }
  for (const c of list.slice(0, 10)) {
    const li = document.createElement("li");
    const head = document.createElement("div");
    head.className = "c-head";
    const name = document.createElement("b");
    name.textContent = c.author || "匿名用户";
    head.appendChild(name);
    const like = document.createElement("button");
    like.className = "c-like" + (c.liked ? " on" : "");
    like.type = "button";
    like.textContent = "👍 " + (c.likes || 0);
    like.onclick = async () => {
      const on = !c.liked;
      const res = await apiPost("/api/comment-like", { commentId: c.id, on });
      if (!res.ok) { alert(res.body.error || "操作失败"); return; }
      c.likes = res.body.likes;
      c.liked = !!res.body.liked;
      renderComments(listEl, pid, countEl);
    };
    head.appendChild(like);
    const time = document.createElement("span");
    time.textContent = fmtCommentTime(c.createdAt);
    head.appendChild(time);
    const p = document.createElement("p");
    p.textContent = c.text;
    li.appendChild(head);
    li.appendChild(p);
    listEl.appendChild(li);
  }
}

function attachSocial(item) {
  const pid = item.repo;
  const box = document.createElement("div");
  box.className = "card-social";

  // —— 评分 ——
  const rating = document.createElement("div");
  rating.className = "rating";
  const stars = document.createElement("span");
  stars.className = "rating-stars";
  stars.title = "给这个插件打分（1-5 星，匿名，每人一次可改）";
  for (let i = 1; i <= 5; i++) {
    const s = document.createElement("button");
    s.className = "star";
    s.type = "button";
    s.textContent = "★";
    s.dataset.score = i;
    s.onclick = async () => {
      const res = await apiPost("/api/rate", { pluginId: pid, score: i });
      if (!res.ok) { alert(res.body.error || "评分失败"); return; }
      SOCIAL.ratings[pid] = { avg: res.body.avg, count: res.body.count };
      try {
        const stored = JSON.parse(localStorage.getItem("ypm_rated") || "{}");
        stored[pid] = i;
        localStorage.setItem("ypm_rated", JSON.stringify(stored));
      } catch {}
      renderRating(rating, pid);
    };
    stars.appendChild(s);
  }
  const info = document.createElement("span");
  info.className = "rating-info";
  rating.appendChild(stars);
  rating.appendChild(info);
  box.appendChild(rating);
  renderRating(rating, pid);

  // —— 评论 ——
  const commentBtn = document.createElement("button");
  commentBtn.className = "btn social-comment";
  commentBtn.type = "button";
  commentBtn.textContent = "💬 0";
  box.appendChild(commentBtn);

  const commentBox = document.createElement("div");
  commentBox.className = "comment-box";
  commentBox.hidden = true;

  const listEl = document.createElement("ul");
  listEl.className = "comment-list";
  commentBox.appendChild(listEl);

  const author = document.createElement("input");
  author.className = "c-author";
  author.type = "text";
  author.maxLength = 24;
  author.placeholder = "昵称（可空）";
  try { author.value = localStorage.getItem("ypm_author") || ""; } catch {}

  const textarea = document.createElement("textarea");
  textarea.className = "c-text";
  textarea.maxLength = 500;
  textarea.placeholder = "说点什么…（最多 500 字）";

  const submit = document.createElement("button");
  submit.className = "btn primary c-submit";
  submit.type = "button";
  submit.textContent = "发布评论";

  const row = document.createElement("div");
  row.className = "comment-input";
  row.appendChild(author);
  row.appendChild(textarea);
  row.appendChild(submit);
  commentBox.appendChild(row);

  submit.onclick = async () => {
    const text = textarea.value.trim();
    if (!text) { alert("请输入评论内容"); return; }
    const authorName = author.value.trim();
    try { if (authorName) localStorage.setItem("ypm_author", authorName); } catch {}
    const res = await apiPost("/api/comments", { pluginId: pid, text, author: authorName });
    if (!res.ok) { alert(res.body.error || "发布失败"); return; }
    textarea.value = "";
    SOCIAL.plugins[pid] = [res.body.comment, ...(SOCIAL.plugins[pid] || [])];
    renderComments(listEl, pid, commentBtn);
  };

  commentBtn.onclick = () => {
    commentBox.hidden = !commentBox.hidden;
    if (!commentBox.hidden) renderComments(listEl, pid, commentBtn);
  };

  box.appendChild(commentBox);
  renderComments(listEl, pid, commentBtn);
  return box;
}

function makeCard(item) {
  const card = document.createElement("article");
  card.className = "card";
  card.dataset.official = item.official ? "1" : "0";

  const head = document.createElement("div");
  head.className = "card-head";
  head.appendChild(makeIcon(item));

  const titleBox = document.createElement("div");
  titleBox.className = "card-title";
  const name = document.createElement("p");
  name.className = "card-name";
  name.textContent = item.name;
  if (item.official) {
    const badge = document.createElement("span");
    badge.className = "card-badge";
    badge.textContent = "官方";
    name.appendChild(badge);
  }
  const repo = document.createElement("p");
  repo.className = "card-repo";
  repo.textContent = item.repo;
  titleBox.appendChild(name);
  titleBox.appendChild(repo);
  head.appendChild(titleBox);
  card.appendChild(head);

  const desc = document.createElement("p");
  desc.className = "card-desc";
  desc.textContent = item.desc || "（暂无描述）";
  card.appendChild(desc);

  const meta = document.createElement("div");
  meta.className = "card-meta";
  if (item.category && item.category !== "其他") {
    const cat = document.createElement("span");
    cat.className = "meta-item cat";
    cat.textContent = item.category;
    meta.appendChild(cat);
  }
  if (item.author) {
    const author = document.createElement("a");
    author.className = "meta-item author";
    author.href = "https://github.com/" + encodeURIComponent(item.author);
    author.target = "_blank";
    author.rel = "noopener";
    author.title = "打开作者主页，查看他/她的全部插件";
    author.textContent = "@" + item.author;
    meta.appendChild(author);
  }
  const star = document.createElement("span");
  star.className = "meta-item stars";
  star.textContent = `\u2605 ${formatStars(item.stars)}`;
  meta.appendChild(star);
  if (item.license) {
    const lic = document.createElement("span");
    lic.className = "meta-item";
    lic.textContent = item.license;
    meta.appendChild(lic);
  }
  if (item.updated) {
    const upd = document.createElement("span");
    upd.className = "meta-item";
    upd.textContent = formatTime(item.updated);
    meta.appendChild(upd);
  }
  card.appendChild(meta);

  const actions = document.createElement("div");
  actions.className = "card-actions";
  const copyBtn = document.createElement("button");
  copyBtn.className = "btn primary";
  copyBtn.textContent = "复制安装链接";
  copyBtn.onclick = async () => {
    await copyText(item.install);
    const old = copyBtn.textContent;
    copyBtn.textContent = "已复制 ✓";
    setTimeout(() => { copyBtn.textContent = old; }, 1600);
  };
  const mirrorBtn = document.createElement("button");
  mirrorBtn.className = "btn";
  mirrorBtn.textContent = "复制镜像链接";
  mirrorBtn.onclick = async () => {
    const old = mirrorBtn.textContent;
    mirrorBtn.textContent = "测速中…";
    mirrorBtn.disabled = true;
    try {
      const base = await pickFastestMirror();
      if (!base) {
        alert("暂无可用镜像：请先在「网络诊断 · 测速」里开始测试；也可直接用直连的 github.com 链接。");
        return;
      }
      const link = `${base}/https://github.com/${item.repo}`;
      await copyText(link);
      alert(`已复制镜像加速链接：\n${link}\n\n${MIRROR_NOTE}`);
    } finally {
      mirrorBtn.disabled = false;
      mirrorBtn.textContent = "已复制 ✓";
      setTimeout(() => { mirrorBtn.textContent = old; }, 1600);
    }
  };
  const ghBtn = document.createElement("button");
  ghBtn.className = "btn";
  ghBtn.textContent = "查看仓库";
  ghBtn.onclick = () => window.open(item.url, "_blank", "noopener");
  actions.appendChild(copyBtn);
  actions.appendChild(mirrorBtn);
  actions.appendChild(ghBtn);
  card.appendChild(actions);
  card.appendChild(attachSocial(item));

  return card;
}

function showEmpty(el, text) {
  el.innerHTML = "";
  const p = document.createElement("p");
  p.className = "empty";
  p.textContent = text;
  el.appendChild(p);
}

let ALL = [];
let filter = "all";
let categoryFilter = "all"; // 分类：all / 音源 / 媒体库 / 功能 / 汇总 / 其他
let authorFilter = ""; // 来自 ?author=xxx：只显示该作者的插件

function applyFilter() {
  const q = (document.getElementById("search").value || "").trim().toLowerCase();
  const el = document.getElementById("list");
  el.innerHTML = "";
  const visible = ALL.filter((item) => {
    if (filter === "official" && !item.official) return false;
    if (filter === "community" && item.official) return false;
    if (categoryFilter !== "all" && item.category !== categoryFilter) return false;
    if (authorFilter && item.author !== authorFilter) return false;
    if (!q) return true;
    return (
      item.name.toLowerCase().includes(q) ||
      item.desc.toLowerCase().includes(q) ||
      item.repo.toLowerCase().includes(q) ||
      item.author.toLowerCase().includes(q) ||
      (item.category || "").toLowerCase().includes(q)
    );
  });
  if (!visible.length) {
    showEmpty(el, q ? "没有匹配的插件" : "暂无插件数据");
  } else {
    for (const item of visible) el.appendChild(makeCard(item));
  }
  document.getElementById("stats").textContent = `${visible.length} / ${ALL.length} 个插件`;
  document.getElementById("section-title").textContent = authorFilter
    ? `作者 ${authorFilter} 的插件`
    : categoryFilter !== "all"
      ? categoryFilter
      : filter === "official"
        ? "官方插件"
        : filter === "community"
          ? "社区插件"
          : "全部插件";
}

// ---------------------------------------------------------------------------
// 网络诊断：GitHub 各端点的延迟/测速 + 常用加速镜像的连通性
// 直连类（本站/raw/api/jsDelivr）带 CORS，可流式读响应体算真实下载速度；
// 第三方加速代理基本没有 CORS 头，浏览器读不到响应体，只能测「连通 + 耗时」。
// ---------------------------------------------------------------------------
const DIAG_TIMEOUT = 15000;
const DIAG_RAW = "https://raw.githubusercontent.com/cyqmq/yesplaymusic-plugins/HEAD/plugins.json";
// 加速镜像地址变化很快（公益维护、常换域名），这里按 2026-12 实测仍可用的几条维护。
const DIAG_NODES = [
  { label: "本站 plugins.json", type: "直连", url: "./plugins.json" },
  { label: "raw.githubusercontent", type: "直连", url: DIAG_RAW },
  {
    label: "api.github.com",
    type: "直连",
    url:
      "https://api.github.com/search/repositories?q=topic:yesplaymusic-plugin&sort=stars&order=desc&per_page=100"
  },
  { label: "github.com 网页", type: "直连", url: "https://github.com/cyqmq/yesplaymusic-plugins", mode: "no-cors" },
  { label: "cdn.jsdelivr.net", type: "CDN", url: "https://cdn.jsdelivr.net/gh/cyqmq/yesplaymusic-plugins@main/plugins.json" },
  { label: "gh-proxy.com", type: "代理", url: "https://gh-proxy.com/" + DIAG_RAW, mode: "no-cors" },
  { label: "ghfast.top", type: "代理", url: "https://ghfast.top/" + DIAG_RAW, mode: "no-cors" },
  { label: "ghproxy.net", type: "代理", url: "https://ghproxy.net/" + DIAG_RAW, mode: "no-cors" },
  { label: "v6.gh-proxy.org", type: "代理", url: "https://v6.gh-proxy.org/" + DIAG_RAW, mode: "no-cors" },
  { label: "cdn.gh-proxy.org", type: "代理", url: "https://cdn.gh-proxy.org/" + DIAG_RAW, mode: "no-cors" },
  { label: "cdn.gh-proxy.com", type: "代理", url: "https://cdn.gh-proxy.com/" + DIAG_RAW, mode: "no-cors" },
  { label: "gh-proxy.gdpicp.top", type: "代理", url: "https://gh-proxy.gdpicp.top/" + DIAG_RAW, mode: "no-cors" }
];

function formatSpeed(bytes, ms) {
  if (!bytes || ms <= 0) return "—";
  const mbps = bytes / 1048576 / (ms / 1000);
  if (mbps >= 1) return mbps.toFixed(2) + " MB/s";
  return (bytes / 1024 / (ms / 1000)).toFixed(1) + " KB/s";
}

// AbortController 比 AbortSignal.timeout 兼容性更好（旧浏览器没有 timeout）
function diagAbort() {
  const c = new AbortController();
  setTimeout(() => c.abort(), DIAG_TIMEOUT);
  return c.signal;
}

async function probeNode(node) {
  // cache-bust：CDN/代理会缓存，加查询串保证每次都真实下载
  const sep = node.url.includes("?") ? "&" : "?";
  const url = node.url + sep + "_diag=" + Date.now() + Math.random().toFixed(6);
  const t0 = performance.now();
  const signal = diagAbort();
  const init = node.mode === "no-cors"
    ? { mode: "no-cors", redirect: "follow", signal }
    : { mode: "cors", redirect: "follow", cache: "no-cache", signal };
  try {
    const res = await fetch(url, init);
    const tHead = performance.now();
    if (node.mode === "no-cors") {
      // opaque 响应：读不到状态与字节数，但下载确实走完了，耗时可作为快慢参考
      return { node, ok: true, status: 0, latency: null, total: Math.round(tHead - t0), speed: null, note: "连通（无 CORS，读不到响应体）" };
    }
    let bytes = 0;
    const reader = res.body ? res.body.getReader() : null;
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
      }
    }
    const tEnd = performance.now();
    const ok = res.status >= 200 && res.status < 400;
    return {
      node,
      ok,
      status: res.status,
      latency: Math.round(tHead - t0),
      total: Math.round(tEnd - t0),
      speed: ok && bytes > 0 ? formatSpeed(bytes, tEnd - t0) : "—",
      bytes,
      note: "HTTP " + res.status
    };
  } catch (e) {
    const tEnd = performance.now();
    const timeout = e && (e.name === "TimeoutError" || e.name === "AbortError");
    return {
      node,
      ok: false,
      status: 0,
      latency: null,
      total: Math.round(tEnd - t0),
      speed: "—",
      note: timeout ? "超时" : (e && e.message ? e.message : "失败")
    };
  }
}

// ---------------------------------------------------------------------------
// 复制镜像加速链接：自动测速选最快可用的加速镜像，拼出镜像安装/下载链接。
// ---------------------------------------------------------------------------
const MIRROR_NOTE =
  "⚠️ 注意事项：\n" +
  "1. 镜像站是第三方中转，可能看到你下载的内容：只用于公开资源，不要带账号/Token/私密链接；\n" +
  "2. 下载可执行文件/源码后，请到原仓库核对 Release 页的校验值或文件大小；\n" +
  "3. 镜像多为公益维护，可能随时失效；若复制后下载失败，回本页重新「开始测试」选新的；\n" +
  "4. 本链接用于下载源码/压缩包；插件安装仍建议用直连的 github.com 链接。";

let fastestMirror = "";
try { fastestMirror = sessionStorage.getItem("ypm_fastest_mirror") || ""; } catch {}

async function pickFastestMirror() {
  if (fastestMirror) return fastestMirror;
  // 只测「代理」类节点（no-cors 测连通 + 耗时），选最快可达
  const nodes = DIAG_NODES.filter((n) => n.type === "代理");
  const results = await Promise.all(nodes.map((n) => probeNode(n)));
  const ok = results.filter((r) => r.ok).sort((a, b) => (a.total || 0) - (b.total || 0));
  if (!ok.length) return "";
  fastestMirror = "https://" + ok[0].node.label;
  try { sessionStorage.setItem("ypm_fastest_mirror", fastestMirror); } catch {}
  return fastestMirror;
}

function diagRow(r) {
  const tr = document.createElement("tr");
  if (r.ok) tr.classList.add("ok"); else tr.classList.add("fail");

  const cellLabel = document.createElement("td");
  const b = document.createElement("b");
  b.textContent = r.node.label;
  cellLabel.appendChild(b);
  if (r.ok) {
    const tip = document.createElement("a");
    tip.href = r.node.url;
    tip.target = "_blank";
    tip.rel = "noopener";
    tip.textContent = "打开";
    cellLabel.appendChild(document.createTextNode(" "));
    cellLabel.appendChild(tip);
  }
  tr.appendChild(cellLabel);

  const cellType = document.createElement("td");
  cellType.textContent = r.node.type;
  tr.appendChild(cellType);

  const cellStatus = document.createElement("td");
  cellStatus.textContent = (r.ok ? "✓ " : "✗ ") + (r.note || "");
  tr.appendChild(cellStatus);

  const cellLat = document.createElement("td");
  cellLat.textContent = r.latency === null ? "—" : r.latency + " ms";
  tr.appendChild(cellLat);

  const cellTotal = document.createElement("td");
  cellTotal.textContent = r.total + " ms";
  tr.appendChild(cellTotal);

  const cellSpeed = document.createElement("td");
  cellSpeed.textContent = r.speed || "—";
  tr.appendChild(cellSpeed);

  return tr;
}

async function runDiag() {
  const body = document.getElementById("diag-body");
  const status = document.getElementById("diag-status");
  const btn = document.getElementById("diag-run");
  if (btn.disabled) return;

  btn.disabled = true;
  body.innerHTML = "";
  let done = 0;
  status.textContent = `测试中… 0 / ${DIAG_NODES.length}`;

  const rows = await Promise.all(
    DIAG_NODES.map(async (node) => {
      const r = await probeNode(node);
      done += 1;
      status.textContent = `测试中… ${done} / ${DIAG_NODES.length}`;
      return r;
    })
  );

  rows.sort((a, b) => {
    if (a.ok !== b.ok) return a.ok ? -1 : 1;
    return (a.total || 0) - (b.total || 0);
  });
  rows.forEach((r) => body.appendChild(diagRow(r)));

  const okDirect = rows.find((r) => r.ok && r.node.type === "直连" && r.node.label.includes("raw"));
  const okProxy = rows.find((r) => r.ok && r.node.type === "代理");
  const directOk = rows.filter((r) => r.ok && r.node.type === "直连").length;
  let advice = "";
  if (rows.some((r) => r.ok && r.node.type === "直连")) advice = "直连 GitHub 可用，正常安装即可。";
  else if (okProxy) advice = `直连不可用；可改用代理前缀下载：https://${okProxy.node.label}/https://raw.githubusercontent.com/…`;
  else advice = "本次所有节点都不可达，可稍后重试或检查网络。";
  status.textContent = `测试完成（直连可用 ${directOk} / ${DIAG_NODES.length}）· ${advice}`;
  btn.disabled = false;
}

function initDiag() {
  const btn = document.getElementById("diag-run");
  btn.addEventListener("click", () => runDiag());
}

async function main() {
  const el = document.getElementById("list");
  el.innerHTML = "";
  const p = document.createElement("p");
  p.className = "loading";
  p.textContent = "正在加载…";
  el.appendChild(p);

  let items = await loadPrimary();
  if (!items) items = await loadFallback();
  ALL = items.sort((a, b) => {
    if (a.official !== b.official) return a.official ? -1 : 1;
    return b.stars - a.stars;
  });

  document.getElementById("tabs").addEventListener("click", (e) => {
    const btn = e.target.closest(".tab");
    if (!btn) return;
    for (const t of document.querySelectorAll(".tab")) t.classList.remove("active");
    btn.classList.add("active");
    filter = btn.dataset.filter;
    applyFilter();
  });
  const catTabs = document.getElementById("cat-tabs");
  if (catTabs) {
    catTabs.addEventListener("click", (e) => {
      const btn = e.target.closest(".cat-tab");
      if (!btn) return;
      for (const t of document.querySelectorAll(".cat-tab")) t.classList.remove("active");
      btn.classList.add("active");
      categoryFilter = btn.dataset.cat;
      applyFilter();
    });
  }
  document.getElementById("search").addEventListener("input", applyFilter);

  const params = new URLSearchParams(location.search);
  authorFilter = params.get("author") || "";

  await loadSocial(); // 拉取全量评论 + 评分（失败则社交区显示"还没有人评分/评论"）
  applyFilter();
}

main();
initDiag();
