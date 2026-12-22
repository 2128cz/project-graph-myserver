# 协作服务器二期接口与安全说明

本文件补充 `docs/api-contract.md` 未覆盖的托管画布、管理后台、下载与协议扩展。

## 1. 认证模式

- `AUTH_MODE=local`：仅自建账号（better-auth，`/api/auth/*`、`/register`）。
- `AUTH_MODE=remote`：仅验证官方 token（`AUTH_VERIFY_URL`）。
- `AUTH_MODE=hybrid`：先校验本地账号，失败后回退官方验证。

所有协作 HTTP 与 WS 均只接受 `Authorization: Bearer <token>`，服务端从 token 推导用户，不信任客户端传入的用户身份字段。首次通过本地注册且成功创建的用户自动成为管理员（`user_meta.role = 'admin'`）。所有成功登录/验证的用户都会写入 `data/server.sqlite` 的 `user_meta`，供管理后台展示。被禁用账号的验证直接失败；重置密码/禁用会撤销会话并清空验证缓存。

## 2. 房间模型扩展

`RoomData` 新增字段（旧房间文件读取时自动补默认值）：

| 字段 | 说明 |
| --- | --- |
| `title` / `description` | 画布标题与描述 |
| `roomCode` | 房间号，唯一，3-32 位字母/数字/`-`/`_`，不区分大小写，可自选或自动生成 `r-xxxxxx` |
| `listed` | 是否公开列出（出现在公开列表） |
| `inviteRequired` | 是否需要邀请码。`listed=true` 的房间允许凭房间号直接加入；非公开房间凭房间号加入仍需邀请码 |
| `passwordHash` | 房间密码的 scrypt 哈希（`scrypt$salt$hex`），不保存明文 |
| `defaultRole` | 新成员默认角色：`editor` 或 `viewer` |
| `editPolicy` | `open` 所有人可编辑 / `request` 加入后只读并可申请编辑 / `invite` 仅邀请编辑 |
| `editRequests` | 编辑权限申请列表 |

角色：`owner`（建房者）、`editor`、`viewer`。`viewer` 的 `op` 会被拒绝（`reject`，reason 含“只读”），也不能上传附件。房主断开连接仅移除自己的在线状态，不影响其他成员继续协作与编辑。

## 3. 协作 HTTP 接口（协作端口）

| 方法与路径 | 权限 | 说明 |
| --- | --- | --- |
| `GET /api/collab/rooms?scope=public\|joined\|mine` | 登录 | 公开房间 / 我加入的房间 / 我拥有的房间 |
| `GET /api/collab/rooms/:roomId` | 成员 | 房间完整快照 + `you` |
| `POST /api/collab/rooms` | 登录 | 建房。请求体除 `stage/tags/references` 外可带 `title/description/roomCode/listed/inviteRequired/password/defaultRole/editPolicy`，响应含 `you` |
| `PATCH /api/collab/rooms/:roomId` | owner | 修改房间设置，并向房间广播 `room_update` |
| `POST /api/collab/rooms/join` | 登录 | `{ roomId?, roomCode?, inviteCode?, password? }`，按优先级 roomId > inviteCode > roomCode；新成员广播 `member_update`、`room_update` |
| `POST /api/collab/rooms/:roomId/edit-requests` | 房间成员（viewer） | 申请编辑权限 `{ message? }`，广播 `edit_request` |
| `POST /api/collab/rooms/:roomId/edit-requests/:requestId/resolve` | owner | `{ approve: boolean }`，批准后成员变为 editor 并广播 `member_update` |
| `PATCH /api/collab/rooms/:roomId/members/:userId` | owner | `{ role: "editor" \| "viewer" }`，不能修改 owner |
| `GET /api/collab/rooms/:roomId/chat` | 成员 | 最近聊天记录（每房间最多保留 200 条，持久化于 `data/chats/<roomId>.json`） |

附件接口保持不变，viewer 禁止上传。

## 4. WebSocket 协议扩展

客户端 → 服务端新增：

