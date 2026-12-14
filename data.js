// 已知插件的中文显示名与简介（覆盖 GitHub 原始英文描述，让展示统一、易读）
// 未打 yesplaymusic-plugin 话题标签的插件请在 plugins.json 的 curated 里补录。
const KNOWN = {
  "qier222/ypm-plugin-plex": { name: "Plex", desc: "官方插件，连接自建的 Plex 媒体服务器，播放私人音乐库。", category: "媒体库" },
  "qier222/ypm-plugin-jellyfin": { name: "Jellyfin", desc: "官方插件，连接自建的 Jellyfin 媒体服务器，播放私人音乐库。", category: "媒体库" },
  "qier222/ypm-plugin-emby": { name: "Emby", desc: "官方插件，连接自建的 Emby 媒体服务器，播放私人音乐库。", category: "媒体库" },
  "qier222/ypm-plugin-subsonic": { name: "Subsonic / Navidrome", desc: "官方插件，连接 Subsonic / Navidrome 等兼容的自建音乐服务器。", category: "媒体库" },
  "cyqmq/ypm-plugin-bodian": { name: "波点音乐", desc: "波点音乐 (Bodian Music) 音源插件：曲库、歌单与播放。", category: "音源" },
  "cyqmq/ypm-steam-status": { name: "Steam 状态", desc: "把正在听的歌实时同步到 Steam 好友状态（内置桥接程序 + 扫码登录）。", category: "功能" },
  "cyqmq/ypm-plugin-pluginstore": { name: "插件汇总", desc: "内嵌音源插件汇总页：展示 yesplaymusic-plugin 话题插件，右键复制安装链接 / 打开仓库 / 查看详情。", category: "汇总" },
  "aliuxq/ypm-plugin-netease": { name: "网易云音乐", desc: "扫码登录网易云，浏览歌单、每日推荐、私人 FM 与排行榜。", category: "音源" },
  "lymzzyh/ypm-plugin-netease": { name: "网易云音乐", desc: "网易云音乐源：扫码登录，支持我的云盘、四档音质与多语言界面。", category: "音源" },
  "lymzzyh/ypm-plugin-qqmusic": { name: "QQ 音乐", desc: "QQ 音乐音源插件：登录后使用 QQ 音乐曲库、歌单与播放。", category: "音源" }
};
