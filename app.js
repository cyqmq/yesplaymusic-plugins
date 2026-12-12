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
    official: !!p.official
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
    official: (repo.owner && repo.owner.login) === "qier222"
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
    official: c.official ?? author === "qier222"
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
  const ghBtn = document.createElement("button");
  ghBtn.className = "btn";
  ghBtn.textContent = "查看仓库";
  ghBtn.onclick = () => window.open(item.url, "_blank", "noopener");
  actions.appendChild(copyBtn);
  actions.appendChild(ghBtn);
  card.appendChild(actions);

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

function applyFilter() {
  const q = (document.getElementById("search").value || "").trim().toLowerCase();
  const el = document.getElementById("list");
  el.innerHTML = "";
  const visible = ALL.filter((item) => {
    if (filter === "official" && !item.official) return false;
    if (filter === "community" && item.official) return false;
    if (!q) return true;
    return (
      item.name.toLowerCase().includes(q) ||
      item.desc.toLowerCase().includes(q) ||
      item.repo.toLowerCase().includes(q) ||
      item.author.toLowerCase().includes(q)
    );
  });
  if (!visible.length) {
    showEmpty(el, q ? "没有匹配的插件" : "暂无插件数据");
  } else {
    for (const item of visible) el.appendChild(makeCard(item));
  }
  document.getElementById("stats").textContent = `${visible.length} / ${ALL.length} 个插件`;
  document.getElementById("section-title").textContent =
    filter === "official" ? "官方插件" : filter === "community" ? "社区插件" : "全部插件";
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
  document.getElementById("search").addEventListener("input", applyFilter);

  applyFilter();
}

main();
