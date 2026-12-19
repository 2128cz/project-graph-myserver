# Project Graph 接口约定文档

> 本文档描述 Project Graph 桌面端（React + Tauri）与外部/本地交互的**全部可观察接口**，用于重建兼容服务端。
> 依据源码整理，所有结论都来自客户端实现；仓库**不包含服务端源码**，凡客户端未约束之处均标注为「服务端可自行定义」。
>
> 源码基线：`F:\SoftwareFlie\project-graph`（分支 master，提交 f4256071）。

## 目录

1. [全局约定](#1-全局约定)
2. [账号与认证（better-auth）](#2-账号与认证better-auth)
3. [协作 HTTP API](#3-协作-http-api)
4. [协作 WebSocket 协议](#4-协作-websocket-协议)
5. [协作工作原理与分支细节](#5-协作工作原理与分支细节)
6. [其他云端 HTTP 与链接](#6-其他云端-http-与链接)
7. [本地接口：CLI / Tauri / 扩展 / MCP / 技能](#7-本地接口cli--tauri--扩展--mcp--技能)
8. [工程文件与存储投影](#8-工程文件与存储投影)
9. [未知项与服务端设计决策清单](#9-未知项与服务端设计决策清单)
10. [附录：协议类型定义](#10-附录协议类型定义)

---

## 1. 全局约定

### 1.1 服务地址与构建期环境变量

所有云服务地址来自 **Vite 构建期环境变量**（`envPrefix: "LR_"`），不是运行期设置项：

| 变量 | 作用 | 缺省行为 |
| --- | --- | --- |
| `LR_API_BASE_URL` | 账户/公告/遥测/捐赠等通用 API 根地址 | 未设置时：账号服务仍默认 `https://hub.graphif.dev`；但 `FeatureFlags.AI`、`FeatureFlags.TELEMETRY` 及「云服务未启用」提示均关闭相关功能 |
| `LR_COLLAB_BASE_URL` | 协作服务 HTTP 根地址 | 未设置时由 `LR_API_BASE_URL` 推导（见下） |

**账号服务根地址** `accountServiceBaseUrl`（`app/src/core/service/AuthClient.tsx`）：

```ts
((import.meta.env.LR_API_BASE_URL ?? "").trim() || "https://hub.graphif.dev").replace(/\/+$/, "")
```

**协作 HTTP 根地址** `resolveCollabHttpBase()`（`app/src/core/service/collaboration/CollabTransport.ts:15`）：

1. 若 `LR_COLLAB_BASE_URL` 非空 → 直接使用（去掉末尾 `/`）。
2. 否则读取 `LR_API_BASE_URL`，为空 → 返回 `""`（协作接口会抛「协作服务地址未配置」）。
3. 用 `new URL(api)` 解析：
   - 若 `port === "3000"` 或 `hostname` 为 `localhost` / `127.0.0.1` → 端口改为 `3100`，返回 `origin`。
   - 否则若 `hostname` 以 `hub.` 或 `api.` 开头 → 前缀替换为 `collab.`，返回 `origin`。
   - 否则返回 `url.origin`（丢弃路径）。
4. 解析失败 → 原字符串去掉末尾 `/`。

> 本地开发约定：API `http://localhost:3000`，协作 `http://localhost:3100`。

**协作 WebSocket 地址** `resolveCollabWsUrl(token)`：

- 取 `resolveCollabHttpBase()`，为空抛 `COLLAB_BASE_URL_MISSING`；
- 协议 `https:` → `wss:`，其余 `ws:`；`pathname = "/ws"`；清空 search 后设置 `token=<token>`；
- 形如 `ws://localhost:3100/ws?token=...`。

### 1.2 FeatureFlags

`app/src/core/service/FeatureFlags.tsx`：

| Flag | 计算方式 | 影响 |
| --- | --- | --- |
| `USER` | `authClient !== null`（`accountServiceBaseUrl` 是合法 http/https URL） | 登录/注册/协作/用户状态读写；为 false 时 `UserState.getSession()` 返回 null |
| `AI` | `LR_API_BASE_URL` 去空格非空 | AI 相关功能 |
| `TELEMETRY` | 同 `AI` | 遥测上报 |

注意：即使没有配置 `LR_API_BASE_URL`，账号服务仍默认指向 `https://hub.graphif.dev`，因此 `USER` 通常为 true。

### 1.3 HTTP 通用约定

- 客户端在 Tauri 环境中通过 `@tauri-apps/plugin-http` 的 `fetch` 发请求（非浏览器原生 fetch，不受 CORS 约束，但服务端仍应按常规返回）。
- 协作/业务接口统一带 `Authorization: Bearer <token>`，`Content-Type: application/json`（附件上传用 Blob 的 MIME 或 `application/octet-stream`）。
- 协作 HTTP 响应解析（`CollabApi.ts` 的 `collabFetch`）：
  1. 读取 `response.text()`；空串 → `null`；否则尝试 `JSON.parse`，失败则保留原字符串。
  2. `!response.ok` 时：若 body 是对象且含 `error` 字段 → 取 `String(body.error)` 作为错误文案；否则用原始文本；都为空则 `HTTP <status>`；抛出 `Error(message)`。
  3. 成功时返回解析后的 body（`CreateRoomResponse` 等）。
- 非协作接口（公告/遥测/捐赠）各自处理，见第 6 节。
- 错误展示：调用方用 `toast.error` / `Dialog` 展示给用户，客户端不做静默吞错。

---

## 2. 账号与认证（better-auth）

### 2.1 客户端配置

`app/src/core/service/AuthClient.tsx`：

```ts
const accountServiceBaseUrl = ((import.meta.env.LR_API_BASE_URL ?? "").trim() || "https://hub.graphif.dev")
  .replace(/\/+$/, "");

const authClient = isValidHttpUrl(accountServiceBaseUrl)
  ? createAuthClient({
      baseURL: `${accountServiceBaseUrl}/api/auth`,
      plugins: [],
      fetchOptions: { customFetchImpl: tauriPluginHttpFetch },
    })
  : null;
```

- 默认账号服务：`https://hub.graphif.dev`，API 前缀 `/api/auth`（better-auth 1.7.7 客户端默认路由）。
- `fetchOptions.customFetchImpl` 使用 `@tauri-apps/plugin-http` 的 `fetch`。
- 客户端只用到三个方法：`signIn.email`、`getSession`、`signOut`；未配置 bearer 插件，也没有手动附加 `Authorization` 头。

### 2.2 登录（邮箱 + 密码）

- **方法与路径**：better-auth 默认 `POST {accountServiceBaseUrl}/api/auth/sign-in/email`（路径由库决定，客户端代码未写死）。
- **调用时机**：设置窗口「账户」页点击登录（`app/src/sub/SettingsWindow/account.tsx:53`）。
- **请求头**：

| 头 | 值来源 |
| --- | --- |
| `x-app-name` | 字面量 `"Project Graph"` |
| `x-app-version` | `getAppVersion()`（桌面端为应用版本；web 为 `"0.0.0-web"`） |
| `x-device-id` | `getDeviceId()`（Windows 为 `Win32_ComputerSystemProduct.UUID`，macOS 为 Hardware UUID，Linux 为 `/etc/machine-id`，web 为 `"web"`） |

- **请求体**：`{ "email": string /* 已 trim */, "password": string }`
- **响应**：better-auth 客户端解构为 `{ data, error }`。成功判定：`data.user` 与 `data.token` 均存在。

  - `data.user` 作为 `AuthUser` 存入本地会话（`id, email, name, emailVerified, image?, createdAt, updatedAt`）。
  - `data.token` 存入本地会话的 `token`（之后用作协作接口 Bearer token）。

- **失败分支**：
  - `error` 非空 → 显示 `error.message ?? "登录失败，请检查邮箱和密码"`。
  - `data.user` 或 `data.token` 缺失 → 「登录未完成，账户服务没有返回有效会话，请重试」。
  - 抛异常 → `e.message ?? "网络错误，请稍后重试"`。
- **后续动作**：`UserState.setSession({ user, token })` 写入 plugin-store 文件 `user.json` 的 `session` 键，并设置 `currentUserAtom`，toast「登录成功」。

### 2.3 获取/校验会话

- **方法与路径**：`GET {accountServiceBaseUrl}/api/auth/get-session`
- **调用时机**：应用启动 `initAuth()`（`app/src/main.tsx:128`），仅当本地 `user.json` 的 `session.token` 存在。
- **请求头**：不手工附加 `x-app-*`，也不手工附加 `Authorization`（依赖 better-auth 客户端默认行为）。
- **响应**：客户端只关心 `data?.user`：
  - 存在 → `currentUserAtom = data.user`；
  - 不存在 → `UserState.clearSession()`；
  - 任何异常（网络错误等）→ `clearSession()`；
  - `finally` 置 `isAuthLoadingAtom = false`。
- **联调注意**：由于客户端把 token 单独存进 `user.json` 而未注入 better-auth 客户端，重建服务端时应按 better-auth 兼容方式同时支持其默认会话凭证（Cookie / Bearer），确保 `getSession()` 能返回当前用户。具体凭证携带方式**需联调确认**（见第 9 节）。

### 2.4 退出登录

- **方法与路径**：better-auth 默认 `POST {accountServiceBaseUrl}/api/auth/sign-out`
- **调用时机**：账户页点击「退出登录」。
- **行为**：请求异常被忽略（`try/catch` 内忽略）；无论成功与否都会 `clearSession()`、`currentUserAtom = null`，toast「已退出登录」。

### 2.5 注册

- 不是 API：点击「前往注册」在系统浏览器打开 `${accountServiceBaseUrl}/register`（默认 `https://hub.graphif.dev/register`）。注册页需由服务端托管，桌面端不直接调用注册接口。

### 2.6 本地存储

- 文件：Tauri plugin-store `user.json`（目录由插件决定），键 `session`：
  - 类型 `StoredSession = { user: AuthUser; token: string }`
  - 仅当 `FeatureFlags.USER` 为真时读写。

---

## 3. 协作 HTTP API

根地址：`resolveCollabHttpBase()`（见 1.1）。所有接口都需要 `Authorization: Bearer <token>`，其中 `token` 来自本地登录会话（`UserState.getSession().token`，文件 `user.json` 的 `session.token`）。若未登录，发起协作前客户端即抛「请先登录 Graphif 账号」。

### 3.1 创建房间

- **方法与路径**：`POST /api/collab/rooms`
- **调用时机**：菜单/快捷键触发 `onStartCollaboration()` → `CollaborationService.createRoom()`（`app/src/core/service/GlobalMenu.tsx:76`）。
- **请求头**：`Content-Type: application/json`、`Authorization: Bearer <token>`
- **请求体**：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `stage` | `StageMapDoc` | 当前工程舞台快照，`{ objects: Record<uuid, SerializedObject>, order: string[] }`（见 5.1）；由 `serialize(project.stage)` 转来 |
| `tags` | `string[]` | 工程标签列表 |
| `references` | `{ sections: Record<string, string[]>; files: string[] }` | 工程引用信息（`project.references`） |

- **成功响应** `CreateRoomResponse`（HTTP 200，JSON）：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `roomId` | `string` | 房间 ID；客户端之后拼进 `collab:<roomId>` 作为工程 URI、路径参数 |
| `inviteCode` | `string` | 邀请码；客户端 trim + `toUpperCase()` 后再用于加入 |
| `version` | `number` | 初始版本号（客户端记为当前版本，`ackMap = clone(stage)`） |
| `stage` | `StageMapDoc` | 服务端确认后的初始文档（客户端用于 ackMap） |
| `tags` | `string[]` | 同上 |
| `references` | 同上 | 同上 |
| `members` | `CollabMember[]` | 成员列表；客户端从其中按 `userId === session.user.id` 找角色，找不到默认 `"owner"` |

- **失败分支**：
  - HTTP 403 且 body 为 `{ error: "forbidden" }`（客户端判断 `e.message === "forbidden"`）：提示「多人协作目前处于早期阶段……请先在群内联系开发者获取邀请码」。说明线上存在创建白名单，具体规则**服务端可自行定义**。
  - 其他非 2xx：按 1.3 提取错误文案并 `toast.error`。
  - 未登录：本地直接抛 `请先登录 Graphif 账号`，不发请求。
- **后续动作**：保存 `roomId/inviteCode/version/ackMap/members/role/userId/sessionToken` → 上传本地未同步附件（`queueAttachmentSync`）→ 建立 WS 连接（`connectWs`）→ 提示「协作房间已创建，邀请码：…」。

### 3.2 加入房间

- **方法与路径**：`POST /api/collab/rooms/join`
- **调用时机**：`onJoinCollaboration()` 输入邀请码（trim + 大写）→ `CollaborationService.joinRoom(inviteCode)`。
- **请求体**：`{ "inviteCode": string }`（已 trim 且转大写）
- **成功响应**：`JoinRoomResponse` = `CreateRoomResponse & { you: CollabMember }`

  | 字段 | 说明 |
  | --- | --- |
  | （同上全部字段） | 房间当前版本、当前文档、成员等 |
  | `you` | 当前登录用户在该房间的成员记录（客户端取 `you.role` 作为自身角色） |

- **失败分支**：非 2xx 按 1.3 抛错，`onJoinCollaboration` 中 `project.collaboration.dispose()` 并 `toast.error(e.message)`；未登录本地抛错。错误文案（如邀请码无效）**服务端可自行定义**。
- **后续动作**：`applyStageMap(joined.stage, tags, references)` 覆盖本地舞台、清空撤销历史 → `listCollabAttachments` 列出附件 → 下载舞台引用到的及列表中的全部附件（已存在则跳过）→ 建 WS → 提示「已加入协作房间」。

### 3.3 列出附件

- **方法与路径**：`GET /api/collab/rooms/:roomId/attachments`
- **路径参数**：`roomId`（`encodeURIComponent` 编码）
- **请求头**：`Authorization: Bearer <token>`
- **成功响应**：

```json
{ "attachments": [ { "attachmentId": "string", "contentType": "string" } ] }
```

  客户端取 `body.attachments ?? []`（字段缺失按空数组处理）。
- **失败分支**：非 2xx 按 1.3 抛错（加入房间流程会中断并 toast）。
- **调用时机**：加入房间时。

### 3.4 上传附件

- **方法与路径**：`PUT /api/collab/rooms/:roomId/attachments/:attachmentId`
- **路径参数**：`roomId`、`attachmentId`（均 `encodeURIComponent`）
- **请求头**：`Authorization: Bearer <token>`；`Content-Type: blob.type || "application/octet-stream"`
- **请求体**：二进制 Blob（原始字节）
- **成功响应**：任意 2xx，客户端不解析 body。
- **失败分支**：`!response.ok` → 抛 `附件上传失败：HTTP <status>`；由调用方 toast（`上传附件失败：…` / `上传附件失败：…`）。服务端应在上传成功后通过 WS 向房间广播 `attachment` 消息（见 4.2），客户端据此通知其他端下载。
- **调用时机**：
  - 创建房间后全量上传本地附件；
  - 协作中每次 `stage-commit`（本地提交）前同步附件（逐个比对 `syncedAttachments` 中的 Blob 引用，不同则重传）；
  - 收到 `attachment-add` 事件（工程添加附件）时排队上传。
  - 上传失败会置状态为 `error`（本地提交路径）或仅 toast（`attachment-add` 事件路径）。

### 3.5 下载附件

- **方法与路径**：`GET /api/collab/rooms/:roomId/attachments/:attachmentId`
- **请求头**：`Authorization: Bearer <token>`
- **成功响应**：二进制内容 + `Content-Type` 响应头（缺省按 `application/octet-stream`）；客户端用 `response.arrayBuffer()` 构造 Blob。
- **失败分支**：`!response.ok` → 抛 `附件下载失败：HTTP <status>`。
- **调用时机**：
  - 加入房间时批量下载（舞台里引用了 `attachmentId` 的 + 列表里的，已存在则跳过）；
  - 收到 WS `attachment` 消息时下载该附件；收到/应用远程 `op` 后扫描新文档中的 `attachmentId` 字段并下载缺失项；失败 toast「同步附件失败：…」。

---

## 4. 协作 WebSocket 协议

### 4.1 连接与握手

- **地址**：`ws(s)://<collab-base>/ws?token=<token>`（token 同时也会在第一条 `auth` 消息里发送）
- **客户端行为**（`CollabTransport.connect`）：
  1. 新建 WebSocket，`onopen` 时立即发送 `{ "type": "auth", "token": "<token>" }`，紧接着发送一次 `{ "type": "ping" }`，并启动 **20 秒** 定时 `ping`（注释：需明显小于服务端 60s 超时）。
  2. `onmessage`：`JSON.parse` 后交给消息处理；解析失败静默忽略。
  3. `onclose`：清除心跳定时器；协作服务把状态置 `disconnected`；若尚未完成首次 `joined`，握手 Promise 以「协作连接已断开」reject。
  4. `onerror`：置状态 `error`；未完成握手则 reject「协作连接失败」。
- **建立房间连接的状态机**（`CollaborationService.connectWs`）：
  1. 状态 `connecting`。
  2. 收到 `auth_ok` → 发送 `{ "type": "join", "roomId": "<roomId>" }`。
  3. 收到 `joined` → 记录 `version`、`ackMap = clone(stage)`、`members`、`presences`（缺省 `[]`）、自身 `role/presence`、`sessionId`、`userId`；状态 `synced`。
  4. 之后进入消息分发（见 5.4）。
- **客户端不会自动重连**；断线后保持 `disconnected`，后续本地提交会因未连接直接返回（并置 `disconnected`）。重连需用户重新加入。

### 4.2 消息类型定义

**客户端 → 服务端**（`ClientToServerMessage`）：

| type | 字段 | 说明 |
| --- | --- | --- |
| `auth` | `token: string` | 连接后第一条消息，用于认证连接身份 |
| `join` | `roomId: string` | 认证后加入房间，之后才会收到房间事件 |
| `op` | `baseVersion: number; delta: unknown; opId: string` | 一次编辑操作。`baseVersion` 为客户端认为的当前服务端版本；`delta` 为 jsondiffpatch delta；`opId` 为 `crypto.randomUUID()` |
| `cursor` | `x: number \| null; y: number \| null` | 光标世界坐标；`null` 表示离开画布/清除光标。客户端节流约 33ms 发送一次 |
| `cursor_chat` | `x: number \| null; y: number \| null; text: string` | 光标旁文字，最多 200 字；`x/y=null` 或 `text=""` 表示清除；客户端在输入时实时发送，5 秒无输入自动清除并发送空消息 |
| `ping` | 无 | 心跳，20s 一次 |

**服务端 → 客户端**（`ServerToClientMessage`）：

| type | 字段 | 说明 |
| --- | --- | --- |
| `auth_ok` | `user: { id: string; email: string; name: string }` | 认证成功；客户端据此发送 `join` |
| `joined` | `roomId; version; stage: StageMapDoc; tags: string[]; references: {sections: Record<string,string[]>; files: string[]}; members: CollabMember[]; presences: CollabPresence[]; you: CollabPresence` | 加入成功后的完整房间快照；`you` 必须包含本连接的 `sessionId`、`userId`、`role` 等 |
| `op` | `version: number; delta: unknown; from: string; opId: string` | 操作已提交到新版本。`opId` 与客户端 in-flight 相同 → 视为自己的确认（不重新应用）；否则作为远程 op 应用到 `ackMap` 并覆盖本地文档。`from` 客户端目前仅注释为 userId（同账号多端仍会作为远程 op 应用） |
| `reject` | `baseVersion: number; serverVersion: number; reason: string; stage?: StageMapDoc; tags?: string[]; references?: {...}` | 操作被拒绝。若带 `stage`：客户端用其重置舞台、版本设为 `serverVersion`、状态 `synced`，提示「与服务器状态冲突，已同步为最新版本」；若不带 `stage`：状态置 `error`，toast「操作被拒绝：<reason>」 |
| `presence` | `event: "join" \| "leave"; presence: CollabPresence` | 连接级在线列表变化；leave 时同时移除该 session 的远端光标和光标聊天 |
| `cursor` | `sessionId: string; x: number \| null; y: number \| null` | 远端光标；`x/y` 为 null 则删除；自己 sessionId 的消息忽略 |
| `cursor_chat` | `sessionId: string; x: number \| null; y: number \| null; text: string` | 远端光标聊天；空值或自己 sessionId 忽略 |
| `member` | `event: "join" \| "leave" \| "role"; member: CollabMember` | **@deprecated 兼容旧服务端**，按 userId 更新 `members`，不代替 presence；leave 时移除成员；其他事件按 userId 新增/更新 |
| `attachment` | `attachmentId: string; contentType: string` | 附件已就绪，客户端下载（已存在则跳过） |
| `error` | `message: string` | 通用错误，toast「协作错误：<message>」 |
| `pong` | 无 | 心跳响应（客户端当前不处理 pong） |

### 4.3 消息时序

```text
Client                                   Server
  |-- WS connect /ws?token=... ------------->|
  |-- {"type":"auth","token":"..."} -------->|
  |-- {"type":"ping"} ---------------------->|
  |<-- {"type":"auth_ok","user":{...}} ------|
  |-- {"type":"join","roomId":"..."} ------->|
  |<-- {"type":"joined",...完整快照...} ------|
  |<-- {"type":"presence","event":"join",...}|  （对房间内其他连接广播）
  |                                           |
  |-- {"type":"op","baseVersion":N,...} ---->|
  |<-- {"type":"op","version":N+1,...,"opId":..} ---- （广播给房间内所有连接，含发起者）
  |                                           |
  |-- {"type":"cursor",...} ---------------->| -> 广播给其他连接
  |-- {"type":"cursor_chat",...} ----------->| -> 广播给其他连接
  |<-- {"type":"ping"/"pong"} ---------------|
  |                                           |
  |<-- {"type":"attachment","attachmentId"} -| （附件上传后广播）
  |<-- {"type":"reject","baseVersion":N,"serverVersion":M,"reason":...[, "stage":...]} --|
  |-- close --------------------------------->| -> 广播 presence leave
```

---

## 5. 协作工作原理与分支细节

### 5.1 文档模型 `StageMapDoc`

定义于 `stageMap.ts`：

```ts
type StageMapDoc = {
  objects: Record<string, unknown>; // uuid -> 序列化对象（含 `_` 类型字段、uuid 等）
  order: string[];                  // 舞台顶层对象顺序（uuid 数组）
};
```

- `snapshotMap()`：`stageArrayToMap(serialize(project.stage) as unknown[])`。
  - `serialize` 来自 `@graphif/serializer`，输出“舞台顶层对象数组”。每个顶层元素是带 `_` 类型标识的序列化对象；同对象内部对其他对象的引用写作 `{ $: "/index" }`（JSON 路径）。
- `stageArrayToMap(serializedStage)`：
  - 收集顶层元素（有 `_` 且有字符串 `uuid`）的顺序到 `order`，并以 `uuid` 为 key 写入 `objects`；
  - 全树遍历，把 `{ $: "/index" }` 形式的路径引用改写为 `{ $u: "<目标对象 uuid>" }`（路径无法解析到 uuid 时保留原样）；
  - `$` 引用整体（仅含单个 `$` 键）不继续下钻；`_` 键不参与路径索引。
  - 注意：只有顶层 `order` 中的对象保证有稳定 uuid；如果修改器/引用是内联在对象里的，改写行为见函数实现。
- `stageMapToArray(doc)`：
  - `order` 先按顺序过滤出存在于 `objects` 的 uuid；再把 `objects` 里符合 UUID 正则（`/^[0-9a-f]{8}-...$/i`）但不在 order 中的 uuid 追加到末尾；
  - 按顺序建立 `uuid -> index`，把 `{ $u: uuid }` 改写回 `{ $: "/index" }`；未知 `$u` 抛 `Unknown uuid reference: <uuid>`；
  - 输出数组交由 `deserialize(array, project)` 还原舞台。
- 远程应用（`applyStageMap`）：反序列化后替换 `project.stage`，若提供则替换 `tags`、`references`，`stageManager.updateReferences()`，并**清空撤销历史**，`applyingRemote` 标记期间不触发本地提交，最后 `ackMap = cloneStageMap(doc)`。

### 5.2 delta 与版本

- delta 使用 `jsondiffpatch`（`diffStageMap` / `patchStageMap`），**diff/patch 配置必须一致**：
  - `objectHash(obj)`：若对象有字符串 `uuid` 字段返回该 uuid（让数组元素按 uuid 对齐，支持移动识别）；
  - `arrays: { detectMove: true, includeValueOnMove: false }`；
  - 标准 `jsondiffpatch` 默认行为（未启用 textDiff 等选项）。
- 客户端本地提交流程（`onLocalCommit`）：
  1. 未激活（未加入房间或 idle）或 `applyingRemote` 时忽略。
  2. 非 `owner`/`editor`：toast「当前为只读权限，无法编辑」并 `applyStageMap(ackMap)` 回滚。
  3. WS 未连接：状态 `disconnected`，返回（不发送）。
  4. `dirty = true`；先等待附件上传队列；失败则状态 `error` + toast 并返回。
  5. `flushIfDirty()`：要求 `dirty && !inFlightOpId && connected && active`。计算 `delta = diffStageMap(ackMap, snapshotMap())`；无 delta 则清 dirty 返回；否则生成 `opId = crypto.randomUUID()`，记 `inFlightOpId`、`dirty=false`，发送 `op{baseVersion: version, delta, opId}`。
- 客户端同一时刻**只允许一个未确认 op**（`inFlightOpId`）。确认或拒绝后若 `dirty` 变为 true 则继续 flush 下一笔。
- 收到 `op`：
  - `opId === inFlightOpId`：这是自己 op 的确认 → `ackMap = patchStageMap(ackMap, delta)`、`version = msg.version`、状态 `synced`、清 `inFlightOpId`、尝试 `flushIfDirty()`。若 patch 失败（服务器 delta 异常）：清 `inFlightOpId`、`ackMap = snapshotMap()`、`version = msg.version`、emit 状态。
  - 否则为远程 op：若本地有 in-flight 则将其作废并 `dirty = true`（本地未确认修改会在远程 op 应用后失效）；`next = patchStageMap(ackMap, delta)` → `applyStageMap(next)` → 下载新文档里新出现的附件 → `version = msg.version`、状态 `synced`、尝试 flush。patch 失败 toast「应用远程编辑失败，请重新加入房间」。
- 服务端职责（由客户端行为推断的约定）：
  - 每个房间维护单调递增 `version` 与当前 `stage/tags/references`；
  - 收到 `op` 时：若 `baseVersion === 当前 version` 且发送者有编辑权限（或按自身策略） → 应用 delta（正常应产出合法 `StageMapDoc`）→ `version += 1` → 向房间内**所有连接**（含发起者）广播 `op{version, delta, from, opId}`；
  - 若 `baseVersion !== 当前 version`（或其他冲突） → 向发起者回 `reject{baseVersion, serverVersion: 当前 version, reason, stage?, tags?, references?}`。带完整状态可令客户端自动恢复；仅表示拒绝则客户端进入 `error`；
  - 只读（`viewer`）连接发来的 `op` 应被拒绝（`reason` 客户端未约束）。
- 初始版本：创建房间响应的 `version` 为协作起点；`joined` 的 `version` 与之一致（加入时）。

### 5.3 成员、在线连接与角色

- `CollabMember`（**账号级**，持久化）：`{ userId, role, name, email }`，`role: "owner" | "editor" | "viewer"`。
- `CollabPresence`（**连接级**，在线）：`{ sessionId, userId, role, name, email, color }`；同一用户多端各一条 presence，各自独立 `sessionId`。
- 客户端角色判定：`canEdit = role === "owner" || role === "editor"`。角色来源：创建房间时从 `members` 按当前用户匹配（缺省 `"owner"`）；加入房间时取 `you.role`；`joined.you.role` 也会覆盖；后续 `presence` 更新仅影响在线列表，`member` 事件（legacy）可更新 `members`。
- `presence.color`：用于在线列表色点、光标颜色、光标聊天输入框边框色；颜色如何分配**服务端可自定义**（客户端只展示字符串，通常为 CSS 颜色如 `#3b82f6`）。
- `presence` 消息：连接级 join/leave 广播；`leave` 时客户端移除对应 presence、光标与光标聊天。`joined.presences` 应包含当前房间所有在线连接（含自己），`you` 与其中自己的记录一致。
- 客户端 UI 按 `presence.sessionId` 去重，按 `userId` 分组显示多端（`#2` 等）。
- 服务端应保证：`joined.members` 含角色权限；viewer 不能通过 `op` 修改（否则客户端本地只读提示之外没有第二道保护）。

### 5.4 消息分发优先级（`handleServerMessage`）

- `auth_ok` / `joined`：仅在握手阶段（`connectWs` 内、`settled=false`）被消费；握手完成后不会在此分支处理。
- `op` → 5.2；`reject` → 5.2。
- `attachment` → 下载该附件。
- `presence` → 更新在线列表并 emit `collab-presences` 与状态快照。
- `cursor` / `cursor_chat`：忽略自己 `sessionId`；null 删除，否则写入并请求重绘。
- `member`：legacy 更新 `members` 并 emit `collab-members`。
- `error`：toast「协作错误：<message>」。
- 未知 type / `pong`：忽略。

### 5.5 光标与光标聊天

- 本地 `pointermove`（仅协作激活且 WS 已连接）：节流 ≥33ms，将屏幕坐标经 `canvas.clientToView` + `renderer.transformView2World` 转为世界坐标，保存 `lastLocalCursor`，发送 `cursor{x, y}`；若光标聊天输入框打开，同步移动输入框位置并发送当前文本。
- `pointerleave`：发送 `cursor{x:null, y:null}`。
- 光标聊天输入框：DOM 动态创建，最多 200 字符，`Escape`/`Enter` 关闭并发送 `cursor_chat{x:null,y:null,text:""}`；5 秒无输入自动关闭。
- 远端光标/聊天：世界坐标由 `renderer.transformWorld2View` 渲染；消息来自服务端广播（应排除发送者自己，客户端也按 sessionId 过滤）。

### 5.6 附件同步流程

1. **创建房间**：`createRoom` 成功 → `queueAttachmentSync()` 全量上传本地 `project.attachments`（`Map<attachmentId, Blob>`）中与 `syncedAttachments` 不匹配的项 → 逐条 `PUT`。上传不主动发 WS 通知（房间刚建，没有其他端；服务端若希望也可广播）。
2. **协作者上传**：`attachment-add` 事件 → 若协作激活，排队上传；成功后服务端应广播 `attachment{attachmentId, contentType}`，其他端下载。
3. **本地提交前**：`onLocalCommit` 先 `await queueAttachmentSync()`，确保 op 引用的新附件已上传；失败则状态 `error` + toast，不发送 op。
4. **加入房间**：先下载舞台 `stage` 中所有 `attachmentId`（递归扫描对象任意层级的字符串 `attachmentId` 字段）+ `GET attachments` 列表里的附件；已有则跳过。
5. **收到远程 op / attachment**：对远程文档递归找出全部 `attachmentId`，下载缺失项。
6. 下载后 `project.attachments.set(id, blob)`、记录 `syncedAttachments`，`project.loop()` 重绘。
- 服务端存储附件需按 `roomId + attachmentId` 索引并保存 `contentType`；上传与读取都要校验房间/权限（具体规则服务端可自定义）。

### 5.7 连接生命周期与状态

- 状态机：`idle` → `connecting` → `synced`；异常/断线为 `error` / `disconnected`。
- `leave()`：断开 WS，清空 roomId、inviteCode、role、members、presences、远端光标/聊天、in-flight、dirty、version、userId、sessionId、sessionToken、syncedAttachments、ackMap，状态 `idle`（同时关闭光标聊天输入框）。
- WS 断开不会自动重连；客户端不会在断线期间重发未确认 op（`inFlightOpId` 保留直到 `leave` 或下一次 `joined` 覆盖，重连需重新加入）。
- 协作工程使用 `collab:` URI（`collab:<inviteCode>` 起始，加入后改为 `collab:<roomId>`），本地不持久化（`FileSystemProviderCollab` 的 `write()` 抛「协作会话请使用「另存为」保存到本地文件」）。

---

## 6. 其他云端 HTTP 与链接

> 本章接口均使用原始 `import.meta.env.LR_API_BASE_URL`（不 trim、无默认值）；未配置时公告/遥测/扩展市场等功能关闭。

### 6.1 公告

- **方法与路径**：`GET {LR_API_BASE_URL}/api/announcements`
- **调用时机**：欢迎窗口挂载且 `LR_API_BASE_URL` 非空；组件卸载时 abort。
- **请求头**：无（未带 token）。
- **响应**：JSON 数组，元素类型 `Announcement`：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `string` | 公告唯一 ID，客户端用作本地已读键 `announcement:<id>`，需稳定唯一 |
| `title` | `string` | 标题 |
| `time` | `string` | 时间，客户端用 `new Date(time).toLocaleString()` 展示 |
| `author` | `string` | 作者 |
| `content` | `string` | 正文，按 Markdown 渲染 |

- **分支**：
  - 客户端不做运行时校验，直接 `as Announcement[]`；请求失败、非 2xx（抛「获取公告失败：HTTP <status>」）或解析失败均进入 catch → 界面显示「暂时无法获取公告」。
  - 逐条用 `Tutorials.isFinished("announcement:" + id)` 过滤，仅显示未确认项（本地 plugin-store 文件 `tourials.json`）。
  - 点击确认：先发遥测 `announcement_confirmed`（`data: { announcementId }`），再本地标记已读并从列表移除，无其他云端请求。

### 6.2 遥测

- **方法与路径**：`POST {LR_API_BASE_URL}/api/telemetry`
- **请求头**：`Content-Type: application/json`（无鉴权）。
- **请求体**：

```json
{ "event": "string", "user": "<deviceId>", "data": { } }
```

  - `event`：事件名（约定原则上不塞动态参数），实际值中英文混杂，如 `启动应用`、`announcement_confirmed`、`credits_opened`、`credits_scrolled_to_bottom`、`credits_donate_clicked`、`修改设置`。
  - `user`：设备 ID（`getDeviceId()` 懒加载缓存）。
  - `data`：任意对象（默认 `{}`）；如 `启动应用` 为 `{version, os, arch, osVersion, cpu, cpuCount}`。

- **发送条件**（全部满足）：非 `import.meta.env.DEV`、`FeatureFlags.TELEMETRY`、`Settings.telemetry`（默认 true）、`deviceId` 非空。
- **响应**：不检查、不读取；非 2xx 与异常仅 `console.warn`，不影响功能。

### 6.3 捐赠/支持者名单

- **方法与路径**：`GET {accountServiceBaseUrl}/api/donations`
- **请求头**：无；请求带 `AbortSignal`，调用方 15 秒超时。
- **响应**：JSON 数组，每项（多余字段忽略）：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `user` | `string` | 支持者名称；空字符串显示为「匿名」 |
| `amount` | `number`（有限数） | 金额；负数显示为支出（服务器图标） |
| `note?` | `string` | 备注 |
| `currency?` | `string` | 货币，缺省展示 `CNY` |

- **分支**：
  - `!ok` → 抛「支持者名单请求失败（HTTP <status>）」；
  - 非数组或任一字段类型不符 → 抛「支持者名单格式异常，请稍后重试」；
  - 超时 → 「请求超时，请检查网络后重试」；
  - 展示顺序为 `[...donations].reverse()`（客户端反转，推测服务端按升序返回，**未约束**）；无数据应返回 `[]`。
- **调用时机**：Credits 页挂载、刷新、重试。

### 6.4 仅作为链接打开的路径

| 地址 | 用途 |
| --- | --- |
| `{accountServiceBaseUrl}/register` | 注册页（系统浏览器） |
| `{LR_API_BASE_URL}/ext/marketplace` | 扩展市场（系统浏览器；未配置 env 时会打开 `undefined/ext/marketplace`） |
| `https://assets.graphif.dev/{path}` | 教程 `.prg` 与音效文件下载（`AssetsRepository`，`!ok` 抛 `Failed to fetch asset: {status} {statusText}`） |
| `https://release.project-graph.top/update/{{target}}/{{arch}}/{{current_version}}` | Tauri 官方 updater 端点（标准 Tauri updater JSON + 配置内 minisign 公钥，Windows 安装模式 `passive`） |
| graphif.dev / project-graph.top / GitHub 链接 | 文档、捐赠、关于等外链 |

### 6.5 第三方接口（不属于自建服务器范围）

- **AI 聊天**：`DefaultChatTransport` 的 `api: "/api/project-graph-ai-chat"` 被自定义 `fetch` 拦截，**不会发出网络请求**；实际由 `createOpenAICompatible` 直接请求用户设置的 `Settings.aiApiBaseUrl`（默认 `https://generativelanguage.googleapis.com/v1beta/openai/`），使用 OpenAI-Compatible `/chat/completions` 流式接口，`apiKey = Settings.aiApiKey || undefined`，`model = Settings.aiModel`（默认 `gemini-2.5-flash`），额外头来自 `Settings.aiCustomHeaders`（每行 `Name: Value`，忽略空行与 `#`，同名后者覆盖，可覆盖任意头含 Authorization）。非 2xx 抛 `API 请求失败 ({status}): {text}`。图像识别走同一配置。不经过登录 token，也不经过自家服务器。
- **OpenRouter 上下文窗口**：当 `aiApiBaseUrl` 主机为 `openrouter.ai` 且未手动设置窗口时，`GET https://openrouter.ai/api/v1/model/{model 分段编码}`，可选 Bearer `aiApiKey`，要求 `{ data: { context_length: int > 0 } }`。
- **Openverse 图片搜索**：`https://api.openverse.org/v1/images/`。
- **MCP 服务器**：用户自行配置的 HTTP/stdio MCP 服务（见 7.4）。

---

## 7. 本地接口：CLI / Tauri / 扩展 / MCP / 技能

> 本章为进程内/本机接口，**不面向服务端实现**，收录是为了文档完整性，以及后续让外部 Agent 驱动桌面端/工程时参考。

### 7.1 CLI（`@graphif/project-graph-cli`）

- **入口**：`packages/project-graph-cli/src/cli.mjs`（bin `cli`），经 `tsx/esm` 加载 `app/src/cli/project-graph.ts`；根脚本 `pnpm cli -- <args>`。运行要求 Node 26+、Corepack、pnpm 11.3 及已安装依赖（`docs/agents/cli.md`）。
- **语法**：

```text
project-graph tool list
project-graph tool describe <tool>
project-graph tool invoke <tool> --project <path> --input <JSON> [--allow-upgrade]
project-graph --help | --version
```

  `tool invoke` 参数位置固定（`args[3]=="--project"`、`args[5]=="--input"`），`--allow-upgrade` 只能在末尾；开头多余的 `--` 会被剥离。

- **输出约定**：
  - 成功：stdout 输出**恰好一个 JSON 值** + 换行（`undefined` 输出 `null`），stderr 为空。
  - 失败：stdout 为空，stderr 输出**一个 JSON 错误对象** `{ code, message[, details] }`。
- **退出码**：`0` 成功；`2` 本地用法/校验错误；`130` `CANCELLED`；`1` 其余运行错误。（worker 内部 `75` 表示占用，不会透出。）
- **错误码**：
  - CLI 本地：`INVALID_COMMAND`、`UNKNOWN_TOOL`、`INVALID_JSON`、`TOOL_INPUT_INVALID`、`PROJECT_NOT_FOUND`、`PROJECT_BUSY`、`PROJECT_MUST_BE_OPEN`、`RUNTIME_CLEANUP_FAILED`、`RUNTIME_HOST_UNAVAILABLE`、`CANCELLED`。
  - 工程/运行：`PROJECT_UPGRADE_REQUIRED`、`PROJECT_VERSION_UNSUPPORTED`、`PROJECT_LOAD_FAILED`、`PROJECT_MUST_BE_OPEN`、`TOOL_EXECUTION_FAILED`、`PROJECT_SAVE_FAILED`、`CANCELLED`。
  - 对象引用：`invalid_ref_format`、`unknown_ref`、`stale_ref`、`wrong_ref_kind`（带 `details:{ref}`）、`PROJECT_REFERENCE_SAVE_FAILED`（可带 `details:{projectSaved:true}`）。
  - ownership helper：`OWNERSHIP_HELPER_UNAVAILABLE`、`OWNERSHIP_HELPER_INVALID_RESPONSE`、`OWNERSHIP_HELPER_FAILED`、`PROJECT_NOT_FOUND`、`PROJECT_LOAD_FAILED`。
- **closed vs open 路由**：
  - 先用 `prepareBuiltInToolInvocation` 校验输入与能力需求；需要 `selection` / `viewport` 能力的 10 个工具（6 选择 + 4 视口）在无匹配 Open Project 时返回 `PROJECT_MUST_BE_OPEN`。
  - `.prg` 路径先 `realpathSync` 规范化；若已有进程持有所有权：owner 可连接 → 通过桌面端 loopback 桥转发执行；否则等待约 5s 重试一次，仍忙返回 `PROJECT_BUSY`。
  - Closed 模式：一次性加载工程，只读工具直接执行；成功且 `projectState === Unsaved` 时保存工程（`includeThumbnail:false`，临时文件 + rename 原子替换），再保存 AI 引用快照。版本高于当前返回 `PROJECT_VERSION_UNSUPPORTED`，低于当前且无 `--allow-upgrade` 返回 `PROJECT_UPGRADE_REQUIRED`。
  - Open 模式：由运行的桌面端在内存中执行，改动是未保存的实时状态。
- **桌面端 loopback 桥**（`app/src-tauri/src/project_runtime_bridge.rs`）：
  - 桌面端监听 `127.0.0.1:0`，端点 `tcp://127.0.0.1:<port>`；CLI 为 TCP 客户端。
  - 请求单行 JSON：`{requestId, projectPath, toolName, input}`；取消：`{cancelRequestId}`。
  - 响应单行 JSON：`{ok:true, value}` 或 `{ok:false, error:{code, message}}`；宿主异常统一 `RUNTIME_HOST_UNAVAILABLE`。
  - Rust 通过 Tauri 事件 `project-runtime-invocation` 发给前端：`{kind:"invoke", requestId, projectPath, toolName, input}` / `{kind:"cancel", requestId}`；前端用命令 `respond_project_runtime_bridge(requestId, response)` 回写。
- **取消**：SIGINT/SIGTERM → `AbortController`，协作式取消，无超时、不硬杀；无 cancel 子命令、不支持 stdin 取消。
- **生产物化**：`pnpm --filter @graphif/project-graph materialize:cli --outDir <empty>`（需先构建 ownership helper 并设 `PROJECT_GRAPH_CLI_VERSION`、`PROJECT_GRAPH_OWNERSHIP_HELPER_PATH`），产出预编译 CLI + 依赖 + 原生 helper，不打包 Node 运行时。

### 7.2 Tauri 命令（`app/src-tauri/src/lib.rs`）

| 命令 | 作用 / 入参 → 返回 |
| --- | --- |
| `write_stdout(content)` / `write_stderr(content)` / `exit(code)` | CLI 模式输出与退出 |
| `take_pending_open_files()` | 取出待打开文件路径 `string[]` |
| `acquire_desktop_project_ownership(project_path)` / `acquire_desktop_project_ownership_for_save(project_path)` / `make_desktop_project_ownership_connectable(ownership_id)` / `release_desktop_project_ownership(ownership_id)` | 工程文件所有权（锁文件位于 `<dataDir>/liren.project-graph/project-ownership/<hash>.lock` 与 `*.connectable.lock`，可用 `PROJECT_GRAPH_OWNERSHIP_DIRECTORY` 覆盖） |
| `load_project_reference_snapshot(project_uri, legacy_project_uri?)` / `save_project_reference_snapshot(project_uri, references)` | AI 对象引用快照存取 |
| `respond_project_runtime_bridge(request_id, response)` | 前端响应 loopback 桥请求 → `boolean` |
| `read_folder_structure(path)` → `FolderEntry{name,is_file,path,children?}`；`exists(path)`；`read_folder(path)`；`read_folder_recursive(path, file_exts)`；`delete_file(path)`；`read_text_file(path)`；`read_file_base64(path)`；`write_text_file(path, content)`；`write_file_base64(content, path)`；`create_folder(path)` | 文件系统（`cmd/fs.rs`） |
| `run_command(program, cmd_args, stdin?)` → `{code, stdout, stderr}` | 执行外部命令（`cmd/shell.rs`） |
| `get_device_id()`、`get_distribution()` | 设备 ID（Win 注册表/PowerShell UUID、mac Hardware UUID、Linux machine-id）与发行版 |
| `mcp_stdio_start(config)` → `tools[]`、`mcp_stdio_list_tools(server_name)`、`mcp_stdio_call_tool(server_name, tool_name, arguments?)`、`mcp_stdio_stop(server_name)` | MCP stdio 客户端管理（`cmd/mcp.rs`，配置 `{serverName, command, args, cwd?, env}`） |
| macOS 专用 `style_macos_menu_icons`；调试专用 `load_cli_desktop_acceptance_manifest` 等 | — |

- 插件注册：fs、store、http、dialog、os、shell、deep-link（协议 `prg`）、clipboard-manager、cli、process、system-info、window-state、updater、global-shortcut（devtools/debug）。
- 文件关联 `.prg`（MIME `application/vnd.project-graph`）。无 single-instance 插件，互斥由 ownership helper 承担。

### 7.3 扩展系统（进程内）

- 从 `<appDataDir>/extensions/` 加载（目录或 `.prg` zip 包），包内含 `metadata.msgpack`、`extension.js`、`README.md`、`icon.{svg,webp,png,jpg}`；`Settings.disabledExtensions` 可禁用；扩展在 Web Worker 中运行，经 Comlink 暴露宿主 API（`app/src/core/extension/api/host.tsx`）。
- 宿主 API 命名空间：`toast_*`、`dialog_confirm|input|copy|buttons`、`fetch` / `fetch_base64|json|binary`、`shell_execute`、`settings_getOwn|setOwn|getGlobal|setGlobal`（禁止读 `aiApiKey`、禁止写 `aiApiBaseUrl`）、`keybinds_register|unregisterAll`、`themes_register`、`tabs_getAll|getAllProjects|getCurrent|getCurrentProject`、`entity_registerType|onClick|create`、`form`。仅本地进程内使用，不对服务端开放。

### 7.4 MCP 客户端配置

- 存储：LazyStore `ai-mcp-servers.json`，键 `servers`，快照 `{ version: 2, definitions: [...], runtime: { [name]: { enabled, enabledTools, cachedTools, trustedDefinitionHash? } } }`。
- 传输：`stdio`（`command/args/cwd?/env?`）与 `streamable-http`（`url/headers?`）；不支持 `sse`。导入 JSON 根键必须是 `mcpServers` 或 `servers`。
- 服务名规范化：小写、`-` 连接、≤24 字符。工具模型名：`mcp__<server>__<tool>`，tool 内非 `[a-zA-Z0-9_-]` 转 `_`，>32 字符取前 25 + `_` + md5 前 6 位。
- 审批：默认 `needsApproval = true`（受 `requireApproval` 控制）；定义指纹 `md5(canonicalize(definition))`。

### 7.5 Agent 技能

- 目录：用户级 `~/.agents/skills/`，工程级 `<工程文件目录>/.agents/skills/`（仅 `file:` 工程且已信任时加载）。信任存 LazyStore `ai-skill-trust.json`，键 `project:<uri>:trusted`。
- 技能目录含 `SKILL.md`（YAML frontmatter：`name`、`description`；`name` 小写字母/数字/连字符、≤64 且等于目录名；正文非空）；资源单文件 ≤256KB、最多列出 200 个、深度 ≤5。
- 合并规则：工程级覆盖同名用户级。流程：模型调用 `activate_skill({name})` 生成快照，`read_skill_resource({skill, relativePath})` 读取资源。

---

## 8. 工程文件与存储投影

> 协作服务端只直接接触 `stage`（`StageMapDoc`）、`tags`、`references` 三种数据；本节给出它们与本地 `.prg` 工程文件的关系，便于理解数据来源与完整性要求。

### 8.1 `.prg` 工程文件（ZIP，全部条目 `level:0`）

| 条目 | 内容 |
| --- | --- |
| `stage.msgpack` | `serialize(stage)` 的输出（msgpack） |
| `tags.msgpack` | `string[]` |
| `reference.msgpack` | `references` |
| `metadata.msgpack` | `PrgMetadata { version: string; extension?: {id,name,description,version,author} }`，默认 `2.0.0`，当前最新 `2.7.0`；不合法时回退默认 |
| `README.md`（可选） | 工程说明 |
| `attachments/<uuid>.<ext>`（可选） | 附件原始字节，文件名须 `[a-zA-Z0-9-]+` |
| `thumbnail.png`（可选） | 缩略图 |

- `parseProjectFile` 返回 `{ serializedStageObjects, tags, references, metadata, readme }`；写入时保留未知 zip 条目与附件原始字节。
- `references` 类型：`{ sections: Record<string, string[]>; files: string[] }`（`app/src/core/Project.tsx:368`）。

### 8.2 stage 序列化与 `StageMapDoc` 的映射

- `stage` 序列化为数组，每个顶层元素含 `_`（类型标识）与 `uuid`；对象内部对其他对象的引用写作 `{ $: "/index" }`（数组路径）。
- 协作协议使用 `StageMapDoc`（`stageMap.ts`）：
  - `objects: Record<uuid, 序列化对象>`，`order: uuid[]`（顶层顺序）；
  - 所有 `{ $: "/index" }` 改写为 `{ $u: "<目标 uuid>" }`；
  - 反向由 `order` 生成索引，把 `{ $u: uuid }` 还原为 `{ $: "/index" }`；未知 `$u` 抛错。
- 完整算法与 diff/patch 规则见 5.1、5.2。服务端在应用 delta 后应校验结果仍满足 `StageMapDoc` 形状（`objects` 为对象、`order` 为数组）；更深的 `$u` 引用完整性由客户端反序列化时校验。

### 8.3 附件

- 客户端本地附件表为 `project.attachments: Map<attachmentId, Blob>`；舞台序列化对象中任意层级可出现 `attachmentId: string` 字段，客户端据此发现需同步的附件。
- 服务端需保存 `roomId + attachmentId` 对应的原始字节与 `contentType`；附件不属于 `stage` 文档，不参与 delta/版本号，但随房间共享。

### 8.4 AI 对象引用（独立存储，与协作无关）

- 存于 `<dataDir>/liren.project-graph/ai-project-references.json`：`{ version: 1, references: { entries: [{ ref: "n1"|"e1", uuid }], nextNodeRef, nextEdgeRef }, updatedAt }`。不上传到协作服务器。

---

## 9. 未知项与服务端设计决策清单

仓库中没有服务端源码，以下各项客户端均未约束，重建时可自行定义（建议保持宽松兼容、错误文案清晰）：

### 认证
- better-auth 各路由的完整响应体/状态码/错误结构：只需满足 better-auth 1.7.7 客户端约定；`sign-in/email` 必须返回 `user`（含 `id/email/name/emailVerified/image?/createdAt/updatedAt`）与 `token`。
- `getSession` / `signOut` 的会话凭证携带方式需联调确认（客户端未手动带 `Authorization`，也未配置 bearer 插件；需确认 plugin-http 是否发送 better-auth 的 Cookie，服务端应同时兼容 Cookie 与 Bearer）。
- 注册页 `/register` 的实现（邮箱验证、密码策略等）完全自由；额外的 better-auth 端点（如 `sign-up/email`、`forget-password`）按需提供。
- `x-app-name` / `x-app-version` / `x-device-id` 仅登录时发送，是否校验/记录由服务端决定。
- 登录失败文案：客户端会回退到 `error.message ?? "登录失败，请检查邮箱和密码"`，建议返回 `{ "message": "..." }` 形态的错误。

### 协作
- `roomId` 格式（建议 UUID）、`inviteCode` 格式与长度（客户端输入示例 `ABCD1234`，会 trim + 大写）。
- 创建房间的白名单逻辑（客户端特判 `{ "error": "forbidden" }` → 403）。
- 房间角色管理：客户端无邀请/踢人/改角色接口；`owner/editor/viewer` 在创建/加入时确定；`member` 消息标记为旧协议兼容。可提供管理接口或用服务端配置决定。
- 房间持久化、过期/清理、人数上限、单房间文档大小上限。
- 附件大小上限、允许的 MIME、是否校验附件确被舞台引用。
- `presence.color` 的分配算法（客户端只作为 CSS 颜色展示，建议从固定调色板轮流取色）。
- `reject.reason` 文案、何时带 `stage/tags/references`（带完整状态 → 客户端自动恢复；不带 → 客户端进入 `error` 并展示 reason）。
- 对 `op` 的服务端校验强度：至少应验证 `baseVersion`、发送者角色、结果仍为合法 `StageMapDoc`；`delta` 结构本身由 `jsondiffpatch` 处理。
- 未认证/未加入房间就发 `op/cursor` 的处理；连接断开后的房间保留策略；重连由用户重新加入（客户端不自动重连）。
- `presence` 的广播范围（通常房间内除自己外所有连接）；`joined.presences` 应包含自己。
- `from` 字段语义（客户端注释为 userId），同账号多端仍按远程 op 应用，不能按 `from === userId` 跳过。

### 其他云端
- `/api/announcements`：排序、额外字段、超时与错误体；`id` 需稳定唯一；返回非数组客户端按加载失败处理。
- `/api/telemetry`：响应内容、限流、存储字段均自由；`data` 任意；无鉴权。
- `/api/donations`：排序约定（客户端反转展示）、额外字段、错误体、限流；无数据返回 `[]`。

### 客户端配置
- `LR_API_BASE_URL` / `LR_COLLAB_BASE_URL` 是构建期变量；自建服务需通过 `.env*` 或构建参数注入，或在客户端增加运行期配置（属于对客户端的可选改动，非服务端契约）。

---

## 10. 附录：协议类型定义

### 10.1 协作协议（`app/src/core/service/collaboration/CollabProtocol.ts`）

```ts
export type CollabRole = "owner" | "editor" | "viewer";

/** 持久化成员（按账号） */
export type CollabMember = {
  userId: string;
  role: CollabRole;
  name: string;
  email: string;
};

/** 在线连接（按 session，同用户多端各一条） */
export type CollabPresence = {
  sessionId: string;
  userId: string;
  role: CollabRole;
  name: string;
  email: string;
  color: string;
};

export type ClientToServerMessage =
  | { type: "auth"; token: string }
  | { type: "join"; roomId: string }
  | { type: "op"; baseVersion: number; delta: unknown; opId: string }
  | { type: "cursor"; x: number | null; y: number | null }
  | { type: "cursor_chat"; x: number | null; y: number | null; text: string }
  | { type: "ping" };

export type ServerToClientMessage =
  | {
      type: "joined";
      roomId: string;
      version: number;
      stage: StageMapDoc;
      tags: string[];
      references: { sections: Record<string, string[]>; files: string[] };
      members: CollabMember[];
      presences: CollabPresence[];
      you: CollabPresence;
    }
  | { type: "op"; version: number; delta: unknown; from: string; opId: string }
  | {
      type: "reject";
      baseVersion: number;
      serverVersion: number;
      reason: string;
      stage?: StageMapDoc;
      tags?: string[];
      references?: { sections: Record<string, string[]>; files: string[] };
    }
  | { type: "presence"; event: "join" | "leave"; presence: CollabPresence }
  | { type: "cursor"; sessionId: string; x: number | null; y: number | null }
  | { type: "cursor_chat"; sessionId: string; x: number | null; y: number | null; text: string }
  | { type: "member"; event: "join" | "leave" | "role"; member: CollabMember } // @deprecated 兼容旧服务端
  | { type: "attachment"; attachmentId: string; contentType: string }
  | { type: "error"; message: string }
  | { type: "pong" }
  | { type: "auth_ok"; user: { id: string; email: string; name: string } };

export type CreateRoomResponse = {
  roomId: string;
  inviteCode: string;
  version: number;
  stage: StageMapDoc;
  tags: string[];
  references: { sections: Record<string, string[]>; files: string[] };
  members: CollabMember[];
};

export type JoinRoomResponse = CreateRoomResponse & {
  you: CollabMember;
};
```

### 10.2 舞台文档（`app/src/core/service/collaboration/stageMap.ts`）

```ts
/**
 * 协作协议层文档：uuid → 序列化对象。
 * 内部引用用 { $u: uuid }，避免数组路径 $ 引用在 map 中失效。
 */
export type StageMapDoc = {
  objects: Record<string, unknown>;
  order: string[];
};

// diff/patch 配置
const diffPatcher = createDiffPatcher({
  objectHash: (obj: unknown) => {
    if (obj && typeof obj === "object" && "uuid" in obj && typeof (obj as { uuid: unknown }).uuid === "string") {
      return (obj as { uuid: string }).uuid;
    }
    return undefined;
  },
  arrays: { detectMove: true, includeValueOnMove: false },
});
```

### 10.3 认证与云端类型

```ts
// app/src/state.tsx
export type AuthUser = {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  image?: string | null;
  createdAt: Date;
  updatedAt: Date;
};

// app/src/core/service/UserState.tsx
export interface StoredSession {
  user: AuthUser;
  token: string;
}

// app/src/sub/WelcomeWindow.tsx
interface Announcement {
  id: string;
  title: string;
  time: string;
  author: string;
  content: string;
}

// app/src/core/service/Donations.ts
export interface DonationData {
  user: string;
  note?: string;
  amount: number;
  currency?: string;
}
```
