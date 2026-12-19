# luker-extension-auto-retry

Luker 前端扩展：为服务器插件 `auto-retry` 提供配置面板与运行状态查看。

## 功能
- 在「扩展设置」中提供「请求自动重试」面板。
- 可修改服务端全局策略：启用开关、最大重试次数、延迟、状态码白名单、网络错误重试、2xx 响应体软失败重试、最小响应字数、`Retry-After`、跳过本机。
- 展示补丁状态、请求/重试统计、最近重试记录、生成事件统计（每 5 秒刷新）。
- 非管理员只读。

## 安装
1. 把本仓库放到 `Luker/public/scripts/extensions/third-party/luker-extension-auto-retry/`。
2. 同时安装服务器插件 `luker-plugin-auto-retry` 到 `Luker/plugins/auto-retry/`。
3. 确认 `config.yaml` 中 `enableServerPlugins: true`，重启 Luker。

## 配套仓库
- 后端：https://github.com/2843-ENG/luker-plugin-auto-retry

## 说明
不修改 Luker 核心源码；通过 `/api/plugins/auto-retry/*` 与后端插件通信。
