// YesPlayMusic 音源插件汇总页 —— 运行时逻辑
//
// 数据来源（两份合并）：
//   1. plugins.json 的 curated —— 手动策展清单，用于补录「未打 yesplaymusic-plugin 话题标签」的插件；
//   2. GitHub Search API 的 topic:yesplaymusic-plugin —— 实时自动发现。
// 策展条目覆盖同仓库的名字与简介，星标 / 许可 / 更新时间优先取实时数据。

const GITHUB = "https://api.github.com";
const TOPIC = "yesplaymusic-plugin";
const PLAYER_REPO = "qier222/YesPlayMusic"; // 播放器本体，不是插件，需排除

async function fetchJson(url) {
  const res = await fetch(url, { headers: { Accept: "application/vnd.github+json" } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

async function fetchCurated() {
  try {
    const data = await fetchJson("plugins.json");
    return data.curated || [];
  } catch {
    return [];
  }
}

async function fetchTopic() {
  try {
    const url = `${GITHUB}/search/repositories?q=topic:${TOPIC}&sort=stars&order=desc&per_page=100`;
    const data = await fetchJson(url);
    return data.items || [];
  } catch {
    return [];
  }
}

// 实时仓库数据 → 卡片字段
function fromRepo(repo) {
  const full = repo.full_name;
  const k = KNOWN[full] || {};
  return {
    repo: full,
    name: k.name || repo.name || full,
    desc: k.desc || repo.description || "",
    stars: repo.stargazers_count ?? 0,
    author: (repo.owner && repo.owner.login) || full.split("/")[0],
    avatar: (repo.owner && repo.owner.avatar_url) || "",
    license: (repo.license && repo.license.spdx_id) || "",
    updated: repo.updated_at || "",
    url: repo.html_url || `https://github.com/${full}`,
    install: `github.com/${full}`,
    official: (repo.owner && repo.owner.login) === "qier222",
  };
}

// 策展条目 → 卡片字段（可与实时数据合并）
function fromCurated(c) {
  const repo = c.repo;
  const k = KNOWN[repo] || {};
  return {
    repo,
    name: k.name || c.name || repo.split("/")[1],
    desc: k.desc || c.desc || "",
    stars: c.stars ?? 0,
    author: c.author || repo.split("/")[0],
    avatar: c.avatar || "",
    license: c.license || "",
    updated: c.updated || "",
    url: c.url || `https://github.com/${repo}`,
    install: c.install || `github.com/${repo}`,
    official: c.official ?? c.author === "qier222",
  };
}

function merge(curated, topic) {
  const map = new Map();
  for (const c of curated) map.set(c.repo, fromCurated(c));
  for (const repo of topic) {
    const item = fromRepo(repo);
    const cur = map.get(item.repo);
    if (cur) {
      // 策展条目保留名字/简介，实时数据补充星标、许可、更新时间
      if (!cur.avatar) cur.avatar = item.avatar;
      cur.stars = item.stars;
      cur.license = cur.license || item.license;
      cur.updated = item.updated || cur.updated;
    } else {
      map.set(item.repo, item);
    }
  }
  return [...map.values()].filter((x) => x.repo !== PLAYER_REPO);
}

function iconSources(item) {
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

function showLoading(el) {
  el.innerHTML = "";
  const p = document.createElement("p");
  p.className = "loading";
  p.textContent = "正在加载…";
  el.appendChild(p);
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
  showLoading(el);

  const [curated, topic] = await Promise.all([fetchCurated(), fetchTopic()]);
  ALL = merge(curated, topic).sort((a, b) => {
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
