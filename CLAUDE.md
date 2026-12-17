# CLAUDE.md

本仓库是 CF-Server-Monitor（Cloudflare Workers 服务器监控面板）的个人 fork，在上游基础上加了 ServerStatus 风格的密集延迟/丢包图和一个定制版探针。功能细节见 `CUSTOM_LATENCY.md`（面板）和 `agent/CUSTOM_LATENCY.md`（探针）；本文件只写协作规则、流程和不能踩的坑。

私人信息（账号、节点对应关系、恢复书签等）放在本地的 `CLAUDE.local.md`，已加入 `.gitignore`，不要提交。

## 工作方式

- 用户的习惯：较大的改动先讨论方案、确认后再动手；小修直接做。界面文字从简，只保留最重要的说明。
- 每个改动走独立分支 + PR，CI 全绿后再合并到 `main`。不要直接推 `main`。
- 仓库是公开的：不要提交 `API_SECRET`、服务器 UUID、Cloudflare 账号 ID 或任何令牌。

## 来源与上游

- 面板：fork 自 `huilang-me/CF-Server-Monitor`，当前已合并上游 v2.8.7 正式版。
- 探针：`agent/` 是 `huilang-me/cfsm-agent` v1.1.4（`agent/CUSTOM_BASE.json` 记录了基线提交）加上我们的定制，版本号 `1.1.4-latency.1`。
- 合并上游面板：添加 upstream 远程后做真正的 `git merge`，在新分支上解决冲突。不要用 GitHub 网页“Add files via upload”覆盖文件（以前这样做过，丢了改动）。
- 对齐上游探针：把我们相对旧基线的改动重放到上游新版本上（三方合并），重点核对：
  - `agent.go` 的上报回传（`attachLatencyLive`）、`probe.go` 的 900 ms 握手超时、`latency_detail.go` 的采样与上传是否仍接在调用链上；
  - 上游是否删改了安装脚本依赖的 CLI 参数（1.1.4 删过 `--no-start`，我们已补回）、默认安装路径、systemd `ExecStart` 格式；
  - 自动更新在定制模式（`LATENCY_DETAIL=1`）下必须保持关闭，否则会被官方版覆盖。

## 架构要点

- Worker：`src/index.js`；密集延迟相关在 `src/handlers/latencyDetail.js`（上传、历史、安装预检、自动登记）；实时推送经 Durable Object `MetricsBroadcaster`。
- D1 表 `latency_detail`：环形表，10 个节点槽 × 1440 分钟槽，主键 `(server_slot, slot)`，同一分钟不重写。`latency_detail_nodes` 是自动登记表：安装预检或首次上传时自动占用最小空闲槽，删除服务器后释放，新节点占用时先清空该槽旧记录。上限 `MAX_DETAIL_NODES = 10`。
- 探针每 20 秒复用 8 条线路探测，每分钟结束后约 3 秒上传分钟块到 `POST /update/latency`；每次常规上报附带最近 150 秒原始样本（`metrics.latency_live`），Worker 只广播不入库。
- 前端：Vue 3 + Chart.js。详情页是 `src/frontend/views/ServerDetail.vue`，密集图是 `src/frontend/components/LatencyDetailCharts.vue`，后台复制安装命令在 `src/frontend/views/admin/`。

## 已定的设计决定（改动前先和用户确认）

- 丢包 = 探测失败 + SYN 重传。TCP 握手超时 900 ms（低于 Linux 1 秒的 SYN 重传定时器），丢失的 SYN 直接记为丢包，不会出现约 1000 ms 的假“延迟尖峰”。
- 详情页只有一组时间按钮（10m/30m/1h/6h/12h/24h），所有面板同步，所有档位都实时平移。
- 资源面板 = 数据库汇总行 + 最右端一个“进行中”汇总点，打开页面后立即开始移动。
- 延迟图只保留完整纵轴（不做自适应截断）。
- 所有节点默认装定制版（后台复制安装命令在有空位时默认勾选）。注意后台“自动发现安装”命令装的仍是官方版，新机器应先在后台添加节点再复制安装命令。

## 免费额度约束（不得为本功能开通付费）

- D1 写入：每个密集节点每天约 1,440 行，10 台约 1.4 万行，免费额度每天 10 万行。
- Durable Object 时长：Agent 的 WebSocket 让唯一的 DO 实例常驻，约 1.1 万 GB-s/天，免费额度 1.3 万，约占 83%。这个数不随节点数增长，但不要增加 DO 常驻实例。
- Workers 日志：日均约 50 MB，免费额度每天 0.5 GB。
- 改动涉及请求数、D1 读写或 DO 时，先估算对免费额度的影响。

## 测试

```sh
npm ci
npm run test:all        # 上游测试
npm run test:latency    # 定制功能测试（Miniflare D1）
npm run build:frontend
cd agent && go vet ./... && go test ./...   # 需要 Go 1.27.3（见 agent/go.mod）
```

CI：`custom-latency-check.yml`（PR 时跑 no-undef lint、上述测试和构建）、`custom-agent.yml`（探针 go test、可复现构建、哈希核对与发布）。

## 发布定制探针

1. 改 `agent/VERSION`，同时更新：`install-custom/install.sh`（release 地址、`cfm_version`、预检期望的 JSON、头部 `# installer-release: agent-installer-x.y.z` 递增）、`src/handlers/latencyDetail.js` 预检返回的 `version`、`src/frontend/utils/customAgentInstall.js` 的 `CUSTOM_AGENT_VERSION` 和 `CUSTOM_INSTALLER_RELEASE`、相关测试里的版本字符串。
2. 推分支开 PR。`custom-agent.yml` 的 build 任务用 `-trimpath -buildvcs=false` 可复现构建，并在检查注释里给出两个二进制的 sha256。
3. 把这两个哈希填进 `install.sh` 的 `cfm_sha`，再计算 `install.sh` 自身的 sha256 填进 `customAgentInstall.js` 的 `CUSTOM_INSTALLER_SHA256`（`test/custom-agent-install.test.js` 会校验）。
4. 合并到 `main` 后，若 `agent-<VERSION>` release 不存在，CI 自动发布二进制和 `agent-installer-*` 两个 release。
5. 用户在后台“复制安装命令”到各节点执行；安装脚本会备份旧版，失败自动回滚。

## 部署与数据库迁移

- 生产部署由 Cloudflare Workers Builds 在 `main` 更新时自动完成（构建命令 `npm run build:frontend`，部署 `npx wrangler deploy`）。PR 分支会生成预览构建。若推送后 Cloudflare 检查一直“排队”且控制台没有新构建，曾经通过在 Worker 设置里断开并重连 Git 仓库修复。
- D1 迁移文件在 `migrations-custom/`，需手动执行（Cloudflare 控制台 D1 Console，或配了令牌的 `wrangler d1 execute`）。代码要先兼容“迁移前”状态再部署，迁移后才启用新行为。
- 执行迁移前先 `/bookmark` 记录恢复点；重建表时先复制、核对行数和逐行比对，再删旧表改名。
