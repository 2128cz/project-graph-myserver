export const LANDING_PAGE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Project Graph 协作服务器</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 860px; margin: 40px auto; padding: 0 16px; color: #111; line-height: 1.6; }
  h1 { font-size: 22px; margin-bottom: 4px; }
  h2 { font-size: 16px; margin-top: 28px; }
  .muted { color: #666; font-size: 14px; }
  nav a { margin-right: 14px; color: #2563eb; text-decoration: none; }
  ul { padding-left: 18px; }
  li { margin: 6px 0; }
  .meta { color: #666; font-size: 12px; margin-left: 8px; }
  .card { border: 1px solid #e5e7eb; border-radius: 8px; padding: 12px 16px; margin-top: 12px; }
</style>
</head>
<body>
  <h1 id="serverName">Project Graph 协作服务器</h1>
  <p class="muted" id="serverInfo">加载中...</p>
  <nav>
    <a href="/admin">管理后台</a>
    <a href="/register">注册账号</a>
    <a href="/api/public/rooms">公开画布（JSON）</a>
  </nav>

  <h2>下载客户端</h2>
  <div id="downloads" class="card">加载中...</div>

  <h2>公开画布</h2>
  <div id="rooms" class="card">加载中...</div>

  <p class="muted" style="margin-top:32px">在 Project Graph 桌面端「设置 → 账户」中将服务器地址配置为本服务即可注册/登录并协作。</p>

  <script>
    (function () {
      function esc(value) {
        return String(value == null ? "" : value)
          .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
      }
      function formatSize(bytes) {
        if (bytes < 1024) return bytes + " B";
        if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
        if (bytes < 1024 * 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + " MB";
        return (bytes / 1024 / 1024 / 1024).toFixed(2) + " GB";
      }
      fetch("/api/public/info").then(function (r) { return r.json(); }).then(function (info) {
        document.getElementById("serverName").textContent = info.name || "Project Graph 协作服务器";
        document.title = info.name || "Project Graph 协作服务器";
        document.getElementById("serverInfo").textContent =
          "认证模式：" + info.authMode + " · " + (info.registrationOpen ? "开放注册" : "仅验证官方账号");
        var box = document.getElementById("downloads");
        if (!info.downloads || info.downloads.length === 0) {
          box.textContent = "暂无可下载文件（管理员可在管理后台上传）。";
          return;
        }
        var html = "<ul>";
        info.downloads.forEach(function (file) {
          html += '<li><a href="/downloads/' + encodeURIComponent(file.name) + '">' + esc(file.name) + "</a>" +
            '<span class="meta">' + formatSize(file.size) + " · " + new Date(file.updatedAt).toLocaleString() + "</span></li>";
        });
        html += "</ul>";
        box.innerHTML = html;
      }).catch(function (error) {
        document.getElementById("downloads").textContent = "加载失败：" + String(error);
      });
      fetch("/api/public/rooms").then(function (r) { return r.json(); }).then(function (data) {
        var box = document.getElementById("rooms");
        var rooms = data.rooms || [];
        if (rooms.length === 0) { box.textContent = "暂无公开画布。"; return; }
        var html = "<ul>";
        rooms.forEach(function (room) {
          html += "<li><strong>" + esc(room.title) + "</strong>（房间号：" + esc(room.roomCode) + "）" +
            '<span class="meta">房主：' + esc(room.ownerName || "—") + " · 在线 " + room.onlineCount +
            " · " + (room.requiresPassword ? "需要密码" : "无需密码") + " · v" + room.version + "</span></li>";
        });
        html += "</ul>";
        box.innerHTML = html;
      }).catch(function (error) {
        document.getElementById("rooms").textContent = "加载失败：" + String(error);
      });
    })();
  </script>
</body>
</html>`;

export const ADMIN_PAGE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Project Graph 协作服务器管理后台</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: system-ui, sans-serif; margin: 0; color: #111; background: #f8fafc; }
  header { background: #fff; border-bottom: 1px solid #e2e8f0; padding: 12px 20px; display: flex; align-items: center; gap: 16px; }
  header h1 { font-size: 16px; margin: 0; flex: 1; }
  main { max-width: 1200px; margin: 20px auto; padding: 0 16px; }
  .tabs button { border: 1px solid #cbd5e1; background: #fff; padding: 6px 14px; cursor: pointer; margin-right: 6px; border-radius: 6px; }
  .tabs button.active { background: #2563eb; color: #fff; border-color: #2563eb; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 12px; margin: 16px 0; }
  .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 14px; }
  .card .label { color: #64748b; font-size: 12px; }
  .card .value { font-size: 20px; font-weight: 600; margin-top: 4px; }
  table { width: 100%; border-collapse: collapse; background: #fff; border: 1px solid #e2e8f0; font-size: 13px; }
  th, td { border-bottom: 1px solid #e2e8f0; padding: 8px; text-align: left; vertical-align: top; }
  th { background: #f1f5f9; font-weight: 600; }
  button { padding: 5px 10px; cursor: pointer; border: 1px solid #cbd5e1; background: #fff; border-radius: 5px; font-size: 12px; margin: 2px; }
  button.danger { border-color: #fca5a5; color: #b91c1c; }
  button.primary { background: #2563eb; border-color: #2563eb; color: #fff; }
  input, select { padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 13px; }
  .login { max-width: 360px; margin: 80px auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 24px; }
  .login input { width: 100%; margin-bottom: 10px; }
  .login button { width: 100%; padding: 8px; font-size: 14px; }
  .error { color: #b91c1c; font-size: 13px; margin-top: 8px; white-space: pre-wrap; }
  .muted { color: #64748b; font-size: 12px; }
  .pill { display: inline-block; padding: 1px 7px; border-radius: 999px; font-size: 11px; border: 1px solid #cbd5e1; margin-right: 4px; }
  .pill.admin { background: #fef3c7; border-color: #f59e0b; }
  .pill.disabled { background: #fee2e2; border-color: #ef4444; color: #b91c1c; }
  .hidden { display: none; }
</style>
</head>
<body>
  <section id="loginView" class="login">
    <h1 style="margin-top:0;font-size:18px">管理后台登录</h1>
    <p class="muted">首个在本服务器注册的账号自动成为管理员。</p>
    <input id="loginEmail" type="email" placeholder="邮箱" />
    <input id="loginPassword" type="password" placeholder="密码" />
    <button id="loginBtn" class="primary">登录</button>
    <div id="loginError" class="error"></div>
    <p class="muted" style="margin-top:12px"><a href="/register">没有账号？去注册</a> · <a href="/">返回首页</a></p>
  </section>

  <div id="appView" class="hidden">
    <header>
      <h1>Project Graph 协作服务器管理后台</h1>
      <span id="whoami" class="muted"></span>
      <button id="refreshBtn">刷新</button>
      <button id="logoutBtn" class="danger">退出</button>
    </header>
    <main>
      <div class="tabs">
        <button data-tab="overview" class="active">概览</button>
        <button data-tab="rooms">画布</button>
        <button data-tab="users">用户</button>
        <button data-tab="releases">客户端下载</button>
      </div>
      <div id="errorBox" class="error"></div>
      <div id="tab-overview"></div>
      <div id="tab-rooms" class="hidden"></div>
      <div id="tab-users" class="hidden"></div>
      <div id="tab-releases" class="hidden"></div>
    </main>
  </div>

  <script>
    (function () {
      var TOKEN_KEY = "pg_admin_token";
      var state = { stats: null, rooms: [], users: [], releases: [], tab: "overview" };

      function esc(value) {
        return String(value == null ? "" : value)
          .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
      }
      function formatSize(bytes) {
        bytes = Number(bytes || 0);
        if (bytes < 1024) return bytes + " B";
        if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
        if (bytes < 1024 * 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + " MB";
        return (bytes / 1024 / 1024 / 1024).toFixed(2) + " GB";
      }
      function formatTime(ms) {
        if (!ms) return "—";
        try { return new Date(ms).toLocaleString(); } catch (e) { return String(ms); }
      }
      function token() { return localStorage.getItem(TOKEN_KEY) || ""; }

      async function api(path, options) {
        options = options || {};
        var headers = Object.assign({ Authorization: "Bearer " + token() }, options.headers || {});
        if (options.body && !(options.body instanceof Blob) && typeof options.body !== "string") {
          headers["Content-Type"] = "application/json";
          options.body = JSON.stringify(options.body);
        }
        var response = await fetch(path, Object.assign({}, options, { headers: headers }));
        var text = await response.text();
        var body = null;
        try { body = text ? JSON.parse(text) : null; } catch (e) { body = text; }
        if (!response.ok) {
          throw new Error(typeof body === "object" && body && body.error ? body.error : text || ("HTTP " + response.status));
        }
        return body;
      }

      function showError(message) {
        document.getElementById("errorBox").textContent = message ? "操作失败：" + message : "";
      }
      function showLogin(message) {
        document.getElementById("loginView").classList.remove("hidden");
        document.getElementById("appView").classList.add("hidden");
        document.getElementById("loginError").textContent = message || "";
      }
      function showApp(me) {
        document.getElementById("loginView").classList.add("hidden");
        document.getElementById("appView").classList.remove("hidden");
        document.getElementById("whoami").textContent = (me.meta && me.meta.name ? me.meta.name : me.user.name) + " <" + me.user.email + "> · " + me.meta.role;
      }

      async function loadAll() {
        showError("");
        try {
          var results = await Promise.all([
            api("/api/admin/stats"),
            api("/api/admin/rooms"),
            api("/api/admin/users"),
            api("/api/admin/releases")
          ]);
          state.stats = results[0];
          state.rooms = results[1].rooms || [];
          state.users = results[2].users || [];
          state.releases = results[3].releases || [];
          render();
        } catch (error) {
          showError(error.message || String(error));
        }
      }

      async function refresh() {
        try {
          var me = await api("/api/admin/me");
          showApp(me);
          await loadAll();
        } catch (error) {
          localStorage.removeItem(TOKEN_KEY);
          showLogin("无法访问管理后台：" + (error.message || String(error)));
        }
      }

      function renderOverview() {
        var s = state.stats && state.stats.server ? state.stats.server : {};
        function card(label, value) {
          return '<div class="card"><div class="label">' + esc(label) + '</div><div class="value">' + esc(value) + "</div></div>";
        }
        var html = '<div class="grid">' +
          card("在线连接", s.connections != null ? s.connections : 0) +
          card("协作操作 / 秒", s.opsPerSec != null ? s.opsPerSec : 0) +
          card("上行流量 / 秒", formatSize(s.bytesInPerSec || 0)) +
          card("下行流量 / 秒", formatSize(s.bytesOutPerSec || 0)) +
          card("累计上行", formatSize(s.bytesInTotal || 0)) +
          card("累计下行", formatSize(s.bytesOutTotal || 0)) +
          card("累计操作数", s.opsTotal != null ? s.opsTotal : 0) +
          card("运行时长", Math.floor((s.uptimeSec || 0) / 60) + " 分钟") +
          card("画布总数", s.roomCount != null ? s.roomCount : 0) +
          card("正在同步画布", s.onlineRooms != null ? s.onlineRooms : 0) +
          card("注册用户", s.userCount != null ? s.userCount : 0) +
          card("托管总占用", formatSize(s.totalRoomBytes || 0)) +
          card("安装包占用", formatSize(s.totalReleaseBytes || 0)) +
          card("总存储", formatSize(s.totalStorageBytes || 0)) +
          "</div>";
        var activeRooms = (state.stats && state.stats.rooms ? state.stats.rooms : []).filter(function (room) { return room.onlineCount > 0; });
        html += "<h3>正在同步的画布</h3>";
        if (activeRooms.length === 0) {
          html += '<p class="muted">当前没有在线协作的画布。</p>';
        } else {
          html += '<table><thead><tr><th>画布</th><th>房间号</th><th>房主</th><th>在线成员</th><th>版本</th><th>体积</th><th>更新时间</th></tr></thead><tbody>';
          activeRooms.forEach(function (room) {
            html += "<tr><td>" + esc(room.title) + '</td><td>' + esc(room.roomCode) + "</td><td>" + esc(room.ownerName || "—") +
              "</td><td>" + room.onlineCount + "</td><td>v" + room.version + "</td><td>" + formatSize(room.totalBytes) +
              "</td><td>" + formatTime(room.updatedAt) + "</td></tr>";
          });
          html += "</tbody></table>";
        }
        html += "<h3>流量说明</h3><p class=\\"muted\\">上行/下行统计包含 WebSocket 同步消息与 HTTP API 传输字节（含附件上传/下载），按最近 10 秒滑动平均计算每秒速率。</p>";
        document.getElementById("tab-overview").innerHTML = html;
      }

      function renderRooms() {
        var rooms = state.stats && state.stats.rooms ? state.stats.rooms : state.rooms;
        var html = '<table><thead><tr><th>画布</th><th>房间号 / 邀请码</th><th>房主</th><th>状态</th><th>成员 / 在线</th><th>体积</th><th>编辑申请</th><th>操作</th></tr></thead><tbody>';
        if (rooms.length === 0) html += '<tr><td colspan="8" class="muted">暂无画布</td></tr>';
        rooms.forEach(function (room) {
          var membersHtml = (room.members || []).map(function (member) {
            return '<span class="pill">' + esc(member.name || member.email) + " · " + esc(member.role) + "</span>";
          }).join("");
          var presencesHtml = (room.presences || []).map(function (presence) {
            return '<span class="pill">' + esc(presence.name || presence.email) + " · " + esc(presence.role) + "</span>";
          }).join("");
          var requests = (room.editRequests || []).filter(function (request) { return request.status === "pending"; });
          html += "<tr><td><strong>" + esc(room.title) + '</strong><br /><span class="muted">' + esc(room.description || "") + "</span><br />" +
            '<span class="pill">' + (room.listed ? "公开" : "不公开") + "</span>" +
            '<span class="pill">' + (room.inviteRequired ? "需邀请码" : "免邀请码") + "</span>" +
            (room.requiresPassword ? '<span class="pill">有密码</span>' : "") +
            '<span class="pill">' + esc(room.editPolicy) + "</span></td>" +
            "<td>" + esc(room.roomCode) + '<br /><span class="muted">邀请码：' + esc(room.inviteCode || "—") + "</span></td>" +
            "<td>" + esc(room.ownerName || "—") + '<br /><span class="muted">' + esc(room.ownerId || "") + "</span></td>" +
            '<td>v' + room.version + '<br /><span class="muted">更新：' + formatTime(room.updatedAt) + "</span></td>" +
            "<td>成员 " + (room.members || []).length + "：<br />" + membersHtml + "<br />在线 " + room.onlineCount + "：<br />" + presencesHtml + "</td>" +
            "<td>总计 " + formatSize(room.totalBytes) + '<br /><span class="muted">画布 ' + formatSize(room.stageBytes) + " / 附件 " + formatSize(room.attachmentBytes) + "</span></td>" +
            "<td>" + (requests.length === 0 ? '<span class="muted">无</span>' : requests.map(function (request) {
              return "<div>" + esc(request.name || request.email) + (request.message ? "：" + esc(request.message) : "") + "</div>";
            }).join("")) + "</td>" +
            '<td><button class="danger" data-action="delete-room" data-room-id="' + esc(room.roomId) + '" data-title="' + esc(room.title) + '">删除画布</button></td></tr>';
        });
        html += "</tbody></table>";
        document.getElementById("tab-rooms").innerHTML = html;
      }

      function renderUsers() {
        var html = '<table><thead><tr><th>用户</th><th>角色 / 类型</th><th>状态</th><th>名下画布</th><th>操作</th></tr></thead><tbody>';
        if (state.users.length === 0) html += '<tr><td colspan="5" class="muted">暂无用户</td></tr>';
        state.users.forEach(function (user) {
          var roomsHtml = (user.rooms || []).length === 0 ? '<span class="muted">无</span>' : (user.rooms || []).map(function (room) {
            return "<div>" + esc(room.title) + "（" + esc(room.roomCode) + "）· " + formatSize(room.totalBytes) + (room.listed ? " · 公开" : "") + "</div>";
          }).join("");
          html += "<tr><td><strong>" + esc(user.name || "—") + "</strong><br />" + esc(user.email) +
            '<br /><span class="muted">' + esc(user.userId) + "</span></td>" +
            "<td>" + (user.role === "admin" ? '<span class="pill admin">管理员</span>' : '<span class="pill">普通用户</span>') +
            '<span class="pill">' + (user.provider === "local" ? "本地账号" : "官方账号") + "</span></td>" +
            "<td>" + (user.disabled ? '<span class="pill disabled">已禁用</span>' : '<span class="pill">正常</span>') +
            '<br /><span class="muted">注册：' + formatTime(user.createdAt) + "</span></td>" +
            "<td>" + user.roomCount + " 个 · " + formatSize(user.totalBytes) + "<br />" + roomsHtml + "</td>" +
            "<td>" +
            (user.localAccount ? '<button data-action="reset-password" data-user-id="' + esc(user.userId) + '">重置密码</button>' : '<span class="muted">官方账号请在官方平台重置</span><br />') +
            '<button data-action="toggle-disabled" data-user-id="' + esc(user.userId) + '" data-disabled="' + (user.disabled ? "1" : "0") + '">' + (user.disabled ? "启用" : "禁用") + "</button>" +
            '<button data-action="toggle-role" data-user-id="' + esc(user.userId) + '" data-role="' + esc(user.role) + '">' + (user.role === "admin" ? "降为普通用户" : "设为管理员") + "</button>" +
            '<button data-action="rename-user" data-user-id="' + esc(user.userId) + '" data-name="' + esc(user.name || "") + '">改名</button>' +
            "</td></tr>";
        });
        html += "</tbody></table>";
        document.getElementById("tab-users").innerHTML = html;
      }

      function renderReleases() {
        var html = '<div class="card" style="margin-bottom:12px"><strong>上传安装包</strong><br /><br />' +
          '<input id="releaseFile" type="file" /> <button id="uploadReleaseBtn" class="primary">上传</button>' +
          '<div class="muted" style="margin-top:6px">上传后首页与 /api/public/info 会展示下载链接；建议文件名包含版本号，如 ProjectGraph_1.2.3_x64-setup.exe</div></div>';
        html += '<table><thead><tr><th>文件名</th><th>大小</th><th>更新时间</th><th>操作</th></tr></thead><tbody>';
        if (state.releases.length === 0) html += '<tr><td colspan="4" class="muted">暂无安装包</td></tr>';
        state.releases.forEach(function (release) {
          html += "<tr><td>" + esc(release.name) + "</td><td>" + formatSize(release.size) + "</td><td>" + formatTime(release.updatedAt) + '</td><td><a href="/downloads/' +
            encodeURIComponent(release.name) + '" target="_blank"><button>下载</button></a>' +
            '<button data-action="copy-link" data-name="' + esc(release.name) + '">复制链接</button>' +
            '<button class="danger" data-action="delete-release" data-name="' + esc(release.name) + '">删除</button></td></tr>';
        });
        html += "</tbody></table>";
        document.getElementById("tab-releases").innerHTML = html;
        var uploadBtn = document.getElementById("uploadReleaseBtn");
        if (uploadBtn) {
          uploadBtn.addEventListener("click", async function () {
            var input = document.getElementById("releaseFile");
            if (!input.files || input.files.length === 0) { alert("请选择文件"); return; }
            var file = input.files[0];
            uploadBtn.disabled = true;
            uploadBtn.textContent = "上传中...";
            showError("");
            try {
              await api("/api/admin/releases/" + encodeURIComponent(file.name), {
                method: "PUT",
                headers: { "Content-Type": "application/octet-stream" },
                body: file
              });
              await loadAll();
              alert("上传成功");
            } catch (error) {
              showError(error.message || String(error));
            } finally {
              uploadBtn.disabled = false;
              uploadBtn.textContent = "上传";
            }
          });
        }
      }

      function render() {
        renderOverview();
        renderRooms();
        renderUsers();
        renderReleases();
        ["overview", "rooms", "users", "releases"].forEach(function (name) {
          document.getElementById("tab-" + name).classList.toggle("hidden", name !== state.tab);
        });
        document.querySelectorAll(".tabs button").forEach(function (button) {
          button.classList.toggle("active", button.getAttribute("data-tab") === state.tab);
        });
      }

      document.getElementById("loginBtn").addEventListener("click", async function () {
        var email = document.getElementById("loginEmail").value.trim();
        var password = document.getElementById("loginPassword").value;
        document.getElementById("loginError").textContent = "";
        if (!email || !password) { document.getElementById("loginError").textContent = "请输入邮箱和密码"; return; }
        try {
          var response = await fetch("/api/auth/sign-in/email", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: email, password: password })
          });
          var text = await response.text();
          var body = null;
          try { body = JSON.parse(text); } catch (e) { body = null; }
          if (!response.ok || !body || !body.token) {
            throw new Error(body && body.message ? body.message : (text || ("HTTP " + response.status)));
          }
          localStorage.setItem(TOKEN_KEY, body.token);
          await refresh();
        } catch (error) {
          document.getElementById("loginError").textContent = "登录失败：" + (error.message || String(error));
        }
      });
      document.getElementById("loginPassword").addEventListener("keydown", function (event) {
        if (event.key === "Enter") document.getElementById("loginBtn").click();
      });
      document.getElementById("logoutBtn").addEventListener("click", function () {
        localStorage.removeItem(TOKEN_KEY);
        showLogin("");
      });
      document.getElementById("refreshBtn").addEventListener("click", function () { void refresh(); });
      document.querySelectorAll(".tabs button").forEach(function (button) {
        button.addEventListener("click", function () {
          state.tab = button.getAttribute("data-tab");
          render();
        });
      });

      document.getElementById("appView").addEventListener("click", async function (event) {
        var target = event.target;
        if (!target || !target.getAttribute) return;
        var action = target.getAttribute("data-action");
        if (!action) return;
        showError("");
        try {
          if (action === "delete-room") {
            var roomId = target.getAttribute("data-room-id");
            var title = target.getAttribute("data-title");
            if (!confirm("确定删除画布「" + title + "」吗？该操作不可恢复，将清理房间数据、聊天与附件。")) return;
            await api("/api/admin/rooms/" + encodeURIComponent(roomId), { method: "DELETE" });
            await loadAll();
          } else if (action === "reset-password") {
            var userId = target.getAttribute("data-user-id");
            var newPassword = prompt("输入新密码（至少 8 位），留空则自动生成临时密码：");
            if (newPassword === null) return;
            var result = await api("/api/admin/users/" + encodeURIComponent(userId) + "/reset-password", {
              method: "POST",
              body: newPassword ? { newPassword: newPassword } : {}
            });
            if (result.generated) {
              alert("密码已重置，请把临时密码告知该用户（只显示这一次）：\\n" + result.temporaryPassword);
            } else {
              alert("密码已重置，该用户需要重新登录。");
            }
            await loadAll();
          } else if (action === "toggle-disabled") {
            var uid = target.getAttribute("data-user-id");
            var isDisabled = target.getAttribute("data-disabled") === "1";
            if (!confirm(isDisabled ? "确定启用该账号吗？" : "确定禁用该账号吗？禁用后其会话会立即失效。")) return;
            await api("/api/admin/users/" + encodeURIComponent(uid), { method: "PATCH", body: { disabled: !isDisabled } });
            await loadAll();
          } else if (action === "toggle-role") {
            var uid2 = target.getAttribute("data-user-id");
            var role = target.getAttribute("data-role");
            var nextRole = role === "admin" ? "user" : "admin";
            if (!confirm("确定将角色修改为 " + nextRole + " 吗？")) return;
            await api("/api/admin/users/" + encodeURIComponent(uid2), { method: "PATCH", body: { role: nextRole } });
            await loadAll();
          } else if (action === "rename-user") {
            var uid3 = target.getAttribute("data-user-id");
            var currentName = target.getAttribute("data-name") || "";
            var newName = prompt("输入新的昵称：", currentName);
            if (newName === null) return;
            await api("/api/admin/users/" + encodeURIComponent(uid3), { method: "PATCH", body: { name: newName } });
            await loadAll();
          } else if (action === "copy-link") {
            var name = target.getAttribute("data-name");
            var link = location.origin + "/downloads/" + encodeURIComponent(name);
            if (navigator.clipboard) await navigator.clipboard.writeText(link);
            alert("已复制下载链接：\\n" + link);
          } else if (action === "delete-release") {
            var releaseName = target.getAttribute("data-name");
            if (!confirm("确定删除安装包「" + releaseName + "」吗？")) return;
            await api("/api/admin/releases/" + encodeURIComponent(releaseName), { method: "DELETE" });
            await loadAll();
          }
        } catch (error) {
          showError(error.message || String(error));
        }
      });

      if (token()) {
        void refresh();
      } else {
        showLogin("");
      }
    })();
  </script>
</body>
</html>`;
