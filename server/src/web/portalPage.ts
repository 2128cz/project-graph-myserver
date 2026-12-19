export const PORTAL_PAGE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Project Graph 协作服务器</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: system-ui, sans-serif; margin: 0; color: #0f172a; background: #f8fafc; line-height: 1.5; }
  header { background: #fff; border-bottom: 1px solid #e2e8f0; padding: 14px 20px; display: flex; align-items: center; gap: 16px; flex-wrap: wrap; }
  header h1 { font-size: 18px; margin: 0; }
  .muted { color: #64748b; font-size: 13px; }
  .grow { flex: 1; }
  main { max-width: 1080px; margin: 20px auto; padding: 0 16px 48px; }
  .tabs { display: flex; gap: 8px; flex-wrap: wrap; border-bottom: 1px solid #e2e8f0; margin-bottom: 18px; }
  .tabs button, .tabs a { border: 1px solid #cbd5e1; border-bottom: none; background: #fff; padding: 8px 16px; cursor: pointer; border-radius: 8px 8px 0 0; font-size: 14px; color: #334155; text-decoration: none; }
  .tabs button.active { background: #2563eb; color: #fff; border-color: #2563eb; }
  .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 16px; margin-bottom: 14px; }
  .login { max-width: 420px; margin: 24px auto; }
  .login input { width: 100%; padding: 9px 10px; margin-bottom: 10px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 14px; }
  .login button { width: 100%; padding: 9px; font-size: 14px; }
  button { padding: 5px 10px; cursor: pointer; border: 1px solid #cbd5e1; background: #fff; border-radius: 6px; font-size: 12px; margin: 2px; color: #0f172a; }
  button:hover { background: #f1f5f9; }
  button.primary { background: #2563eb; border-color: #2563eb; color: #fff; }
  button.primary:hover { background: #1d4ed8; }
  button.danger { border-color: #fca5a5; color: #b91c1c; }
  button.danger:hover { background: #fef2f2; }
  .error { color: #b91c1c; font-size: 13px; margin-bottom: 10px; white-space: pre-wrap; }
  .pill { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 11px; border: 1px solid #cbd5e1; background: #f8fafc; margin-right: 4px; color: #334155; }
  .pill.admin { background: #fef3c7; border-color: #f59e0b; color: #92400e; }
  .hidden { display: none !important; }
  .room-head { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; align-items: flex-start; margin-bottom: 10px; }
  .room-title { font-size: 16px; font-weight: 600; }
  .room-meta { color: #64748b; font-size: 12px; margin-top: 4px; }
  .people-row { display: flex; align-items: flex-start; gap: 10px; padding: 7px 0; border-top: 1px dashed #e2e8f0; }
  .people-label { width: 96px; flex: none; color: #475569; font-size: 13px; padding-top: 4px; }
  .avatars { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; flex: 1; }
  .avatar { width: 30px; height: 30px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; color: #fff; font-size: 12px; font-weight: 600; position: relative; border: 2px solid #fff; box-shadow: 0 0 0 1px #cbd5e1; }
  .avatar.online::after { content: ""; position: absolute; right: -1px; bottom: -1px; width: 9px; height: 9px; border-radius: 50%; background: #22c55e; border: 2px solid #fff; }
  .avatar.more { background: #e2e8f0; color: #334155; box-shadow: none; }
  .person-name { font-size: 13px; color: #334155; margin-left: 4px; }
  .backup-box { margin-top: 8px; padding-top: 8px; border-top: 1px solid #e2e8f0; font-size: 13px; }
  .backup-list { margin-top: 6px; }
  .backup-list ul { margin: 6px 0 0; padding-left: 18px; font-size: 12px; }
  .backup-list li { margin: 4px 0; }
  .actions { margin-top: 10px; display: flex; flex-wrap: wrap; gap: 4px; }
  .list-item { padding: 8px 0; border-bottom: 1px solid #e2e8f0; }
  .list-item:last-child { border-bottom: none; }
  .dl-link { color: #2563eb; font-weight: 600; text-decoration: none; }
  .login-links { margin-top: 12px; font-size: 13px; }
  a { color: #2563eb; }
</style>
</head>
<body>
<header>
  <div>
    <h1 id="serverName">Project Graph 协作服务器</h1>
    <div id="serverInfo" class="muted">加载中...</div>
  </div>
  <div class="grow"></div>
  <div id="authBox" class="muted">未登录</div>
</header>
<main>
  <nav class="tabs">
    <button data-tab="mine" class="active">我的画布</button>
    <button data-tab="downloads">客户端下载</button>
    <button data-tab="public">公开画布</button>
    <a href="/admin" id="adminLink" class="hidden">管理后台</a>
    <a href="/register" id="registerLink">注册账号</a>
  </nav>
  <div id="errorBox" class="error"></div>

  <section id="tab-mine">
    <div id="loginView" class="card login">
      <h2 style="margin-top:0;font-size:18px">登录协作服务器</h2>
      <p class="muted">登录后可管理自己上传的画布、查看成员与在线情况，并进行服务器备份。</p>
      <input id="loginEmail" type="email" placeholder="邮箱" autocomplete="username" />
      <input id="loginPassword" type="password" placeholder="密码" autocomplete="current-password" />
      <button id="loginBtn" class="primary">登录</button>
      <div id="loginError" class="error" style="margin-top:10px"></div>
      <div class="login-links"><a href="/register">没有账号？去注册</a> · <span class="muted">管理员可在登录后进入管理后台</span></div>
    </div>
    <div id="mineView" class="hidden">
      <div class="card" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <strong>我上传的画布</strong>
        <span id="mineSummary" class="muted"></span>
        <div class="grow"></div>
        <button id="refreshBtn">刷新</button>
      </div>
      <div id="roomList"></div>
    </div>
  </section>

  <section id="tab-downloads" class="hidden">
    <div class="card">
      <h2 style="margin-top:0;font-size:16px">客户端下载</h2>
      <div id="downloads" class="muted">加载中...</div>
    </div>
  </section>

  <section id="tab-public" class="hidden">
    <div class="card">
      <h2 style="margin-top:0;font-size:16px">公开画布</h2>
      <div id="rooms" class="muted">加载中...</div>
    </div>
  </section>
</main>
<script>
(function () {
  var TOKEN_KEY = "pg_user_token";
  var state = { me: null, meta: null, isAdmin: false, rooms: [], tab: "mine" };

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
  function showError(message) {
    document.getElementById("errorBox").textContent = message ? "操作失败：" + message : "";
  }
  function setText(id, text) {
    document.getElementById(id).textContent = text;
  }

  async function api(path, options) {
    options = options || {};
    var headers = Object.assign({ Authorization: "Bearer " + token() }, options.headers || {});
    if (options.body && typeof options.body !== "string" && !(options.body instanceof Blob)) {
      headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(options.body);
    }
    var response = await fetch(path, Object.assign({}, options, { headers: headers }));
    var text = await response.text();
    var body = null;
    try { body = text ? JSON.parse(text) : null; } catch (e) { body = text; }
    if (!response.ok) {
      var error = new Error(typeof body === "object" && body && body.error ? body.error : (text || ("HTTP " + response.status)));
      error.status = response.status;
      throw error;
    }
    return body;
  }

  function avatarColor(value) {
    var hash = 0;
    var text = String(value || "?");
    for (var i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
    return "hsl(" + (hash % 360) + ", 62%, 44%)";
  }
  function initial(name, email) {
    var label = String(name || email || "?").trim();
    return label ? label.charAt(0).toUpperCase() : "?";
  }
  function avatarHtml(person, online) {
    var label = person.name || person.email || "未知成员";
    var role = person.role ? " · " + roleLabel(person.role) : "";
    var color = online && person.color ? person.color : avatarColor(label);
    return '<span class="avatar' + (online ? " online" : "") + '" style="background:' + esc(color) + '" title="' +
      esc(label + role + (online ? " · 在线" : "")) + '">' + esc(initial(person.name, person.email)) + "</span>";
  }
  function avatarsHtml(people, online, max) {
    if (!people || people.length === 0) return '<span class="muted">无</span>';
    var html = "";
    var shown = people.slice(0, max);
    shown.forEach(function (person) { html += avatarHtml(person, online); });
    if (people.length > max) {
      var rest = people.slice(max).map(function (person) { return person.name || person.email || "未知成员"; }).join("、");
      html += '<span class="avatar more" title="' + esc(rest) + '">+' + (people.length - max) + "</span>";
    }
    return html;
  }
  function roleLabel(role) {
    if (role === "owner") return "房主";
    if (role === "editor") return "可编辑";
    if (role === "viewer") return "只读";
    return String(role || "");
  }
  function policyLabel(policy) {
    if (policy === "open") return "所有人可编辑";
    if (policy === "request") return "需申请编辑";
    return "仅邀请编辑";
  }
  function dedupeByUser(list) {
    var seen = {};
    var result = [];
    (list || []).forEach(function (item) {
      if (!item || !item.userId || seen[item.userId]) return;
      seen[item.userId] = true;
      result.push(item);
    });
    return result;
  }

  function showLoginView(message) {
    document.getElementById("loginView").classList.remove("hidden");
    document.getElementById("mineView").classList.add("hidden");
    document.getElementById("loginError").textContent = message || "";
    setText("authBox", "未登录");
    document.getElementById("adminLink").classList.add("hidden");
  }
  function showMineView() {
    document.getElementById("loginView").classList.add("hidden");
    document.getElementById("mineView").classList.remove("hidden");
    var meta = state.meta || {};
    var user = state.me || {};
    var label = (meta.name || user.name || user.email || "") + (state.isAdmin ? " · 管理员" : " · 普通用户");
    var authBox = document.getElementById("authBox");
    authBox.innerHTML = esc(label) + ' <button id="logoutBtn">退出</button>';
    document.getElementById("adminLink").classList.toggle("hidden", !state.isAdmin);
  }

  function renderPublicInfo(info) {
    setText("serverName", info.name || "Project Graph 协作服务器");
    document.title = info.name || "Project Graph 协作服务器";
    setText("serverInfo", "认证模式：" + info.authMode + " · " + (info.registrationOpen ? "开放注册" : "仅官方账号登录"));
    var box = document.getElementById("downloads");
    if (!info.downloads || info.downloads.length === 0) {
      box.textContent = "暂无可下载文件（管理员可在管理后台上传）。";
      return;
    }
    var html = "";
    info.downloads.forEach(function (file) {
      html += '<div class="list-item"><a class="dl-link" href="/downloads/' + encodeURIComponent(file.name) + '">' +
        esc(file.name) + '</a><span class="muted" style="margin-left:8px">' + formatSize(file.size) + " · " +
        formatTime(file.updatedAt) + "</span></div>";
    });
    box.innerHTML = html;
  }
  function renderPublicRooms(list) {
    var box = document.getElementById("rooms");
    if (!list || list.length === 0) { box.textContent = "暂无公开画布。"; return; }
    var html = "";
    list.forEach(function (room) {
      html += '<div class="list-item"><strong>' + esc(room.title) + '</strong> ' +
        '<span class="pill">房间号：' + esc(room.roomCode) + "</span>" +
        '<div class="muted">房主：' + esc(room.ownerName || "—") + " · 在线 " + (room.onlineCount || 0) +
        " · 成员 " + (room.memberCount || 0) + " · " + (room.requiresPassword ? "需要密码" : "无需密码") +
        " · 更新于 " + formatTime(room.updatedAt) + "</div></div>";
    });
    box.innerHTML = html;
  }

  async function loadPublic() {
    try {
      var info = await fetch("/api/public/info").then(function (r) { return r.json(); });
      renderPublicInfo(info);
    } catch (error) {
      document.getElementById("downloads").textContent = "加载失败：" + String(error);
    }
    try {
      var data = await fetch("/api/public/rooms").then(function (r) { return r.json(); });
      renderPublicRooms(data.rooms || []);
    } catch (error) {
      document.getElementById("rooms").textContent = "加载失败：" + String(error);
    }
  }

  function renderRooms() {
    var box = document.getElementById("roomList");
    var rooms = state.rooms || [];
    var totalBytes = rooms.reduce(function (sum, room) { return sum + Number(room.totalBytes || 0); }, 0);
    setText("mineSummary", "共 " + rooms.length + " 个 · 总占用 " + formatSize(totalBytes));
    if (rooms.length === 0) {
      box.innerHTML = '<div class="card muted">你还没有上传的画布。可在 Project Graph 桌面端协作面板中创建房间，创建后会出现在这里。</div>';
      return;
    }
    var html = "";
    rooms.forEach(function (room) {
      var members = room.members || [];
      var owner = members.find(function (m) { return m.role === "owner"; }) || { name: room.ownerName || "房主", role: "owner" };
      var online = dedupeByUser(room.presences || []);
      var onlineIds = {};
      online.forEach(function (p) { onlineIds[p.userId] = true; });
      var others = members.filter(function (m) { return m.role !== "owner" && !onlineIds[m.userId]; });
      var backups = room.backups || [];
      var latest = backups[0];
      html += '<div class="card">' +
        '<div class="room-head"><div>' +
        '<div class="room-title">' + esc(room.title) + "</div>" +
        '<div class="room-meta">房间号：' + esc(room.roomCode) + " · v" + room.version + " · 体积 " + formatSize(room.totalBytes) +
        (room.inviteCode ? " · 邀请码：" + esc(room.inviteCode) : "") + "</div>" +
        "</div><div>" +
        '<span class="pill">' + (room.listed ? "公开" : "不公开") + "</span>" +
        '<span class="pill">' + (room.inviteRequired ? "需邀请码" : "免邀请码") + "</span>" +
        (room.requiresPassword ? '<span class="pill">有密码</span>' : "") +
        '<span class="pill">' + esc(policyLabel(room.editPolicy)) + "</span>" +
        (room.pendingEditRequests ? '<span class="pill admin">待处理申请 ' + room.pendingEditRequests + "</span>" : "") +
        '<div class="muted" style="text-align:right;margin-top:4px">更新日期：' + formatTime(room.updatedAt) + "</div>" +
        "</div></div>" +
        '<div class="people-row"><div class="people-label">所属人员</div><div class="avatars">' +
        avatarHtml(owner, onlineIds[owner.userId] === true) +
        '<span class="person-name">' + esc(owner.name || owner.email || "房主") + "（房主）</span></div></div>" +
        '<div class="people-row"><div class="people-label">在线人员（' + online.length + '）</div><div class="avatars">' +
        avatarsHtml(online, true, 8) + "</div></div>" +
        '<div class="people-row"><div class="people-label">其他人员（' + others.length + '）</div><div class="avatars">' +
        avatarsHtml(others, false, 6) + "</div></div>" +
        '<div class="backup-box"><strong>服务器备份</strong>：' +
        (latest ? "最近备份 " + formatTime(latest.createdAt) + "（v" + latest.version + "，共 " + backups.length + " 份）" : "暂无备份") +
        (backups.length > 0 ? '<details class="backup-list"><summary>查看备份记录</summary><ul>' + backups.map(function (backup) {
          return '<li>v' + backup.version + " · " + formatTime(backup.createdAt) + " · " + formatSize(backup.size) + " " +
            '<button data-action="download-backup" data-room-id="' + esc(room.roomId) + '" data-backup-id="' + esc(backup.backupId) + '">下载</button>' +
            '<button class="danger" data-action="delete-backup" data-room-id="' + esc(room.roomId) + '" data-backup-id="' + esc(backup.backupId) + '">删除</button></li>';
        }).join("") + "</ul></details>" : "") +
        "</div>" +
        '<div class="actions">' +
        '<button class="primary" data-action="backup" data-room-id="' + esc(room.roomId) + '">立即备份</button>' +
        (latest ? '<button data-action="download-backup" data-room-id="' + esc(room.roomId) + '" data-backup-id="' + esc(latest.backupId) + '">下载最近备份</button>' : "") +
        '<button data-action="rename" data-room-id="' + esc(room.roomId) + '" data-title="' + esc(room.title) + '">改名</button>' +
        '<button data-action="toggle-listed" data-room-id="' + esc(room.roomId) + '" data-listed="' + (room.listed ? "1" : "0") + '">' + (room.listed ? "设为不公开" : "设为公开") + "</button>" +
        '<button class="danger" data-action="delete-room" data-room-id="' + esc(room.roomId) + '" data-title="' + esc(room.title) + '">删除画布</button>' +
        "</div></div>";
    });
    box.innerHTML = html;
  }

  async function refreshUser() {
    showError("");
    var me = await api("/api/user/me");
    state.me = me.user;
    state.meta = me.meta;
    state.isAdmin = Boolean(me.isAdmin);
    var data = await api("/api/user/rooms");
    state.rooms = data.rooms || [];
    showMineView();
    renderRooms();
  }

  async function refreshRoomsSilently() {
    if (!token() || !state.me || state.tab !== "mine") return;
    try {
      var data = await api("/api/user/rooms");
      state.rooms = data.rooms || [];
      renderRooms();
    } catch (error) {
      if (error.status === 401) {
        localStorage.removeItem(TOKEN_KEY);
        state.me = null;
        showLoginView("登录已过期，请重新登录");
      }
    }
  }

  function logout() {
    localStorage.removeItem(TOKEN_KEY);
    state.me = null;
    state.meta = null;
    state.isAdmin = false;
    state.rooms = [];
    document.getElementById("loginEmail").value = "";
    document.getElementById("loginPassword").value = "";
    showLoginView("");
    showError("");
  }

  async function downloadBackup(roomId, backupId) {
    var response = await fetch("/api/user/rooms/" + encodeURIComponent(roomId) + "/backups/" + encodeURIComponent(backupId), {
      headers: { Authorization: "Bearer " + token() }
    });
    if (!response.ok) {
      var text = await response.text();
      var message = text;
      try { var parsed = JSON.parse(text); if (parsed && parsed.error) message = parsed.error; } catch (e) {}
      throw new Error(message || ("HTTP " + response.status));
    }
    var blob = await response.blob();
    var link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "backup-" + backupId + ".json";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(link.href); }, 1000);
  }

  function switchTab(tab) {
    state.tab = tab;
    ["mine", "downloads", "public"].forEach(function (name) {
      document.getElementById("tab-" + name).classList.toggle("hidden", name !== tab);
    });
    document.querySelectorAll(".tabs button").forEach(function (button) {
      button.classList.toggle("active", button.getAttribute("data-tab") === tab);
    });
  }

  document.querySelectorAll(".tabs button").forEach(function (button) {
    button.addEventListener("click", function () { switchTab(button.getAttribute("data-tab")); });
  });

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
      var nextToken = (body && body.token) || response.headers.get("set-auth-token") || "";
      if (!response.ok || !nextToken) {
        throw new Error(body && body.message ? body.message : (text || ("HTTP " + response.status)));
      }
      localStorage.setItem(TOKEN_KEY, nextToken);
      await refreshUser();
    } catch (error) {
      document.getElementById("loginError").textContent = "登录失败：" + (error.message || String(error));
    }
  });
  document.getElementById("loginPassword").addEventListener("keydown", function (event) {
    if (event.key === "Enter") document.getElementById("loginBtn").click();
  });
  document.getElementById("authBox").addEventListener("click", function (event) {
    if (event.target && event.target.id === "logoutBtn") logout();
  });
  document.getElementById("refreshBtn").addEventListener("click", async function () {
    try { await refreshUser(); } catch (error) { showError(error.message || String(error)); }
  });

  document.getElementById("roomList").addEventListener("click", async function (event) {
    var target = event.target;
    if (!target || !target.getAttribute) return;
    var action = target.getAttribute("data-action");
    if (!action) return;
    var roomId = target.getAttribute("data-room-id");
    showError("");
    try {
      if (action === "backup") {
        await api("/api/user/rooms/" + encodeURIComponent(roomId) + "/backups", { method: "POST" });
        await refreshUser();
        alert("服务器备份已创建");
      } else if (action === "download-backup") {
        await downloadBackup(roomId, target.getAttribute("data-backup-id"));
      } else if (action === "delete-backup") {
        if (!confirm("确定删除该服务器备份吗？")) return;
        await api("/api/user/rooms/" + encodeURIComponent(roomId) + "/backups/" + encodeURIComponent(target.getAttribute("data-backup-id")), { method: "DELETE" });
        await refreshUser();
      } else if (action === "rename") {
        var currentTitle = target.getAttribute("data-title") || "";
        var newTitle = prompt("输入新的画布标题：", currentTitle);
        if (newTitle === null) return;
        newTitle = newTitle.trim();
        if (!newTitle) { alert("标题不能为空"); return; }
        await api("/api/user/rooms/" + encodeURIComponent(roomId), { method: "PATCH", body: { title: newTitle } });
        await refreshUser();
      } else if (action === "toggle-listed") {
        var listed = target.getAttribute("data-listed") === "1";
        await api("/api/user/rooms/" + encodeURIComponent(roomId), { method: "PATCH", body: { listed: !listed } });
        await refreshUser();
      } else if (action === "delete-room") {
        var title = target.getAttribute("data-title");
        if (!confirm("确定删除画布「" + title + "」吗？该操作不可恢复，将同时清理聊天、附件与服务器备份。")) return;
        await api("/api/user/rooms/" + encodeURIComponent(roomId), { method: "DELETE" });
        await refreshUser();
      }
    } catch (error) {
      showError(error.message || String(error));
    }
  });

  (async function init() {
    await loadPublic();
    if (token()) {
      try {
        await refreshUser();
      } catch (error) {
        if (error.status === 401) {
          localStorage.removeItem(TOKEN_KEY);
          showLoginView("登录已过期，请重新登录");
        } else {
          showLoginView("");
          showError(error.message || String(error));
        }
      }
    } else {
      showLoginView("");
    }
    setInterval(refreshRoomsSilently, 15000);
  })();
})();
</script>
</body>
</html>`;
