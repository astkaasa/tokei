# Herdr Token 状态栏

在 Herdr 当前布局底部显示 Codex、agy（Antigravity）、OpenCode、Pi 和 Cursor 的今日 Token。点状态栏切换今日、昨日、本周、上周、本月和本年，查看各 Agent 的精确用量。周一是每周的第一天，日期按本机时区计算。

以下为 Herdr 0.1.18 的实际窗口截图，使用示例会话。状态栏显示缩写，详情显示精确数值。

![底部状态栏显示 Codex 13K、agy 0、OpenCode 0、Pi 8K，Cursor 暂无读数](screenshots/status.png)

![今日的 Token 详情，Codex 12,840、Pi 8,320，可用合计 21,160](screenshots/panel.png)

## 安装

需要 Herdr App 和 Python 3。用启动 Herdr 的系统用户执行以下命令。

```sh
git clone --branch feat/herdr-token-mod --single-branch https://github.com/astkaasa/tokei.git tokei-herdr
cd tokei-herdr
python3 herdr/install.py
```

Windows 原生 Herdr 可用 `py -3 herdr/install.py`。安装器记录所用 Python 的绝对路径，将 mod、采集器和价格资源复制到 Herdr 的 `mods/tokei-tokens/`。安装后可以移走源码目录。默认 Herdr 主目录为 `~/.config/herdr-app`，支持 `HERDR_APP_HOME`、`XDG_CONFIG_HOME` 或 `--home PATH`。Herdr 首次发现 mod 时会把它停靠到当前布局底部。更新时在同一分支运行 `git pull`，再运行安装器。

## 数据来源

| Agent | 统计口径 |
|---|---|
| Codex | 本机 Codex rollout，合并常规和 Reserve，用量包含缓存输入，推理输出只算一次。 |
| agy | Antigravity CLI、IDE、独立 ACP 和 T3 ACP 的会话数据库。相同会话去重。额外的 conversations 目录可通过 `TOKEI_ANTIGRAVITY_DIR` 指定。 |
| OpenCode | 使用 Tokei 的 OpenCode SQLite 和旧版 JSON 采集与去重逻辑。 |
| Pi | 使用 Tokei 的 Pi / oh-my-pi 本地会话解析。 |
| Cursor | 在详情页点“启用 Cursor 账户用量”后，采集器复用本机 Cursor 登录态向 Cursor 官方用量明细接口查询。账号用量可包含其他设备的活动。 |

状态栏用淡色 `0` 表示当日零用量，有用量时使用各 Agent 的颜色。`…` 表示正在读取，`—` 表示暂无可显示的读数；可点开查看原因。

本机采集每 30 秒在后台运行。Cursor 独立刷新，间隔五分钟。首次查询覆盖当前年度以及跨年时所需的上周数据，之后补读上次成功以来的事件。没有有效 Cursor 登录态时显示“需登录 Cursor”。刷新失败且有同账户历史读数时显示“上次”。状态栏的“≈”也表示上次读数。切换时段只读取内存中的统计。

缓存和账本保存在 Herdr 的 `data/tokei-tokens/`，安装与运行均无需 Tokei App。卸载时移走 `mods/tokei-tokens/`。需要清除用量历史时再移走对应的数据目录。
