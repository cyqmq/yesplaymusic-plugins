# YesPlayMusic 音源插件汇总（GitHub Pages）

第三方整理的 [YesPlayMusic](https://github.com/qier222/YesPlayMusic) 音源插件**汇总页**，托管在 GitHub Pages：
https://cyqmq.github.io/yesplaymusic-plugins/

## 它做什么

- 一个网页汇总页：把 YesPlayMusic 的音源插件以卡片展示（logo、名称、简介、星标、许可、更新时间），
  每张卡片有「复制安装链接」和「查看仓库」。
- 一份由构建脚本生成的 **`plugins.json`**：合并策展清单 + GitHub 话题仓库，并**解析好每个仓库的 logo**。
  [cyqmq.pluginstore](https://github.com/cyqmq/ypm-plugin-pluginstore)（YesPlayMusic 插件）直接读这份文件，
  所以**插件不用再自己解析 logo、也不用内置任何数据**。

## 构建（数据后端）

`plugins.json` 由 `build.js` 在部署前生成（GitHub Actions 里 `node build.js`），合并三部分：

1. **`curated.json` 的 `curated`** —— 手动策展，用来补录**没打话题标签**的插件；名字/简介/官方标记/logo 以此为准。
2. **GitHub Search API** `topic:yesplaymusic-plugin` —— 自动发现，补星标/许可/更新时间。
3. **logo 解析** —— 每个仓库依次探测 `icon.png → icon.jpg → icon.webp`，没有则留空（网页端回退到作者头像）。

本地重新生成：

```
node build.js
```

## 怎么补录插件

编辑 [curated.json](curated.json) 的 `curated`，加入一个条目：

```jsonc
{
  "repo": "owner/repo",              // 必填：GitHub 仓库全名
  "name": "显示名",                  // 可选
  "desc": "一句简介",                // 可选
  "author": "owner",                 // 可选：默认取 repo 的 owner
  "official": false,                 // 可选：官方插件会置顶显示
  "license": "MIT",                  // 可选
  "stars": 0,                        // 可选：覆盖实时星标
  "updated": "2026-01-01",           // 可选：最近更新
  "url": "https://github.com/owner/repo",   // 可选
  "install": "github.com/owner/repo",        // 可选
  "logo": "https://.../icon.png",            // 可选：显式指定 logo（否则构建时自动探测）
  "avatar": "https://.../avatar.png"         // 可选：无 logo 时的作者头像
}
```

提交后 GitHub Actions 自动构建并部署；网页与插件都会用到新清单。

## 收录你的插件

给仓库打上 [`yesplaymusic-plugin`](https://github.com/topics/yesplaymusic-plugin) 标签即可被自动发现；
或者在 `curated.json` 里手动补录。

## 网络诊断 & 测速

页面里有一个「网络诊断 · 镜像 & 测速」区块（在插件列表上方），点「开始测试」会并行探测：

- **直连端点**：本站 `plugins.json`、`raw.githubusercontent.com`、`api.github.com`（Search）、`github.com` 网页、jsDelivr CDN；
- **常用加速代理**：`gh-proxy.com`、`ghfast.top`、`ghproxy.net`、`v6.gh-proxy.org`、`cdn.gh-proxy.org` 等（按 2026-12 实测维护）。

带 CORS 的节点用流式读响应体算**真实下载速度**；加速代理大多没有 CORS 头，浏览器读不到响应体，
只显示**连通性 + 耗时**。若直连 `raw` / `api` 不可达而某个代理可达，可用该代理前缀拼接 GitHub 链接下载插件源码/安装包。
镜像站点由第三方公益维护、可能随时失效，结果仅供参考。

## 评论

页面底部有评论区，基于 [Utterances](https://utteranc.es/)（评论存到本仓库的 GitHub Issues，
首次评论用 GitHub 账号授权即可）。零后端、零配置，评论跟随当前页面路径。

## 匿名评论 / 点赞（规划中）

针对**每个插件**的匿名评论与点赞，后端在 [`worker/`](worker/)：
Cloudflare Worker + Durable Object，完全匿名、无需登录，按 IP 限流与去重。
目前是**待部署**状态——需要你注册 Cloudflare（免费）后 `wrangler deploy`，把返回的
URL 发回来，我再接到网页（`app.js`）和插件（`cyqmq.pluginstore`）上。详见 [`worker/README.md`](worker/README.md)。

## 本地预览

```
node build.js
python -m http.server 8000
# 打开 http://localhost:8000
```

## 协议

[MIT](LICENSE)。本项目是第三方汇总，非 YesPlayMusic 官方项目；只聚合展示插件信息，不分发任何音乐内容。
