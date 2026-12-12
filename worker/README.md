# ypm-comments — 匿名评论/点赞后端（Cloudflare Worker）

这是 `yesplaymusic-plugins` 汇总站的**评论 + 点赞**后端。设计目标：

- **完全匿名、无需登录**：任何访问者都能直接评论、点赞，不弹任何授权。
- **防滥用**：按 IP 限流（每条 IP 每小时最多 10 条评论 / 60 次点赞），每条评论每个 IP 只能赞一次；只能删自己的评论（按 IP 识别）。
- **跨域**：`Access-Control-Allow-Origin: *`，网页和 YesPlayMusic 插件沙箱都能直接调。
- **零附加服务**：数据存在 Worker 的 **Durable Object** 内部，不需要单独创建 KV/R2。

## 部署（需要 Cloudflare 账号）

前置：注册 [Cloudflare](https://dash.cloudflare.com/sign-up)（免费，邮箱即可，无需绑卡）。

```bash
npm i -g wrangler        # 装 wrangler CLI
wrangler login           # 浏览器里授权
cd worker                # 本目录
wrangler deploy          # 部署，输出 https://ypm-comments.<你的子域>.workers.dev
```

> **关于 Durable Object 的声明**：`wrangler.jsonc` 里有两处，缺一不可：
> 1. `durable_objects.bindings` —— 告诉 Cloudflare 部署/实例化哪个类（`class_name: CommentStore`），
>    并给代码一个访问句柄（`env.COMMENTS`）；
> 2. `migrations` —— DO 类必须通过 migration 正式注册到生产版本，否则实例化时会报
>    **`Unknown durable object class: 'CommentStore'`**。本项目已用 `new_sqlite_classes` 声明。
>
> 若首次部署仍提示需要运行 migration，去 Cloudflare 控制台 → 该 Worker → **Settings → Durable Objects**，
> 点 **Run migrations**（或升级 wrangler 后直接重跑 `wrangler deploy`，新版会自动应用）。

部署完把输出的 URL 发我，我把它接到网页（`app.js` 的 `COMMENTS_API`）和插件（`plugin.json` 权限 + `index.js` 常量）里。

验证：

```bash
curl https://ypm-comments.<子域>.workers.dev/api/health
# {"ok":true,"count":0}
```

## API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 健康检查，返回评论总数 |
| GET | `/api/comments?plugin_id=owner/repo` | 某个插件的评论（按时间倒序，含 `likes`/`liked`） |
| GET | `/api/ratings` | 全量评分：`{ ratings: { "owner/repo": {avg, count} } }` |
| GET | `/api/data` | 全量数据（评论按插件分组 + 评分），网页一次性拉 |
| POST | `/api/comments` | `{pluginId, text, author?}` 发评论 |
| POST | `/api/rate` | `{pluginId, score}` 给插件打分（1–5 整数；同 IP 可改分） |
| POST | `/api/comment-like` | `{commentId, on}` 评论点赞/取消（`on` 为 true 赞、false 取消，按 IP 去重） |
| POST | `/api/delete` | `{commentId}` 删除自己的评论 |

字段约束：`pluginId` 必须是 `owner/repo`；`text` 1–500 字符；`author` ≤24 字符（空则显示「匿名用户」）；
`score` 必须是 1–5 的整数。评分按 IP 去重（每 IP 每插件一条，可反复改分），不存明文 IP（存 hash）。
评论点赞按 IP 记录（同一 IP 对同一评论只会记一次）。

## 数据结构（示例）

```jsonc
// GET /api/comments?plugin_id=cyqmq/ypm-plugin-bodian
{ "comments": [ { "id": "c_ab12cd34ef", "pluginId": "cyqmq/ypm-plugin-bodian",
                  "author": "路人甲", "text": "很好用！", "likes": 3,
                  "createdAt": 1780000000000 } ] }
```

## 安全说明

- 评论/点赞是**公开匿名**的：任何人都能写。限流只防高频滥用，不防有意的少量垃圾。
- 删除只能删「自己」的（按 `cf-connecting-ip` 判断），这是匿名场景能做到的最好程度。
- 不要用这个接口传任何敏感数据；评论内容会公开存储。

## 故障排查

### `DurableObject is not defined`

DO 基类**必须由 `cloudflare:workers` 模块显式导入**，运行时没有全局 `DurableObject`：

```js
import { DurableObject } from "cloudflare:workers"; // 必须放在第 1 行
```

三种常见触发原因：

1. **部署的是旧代码**（最常见）——旧版缺那行 import。`git pull` 取最新
   `worker/index.js`（第 1 行就是 import），重新 `wrangler deploy`。
2. **wrangler 太旧**——`cloudflare:workers` 模块需要 **wrangler ≥ 3.55**。
   `wrangler --version` 查看，`npm i -g wrangler@latest` 升级后重试。
3. **`wrangler.jsonc` 的 DO 声明不全**——必须同时有
   `durable_objects.bindings`（`class_name`）与 `migrations`（`new_sqlite_classes`），本仓库已配好。

本地先做一次**构建预演**（不用登录、不上线）：

```bash
cd worker
wrangler deploy --dry-run --outdir dist
```

这一步不报 `DurableObject is not defined`，线上部署就不会有该问题。

## 后续

- 网页端：每张插件卡片加「点赞 + 评论」区（调 `/api/comments`、`/api/like`）。
- 插件端：`cyqmq.pluginstore` 右键菜单加「评论/点赞」，直接调同一 API。
