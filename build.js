// yesplaymusic-plugins —— 数据构建脚本
// 合并策展清单(curated.json) + GitHub 话题仓库，解析每个仓库的 logo，生成 plugins.json。
// 在 GitHub Actions 部署前运行：node build.js
const fs = require("fs");
const path = require("path");

const GITHUB = "https://api.github.com";
const TOPIC = "yesplaymusic-plugin";
const ICONS = ["icon.png", "icon.jpg", "icon.webp"];
// 播放器本体，不是插件，需排除
const EXCLUDE = new Set(["qier222/YesPlayMusic"]);

async function getJson(url) {
  const r = await fetch(url, { headers: { Accept: "application/vnd.github+json", "User-Agent": "ypm-build" } });
  if (!r.ok) throw new Error(`${url} -> HTTP ${r.status}`);
  return r.json();
}

async function probeLogo(url) {
  try {
    const r = await fetch(url, { method: "HEAD" });
    return r.ok ? url : null;
  } catch {
    return null;
  }
}

async function resolveLogo(repo) {
  for (const ic of ICONS) {
    const u = await probeLogo(`https://raw.githubusercontent.com/${repo}/HEAD/${ic}`);
    if (u) return u;
  }
  return "";
}

async function main() {
  // 0. 分类映射（repo → 分类，未命中的归「其他」）
  let categories = {};
  try {
    categories = JSON.parse(fs.readFileSync(path.join(__dirname, "categories.json"), "utf8"));
  } catch (e) {
    console.warn("categories.json 读取失败，全部归「其他」：", e.message);
  }

  // 1. 手动策展（可补录未打话题标签的插件，可显式给 logo/icon/avatar）
  let curated = [];
  try {
    curated = JSON.parse(fs.readFileSync(path.join(__dirname, "curated.json"), "utf8")).curated || [];
  } catch (e) {
    console.warn("curated.json 读取失败，按空处理：", e.message);
  }

  // 2. GitHub 话题自动发现（排除播放器本体）
  let topic = [];
  try {
    const d = await getJson(`${GITHUB}/search/repositories?q=topic:${TOPIC}&sort=stars&order=desc&per_page=100`);
    topic = (d.items || []).filter((t) => !EXCLUDE.has(t.full_name));
  } catch (e) {
    console.warn("GitHub 话题拉取失败：", e.message);
  }

  // 3. 合并（策展优先：名字/简介/官方标记/logo 以策展为准；实时补星标/许可/更新时间）
  const map = new Map();
  for (const c of curated.filter((x) => !EXCLUDE.has(x.repo))) {
    map.set(c.repo, {
      repo: c.repo,
      name: c.name || c.repo.split("/")[1],
      desc: c.desc || "",
      author: c.author || c.repo.split("/")[0],
      official: !!c.official,
      stars: c.stars ?? 0,
      license: c.license || "",
      updated: c.updated || "",
      url: c.url || `https://github.com/${c.repo}`,
      install: c.install || `github.com/${c.repo}`,
      logo: c.logo || c.icon || c.avatar || "",
      category: categories[c.repo] || c.category || "其他"
    });
  }
  for (const t of topic) {
    const full = t.full_name;
    const cur = map.get(full);
    if (cur) {
      cur.stars = t.stargazers_count ?? cur.stars;
      cur.license = cur.license || ((t.license && t.license.spdx_id) || "");
      cur.updated = t.updated_at || cur.updated;
    } else {
      map.set(full, {
        repo: full,
        name: t.name || full,
        desc: t.description || "",
        author: (t.owner && t.owner.login) || full.split("/")[0],
        official: (t.owner && t.owner.login) === "qier222",
        stars: t.stargazers_count ?? 0,
        license: (t.license && t.license.spdx_id) || "",
        updated: t.updated_at || "",
        url: t.html_url || `https://github.com/${full}`,
        install: `github.com/${full}`,
        logo: "",
        category: categories[full] || "其他"
      });
    }
  }

  const list = [...map.values()];

  // 4. 解析 logo（并发限速 6，避免触发 raw CDN 压力）
  let idx = 0;
  const workers = Array.from({ length: Math.min(6, list.length) }, async () => {
    for (;;) {
      const i = idx++;
      if (i >= list.length) return;
      if (!list[i].logo) list[i].logo = await resolveLogo(list[i].repo);
    }
  });
  await Promise.all(workers);

  // 5. 排序：官方在前，其余按星标降序
  list.sort((a, b) => {
    if (a.official !== b.official) return a.official ? -1 : 1;
    return b.stars - a.stars;
  });

  // 6. 写出
  const out = { generatedAt: new Date().toISOString(), plugins: list };
  fs.writeFileSync(path.join(__dirname, "plugins.json"), JSON.stringify(out, null, 2) + "\n");
  console.log(`generated plugins.json: ${list.length} plugins (${list.filter((p) => p.logo).length} with logo)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
