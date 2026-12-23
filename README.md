# Project Graph 协作服务器

内网/自建协作服务器：邮箱注册登录（better-auth）、画布托管与实时同步（WebSocket + jsondiffpatch）、附件、公开画布、房间密码、只读权限与编辑申请、聊天、视角邀请、用户登录门户（我的画布 / 服务器备份 / 客户端下载）、管理后台（流量/在线画布/用户/下载管理）。

## 本地启动

要求 Node.js >= 26、pnpm。

```bash
cd server
pnpm install
pnpm dev          # 开发模式（tsx watch src/main.ts）
# 或
pnpm start        # 本地运行入口，与 Docker 相同：src/main.ts
```

默认监听 `127.0.0.1:3000`（API/账号/管理后台）与 `127.0.0.1:3100`（协作 HTTP + `/ws`）。
数据默认保存到仓库根目录 `data/`（`DATA_DIR` 可覆盖）：

```text
data/
  auth.sqlite      账号与会话（better-auth）
  server.sqlite    用户元数据（角色、禁用状态、provider）
  rooms/*.json     托管画布
  chats/*.json     房间聊天记录
  attachments/     房间附件
  releases/        客户端安装包
  backups/         画布服务器备份（按房间分目录，每房间保留最近 20 份）
```

局域网访问示例：

```bash
HOST=0.0.0.0 API_PORT=3010 COLLAB_PORT=3100 AUTH_MODE=hybrid \
AUTH_BASE_URL=http://192.168.0.36:3010 AUTH_VERIFY_URL=https://hub.graphif.dev \
pnpm start
```

## Docker 部署

与本地共用同一入口 `src/main.ts` 与同一套目录结构，`DATA_DIR=/data` 挂载 `./data:/data` 后数据持久化：

```bash
docker compose up -d --build
# 或
docker build -t project-graph-myserver .
docker run -d --name pg-server -p 3000:3000 -p 3100:3100 \
  -v "$(pwd)/data:/data" \
  -e AUTH_MODE=hybrid -e AUTH_VERIFY_URL=https://hub.graphif.dev \
  -e AUTH_BASE_URL=http://192.168.0.36:3000 \
  -e AUTH_SECRET=change-me-please \
  project-graph-myserver
```

本地启动与 Docker 启动都读取 `server/src/config.ts` 的同一份配置；区别仅在于 Docker 通过环境变量把 `DATA_DIR` 指到挂载卷 `/data`。

## 页面与账号

- `/`、`/register`、`/admin` 共用同一套登录/注册页面与网页壳：普通用户与管理员使用相同的登录/注册入口，**首个在本服务器注册的本地账号自动成为超级管理员**
  - 权限层级：超级管理员 > 管理员 > 普通用户。超级管理员不可被降级、禁用；只有超级管理员可以提拔普通用户为管理员或降级管理员；管理员只能管理普通用户，不能提拔或降级其他管理员
  - `/`：登录后进入我的画布（所属人员、在线人员、其他成员折叠头像、更新日期、改名/公开切换/删除、服务器备份与下载）、客户端下载、公开画布
  - `/register`：默认打开注册表单
  - `/admin`：管理后台视图，仅管理员可加载数据；普通用户访问只提示无权限，管理接口 `/api/admin/*` 仍严格鉴权（未登录 401、非管理员 403）
  - 已登录后点击顶部「设置」：查看账户信息、退出登录；**仅管理员**额外显示「管理后台」跳转
- 管理后台内容：概览（在线连接、ops/s、上下行流量、累计流量、在线画布）、画布（成员/在线/体积/删除）、用户（重置密码/禁用/角色/改名/名下画布体积）、客户端下载（上传/删除/复制链接）
- 客户端：`设置 → 账户` 选择「官方 Graphif」或「自建服务器」，填入服务器地址后可直接在页面注册/登录

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 监听地址，局域网部署用 `0.0.0.0` |
| `API_PORT` | `3000` | API/账号/管理后台端口 |
| `COLLAB_PORT` | `3100` | 协作 HTTP + WebSocket 端口 |
| `DATA_DIR` | 仓库根 `data/` | 数据目录，Docker 中为 `/data` |
| `AUTH_MODE` | `local` | `local` 自建账号、`remote` 仅校验官方 token、`hybrid` 两者皆可 |
| `AUTH_BASE_URL` | `http://localhost:<API_PORT>` | better-auth 回调/来源基址，需为客户端可达地址 |
| `AUTH_VERIFY_URL` | 空 | `remote`/`hybrid` 下校验官方账号的上游地址 |
| `AUTH_SECRET` | 开发默认值 | better-auth 签名密钥，生产必须修改 |
| `SERVER_NAME` | `Project Graph 协作服务器` | 首页与后台显示名称 |
| `MAX_ATTACHMENT_BYTES` | `52428800` | 单附件上限（50MB） |
| `MAX_RELEASE_BYTES` | `536870912` | 单安装包上限（512MB） |
| `HEARTBEAT_TIMEOUT_MS` | `60000` | WS 心跳超时 |

## 上传客户端安装包

管理员登录后可在 `/admin` 的「客户端下载」上传；也可用命令行：

```bash
TOKEN="<管理员登录返回的 bearer token>"
curl -X PUT "http://192.168.0.36:3000/api/admin/releases/ProjectGraph_1.0.0_x64-setup.exe?notes=修复了若干问题&version=1.0.0" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/octet-stream" \
  --data-binary @ProjectGraph_1.0.0_x64-setup.exe
```

上传后 `GET /api/public/info` 会列出客户端下载记录（含 `version`）与下载链接 `GET /downloads/<filename>`；`GET /downloads` 是无需登录即可访问的公开客户端下载页，也展示版本记录与更新说明。
`version` 参数可省略，服务端会尝试从文件名解析（如 `ProjectGraph_1.2.3_x64-setup.exe`）；显式填写的版本号优先，支持 `v` 前缀但会规范化存储为不带 `v`。同名重新上传未传 `version` 时会保留已有显式版本。
可通过 `PATCH /api/admin/releases/<filename>` 更新 `notes` 与 `version`：省略 `version` 保持不变，`null` 或空字符串清除显式版本并回退文件名解析。
上传新版本不会删除旧版本记录；在后台「删除安装包」只会移除安装包文件并保留版本记录（含版本号）和更新说明，方便普通用户查看历史更新内容。客户端版本号、文件名与 `version` 字段建议保持一致。

## 安全说明

- 密码由 better-auth 使用 scrypt 哈希后存储，数据库不保存明文；登录成功后签发随机 Bearer 会话 token。
- 房间密码使用每房间独立随机盐的 scrypt 哈希（`scrypt$salt$hash`），不落盘明文。
- 管理员重置密码时调用 `hashPassword` 生成新哈希写回账号，并删除该用户所有会话；禁用账号会撤销会话并立即拒绝 HTTP/WS 认证。
- 明文密码仅出现在客户端到服务器的登录请求中；公网部署请置于 HTTPS 反向代理之后，避免明文传输。

## 验证

```bash
cd server
pnpm typecheck
pnpm test
```