- `viewport { x, y, scale }`：当前视图中心世界坐标与缩放（客户端节流发送）
- `chat { text }`：房间聊天（截断 2000 字符，持久化并广播）
- `view_invite { targetSessionId?: string | null }`：邀请房间内其他人查看自己的当前视图（可指定目标连接）

服务端 → 客户端新增：

- `joined` 额外包含 `room`（房间摘要）、`editRequests`、`chatHistory`
- `viewport { sessionId, x, y, scale }`、`chat { message }`、`view_invite { sessionId, targetSessionId }`：均只广播给房间内其他连接
- `member_update { member }`、`edit_request { request }`、`room_update { room }`

## 5. 公开与管理接口（API 端口）

公开：

- `GET /` 首页（服务器信息、公开画布、下载列表）
- `GET /register` 注册页
- `GET /api/public/info` → `{ name, authMode, localAuthEnabled, registrationOpen, downloads: [{ name, size, updatedAt, notes, available, removedAt? }] }`
- `GET /api/public/rooms` → `{ rooms: RoomSummary[] + ownerName + onlineCount }`（仅 `listed=true`）
- `GET /downloads/:filename` 下载 `data/releases/` 中仍保留的安装包文件

管理（需管理员 Bearer token）：

- `GET /admin` 管理后台单页
- `GET /api/admin/me`
- `GET /api/admin/stats`：`server` 含在线连接、`opsPerSec`、`bytesInPerSec`/`bytesOutPerSec`（最近 10 秒滑动平均）、`opsTotal`/`bytesInTotal`/`bytesOutTotal`、`uptimeSec`、`roomCount`/`userCount`/`onlineRooms`/`totalRoomBytes`/`totalReleaseBytes`/`totalStorageBytes`；`rooms` 含每个画布的 `onlineCount`、`stageBytes`、`attachmentBytes`、`totalBytes`、`members`、`presences`、`editRequests`
- `GET /api/admin/rooms`、`DELETE /api/admin/rooms/:roomId`（删除画布数据、聊天、附件并断开该房间 WS 连接）
- `GET /api/admin/users`：用户列表 + 名下画布与体积
- `PATCH /api/admin/users/:userId`：`{ name?, role?, disabled? }`；禁止停用/降级唯一管理员
- `POST /api/admin/users/:userId/reset-password`：`{ newPassword? }`，留空自动生成并仅在响应中返回一次 `temporaryPassword`；仅本地账号可用
- `GET /api/admin/releases`、`PUT /api/admin/releases/:filename?notes=...`（`Content-Type: application/octet-stream`，上限 `MAX_RELEASE_BYTES`）、`PATCH /api/admin/releases/:filename`（`{ notes }` 更新说明）、`DELETE /api/admin/releases/:filename`（删除安装包但保留版本记录）、`DELETE /api/admin/releases/:filename/record`（彻底删除版本记录）

流量统计包含 WebSocket 消息字节与协作 HTTP 请求/响应字节（附件上传/下载）。

## 6. 安全方案说明

- 账号密码：better-auth 以 scrypt 哈希存储，数据库无明文密码；登录成功后签发随机 Bearer 会话 token（30 秒验证缓存，可主动清空）。
- 房间密码：每房间随机盐 scrypt 哈希（`crypto.scryptSync`），仅比较哈希。
- 管理员重置密码：服务端调用 `hashPassword(newPassword)` 生成新哈希写入 `account` 表（credential provider），同时删除该用户所有会话；管理员界面仅显示自动生成的临时密码一次。
- 禁用账号：写入 `user_meta.disabled = 1`、撤销会话并清空验证缓存，后续 HTTP/WS 认证立即失败。
- 客户端正确账号密码以明文经 HTTPS/内网传输给 `/api/auth/sign-in/email`，服务端再哈希校验；公网部署必须使用 HTTPS 反向代理，局域网部署应仅在可信内网使用。
- 管理后台 token 保存在浏览器 localStorage，退出时清除。
