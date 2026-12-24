export const PORTAL_PAGE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Project Graph 协作服务</title>
<style>
  :root {
    --bg: #f3f6fb;
    --panel: #ffffff;
    --border: #e2e8f0;
    --text: #0f172a;
    --muted: #64748b;
    --primary: #2563eb;
    --primary-dark: #1d4ed8;
    --danger: #b91c1c;
    --radius: 14px;
    --shadow: 0 8px 28px rgba(15, 23, 42, 0.06);
  }
  * { box-sizing: border-box; }
  html, body { min-height: 100%; }
  body { margin: 0; font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif; color: var(--text); background: var(--bg); line-height: 1.5; }
  a { color: var(--primary); text-decoration: none; }
  a:hover { text-decoration: underline; }
  .hidden { display: none !important; }
  .muted { color: var(--muted); font-size: 13px; }
  .grow { flex: 1; }

  .topbar { position: sticky; top: 0; z-index: 20; display: flex; align-items: center; gap: 14px; padding: 0 20px; height: 60px; background: rgba(255, 255, 255, 0.92); backdrop-filter: blur(8px); border-bottom: 1px solid var(--border); }
  .brand { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .brand-mark { width: 34px; height: 34px; border-radius: 10px; background: linear-gradient(135deg, #2563eb, #7c3aed); color: #fff; display: inline-flex; align-items: center; justify-content: center; font-weight: 700; font-size: 14px; letter-spacing: 0.5px; flex: none; }
  .brand-text { min-width: 0; }
  .brand-title { font-size: 15px; font-weight: 650; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .brand-sub { font-size: 11px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .top-actions { display: flex; align-items: center; gap: 8px; }
  .github-links { display: inline-flex; align-items: center; gap: 6px; }
  .github-link { display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px; border: 1px solid var(--border); border-radius: 8px; background: #fff; color: var(--text); font-size: 12px; font-weight: 600; }
  .github-link:hover { background: #f8fafc; border-color: #cbd5e1; text-decoration: none; }
  .github-icon { width: 16px; height: 16px; flex: none; }

  .shell { display: flex; min-height: calc(100vh - 60px); }
  .sidebar { width: 220px; flex: none; background: var(--panel); border-right: 1px solid var(--border); padding: 16px 12px; display: flex; flex-direction: column; gap: 4px; }
  .sidebar-section { font-size: 11px; font-weight: 600; color: #94a3b8; letter-spacing: 0.06em; margin: 14px 10px 6px; text-transform: uppercase; }
  .sidebar-section:first-child { margin-top: 2px; }
  .nav-item { width: 100%; display: flex; align-items: center; gap: 9px; padding: 9px 12px; border: none; border-radius: 9px; background: transparent; color: #334155; font-size: 14px; cursor: pointer; text-align: left; margin: 0; }
  .nav-item:hover { background: #f1f5f9; }
  .nav-item.active { background: #e8f0ff; color: var(--primary-dark); font-weight: 600; }
  .nav-dot { width: 7px; height: 7px; border-radius: 50%; background: #cbd5e1; flex: none; }
  .nav-item.active .nav-dot { background: var(--primary); }
  .sidebar-foot { margin-top: auto; padding: 10px; font-size: 11px; color: #94a3b8; line-height: 1.5; }

  .content { flex: 1; min-width: 0; padding: 22px 24px 48px; }
  .page-max { max-width: 1120px; margin: 0 auto; }
  .page-head { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 16px; }
  .page-head h2 { margin: 0; font-size: 20px; }
  .card { background: var(--panel); border: 1px solid var(--border); border-radius: var(--radius); padding: 18px; box-shadow: var(--shadow); margin-bottom: 14px; }
  .card h3 { margin: 0 0 12px; font-size: 15px; }
  .error-box { color: var(--danger); background: #fef2f2; border: 1px solid #fecaca; border-radius: 10px; padding: 9px 12px; font-size: 13px; margin-bottom: 12px; white-space: pre-wrap; }
  .flash { color: #166534; background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 10px; padding: 9px 12px; font-size: 13px; margin-bottom: 12px; }
  .flash.warn { color: #92400e; background: #fffbeb; border-color: #fde68a; }

  button, .btn { padding: 7px 12px; cursor: pointer; border: 1px solid #cbd5e1; background: #fff; border-radius: 8px; font-size: 13px; color: var(--text); font-family: inherit; display: inline-flex; align-items: center; justify-content: center; gap: 5px; }
  button:hover, .btn:hover { background: #f8fafc; text-decoration: none; }
  button:disabled { opacity: 0.55; cursor: not-allowed; }
  button.primary, .btn.primary { background: var(--primary); border-color: var(--primary); color: #fff; }
  button.primary:hover, .btn.primary:hover { background: var(--primary-dark); }
  button.danger { border-color: #fca5a5; color: var(--danger); }
  button.danger:hover { background: #fef2f2; }
  button.small { padding: 4px 9px; font-size: 12px; }
  .top-user-btn { display: inline-flex; align-items: center; gap: 8px; border-radius: 999px; padding: 4px 10px 4px 5px; }
  input, select, textarea { padding: 9px 11px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 14px; font-family: inherit; background: #fff; color: var(--text); }
  input:focus, select:focus, textarea:focus { outline: 2px solid #bfdbfe; border-color: var(--primary); }
  textarea { width: 100%; min-height: 96px; resize: vertical; }

  .auth-wrap { min-height: calc(100vh - 130px); display: flex; align-items: center; justify-content: center; }
  .auth-card { width: 100%; max-width: 430px; background: var(--panel); border: 1px solid var(--border); border-radius: 18px; padding: 26px; box-shadow: 0 18px 50px rgba(15, 23, 42, 0.08); }
  .auth-card h2 { margin: 0 0 4px; font-size: 20px; }
  .auth-tabs { display: flex; gap: 6px; background: #f1f5f9; padding: 4px; border-radius: 10px; margin: 16px 0; }
  .auth-tabs button { flex: 1; border: none; background: transparent; padding: 8px; border-radius: 8px; color: #475569; }
  .auth-tabs button.active { background: #fff; color: var(--primary-dark); font-weight: 600; box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08); }
  .field { margin-bottom: 11px; }
  .field label { display: block; font-size: 12px; color: #475569; margin-bottom: 4px; }
  .field input { width: 100%; }
  .auth-submit { width: 100%; padding: 10px; font-size: 14px; margin-top: 4px; }
  .auth-hint { margin-top: 14px; font-size: 12px; color: var(--muted); }

  .pill { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 11px; border: 1px solid #cbd5e1; background: #f8fafc; margin-right: 4px; color: #334155; white-space: nowrap; }
  .pill.admin { background: #fef3c7; border-color: #f59e0b; color: #92400e; }
  .pill.superadmin { background: #ede9fe; border-color: #a78bfa; color: #5b21b6; }
  .pill.ok { background: #dcfce7; border-color: #86efac; color: #166534; }
  .pill.warn { background: #fee2e2; border-color: #fca5a5; color: var(--danger); }
  .cell-stack { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; min-width: 0; }
  .cell-line { white-space: nowrap; }
  .cell-muted { color: var(--muted); white-space: nowrap; }
  .cell-ellipsis { display: block; max-width: 170px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pill-row { display: flex; flex-wrap: nowrap; align-items: center; gap: 4px; }
  .pill-row .pill { margin-right: 0; }
  .admin-room-title { font-weight: 650; white-space: nowrap; }

  .avatar { width: 30px; height: 30px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; color: #fff; font-size: 12px; font-weight: 600; position: relative; border: 2px solid #fff; box-shadow: 0 0 0 1px #cbd5e1; flex: none; }
  .avatar.sm { width: 24px; height: 24px; font-size: 10px; }
  .avatar.online::after { content: ""; position: absolute; right: -1px; bottom: -1px; width: 9px; height: 9px; border-radius: 50%; background: #22c55e; border: 2px solid #fff; }
  .avatar.more { background: #e2e8f0; color: #334155; box-shadow: none; }

  .room-head { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; align-items: flex-start; margin-bottom: 8px; }
  .room-title { font-size: 16px; font-weight: 650; }
  .room-meta { color: var(--muted); font-size: 12px; margin-top: 4px; }
  .people-row { display: flex; align-items: flex-start; gap: 10px; padding: 7px 0; border-top: 1px dashed var(--border); }
  .people-label { width: 100px; flex: none; color: #475569; font-size: 13px; padding-top: 4px; }
  .avatars { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; flex: 1; }
  .person-name { font-size: 13px; color: #334155; margin-left: 2px; }
  .backup-box { margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--border); font-size: 13px; }
  .backup-list { margin-top: 6px; }
  .backup-list ul { margin: 6px 0 0; padding-left: 18px; font-size: 12px; }
  .backup-list li { margin: 5px 0; }
  .actions { margin-top: 10px; display: flex; flex-wrap: wrap; gap: 4px; }
  .list-item { padding: 9px 0; border-bottom: 1px solid var(--border); }
  .list-item:last-child { border-bottom: none; }
  .dl-link { color: var(--primary); font-weight: 600; }
  .release-unavailable { color: var(--muted); font-weight: 600; }
  .release-notes { margin-top: 8px; padding: 8px 10px; background: #f8fafc; border: 1px solid var(--border); border-radius: 8px; white-space: pre-wrap; font-size: 13px; color: #334155; line-height: 1.55; word-break: break-word; }
  .release-notes strong { display: block; margin-bottom: 4px; color: #475569; font-size: 12px; }
  .release-notes-empty { margin-top: 6px; }
  .download-latest { padding: 4px 2px 2px; }
  .download-latest-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 8px; }
  .download-latest-title { font-size: 22px; font-weight: 700; line-height: 1.3; word-break: break-word; }
  .download-latest-meta { color: var(--muted); font-size: 13px; margin: 6px 0 14px; }
  .download-latest-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 14px; }
  .download-latest-actions .btn.primary { padding: 10px 18px; font-size: 14px; font-weight: 600; }
  .download-latest .release-notes { margin-top: 0; padding: 13px 15px; border-radius: 10px; font-size: 14px; line-height: 1.65; }
  .download-latest .release-notes strong { margin-bottom: 6px; font-size: 13px; color: #334155; }
  .download-history { margin-top: 18px; padding-top: 14px; border-top: 1px solid var(--border); }
  .download-history summary { cursor: pointer; color: #475569; font-size: 13px; font-weight: 600; user-select: none; }
  .download-history summary:hover { color: var(--primary-dark); }
  .download-history-list { margin-top: 8px; }
  .download-history .list-item { padding: 10px 0; }
  .download-history .release-notes { margin-top: 6px; padding: 7px 9px; font-size: 12px; }
  .quick-connect { background: #f8fbff; border-color: #bfdbfe; }
  .quick-connect .quick-steps { margin: 0 0 10px; }
  .quick-url-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .quick-url-row code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 14px; background: #fff; border: 1px solid #bfdbfe; border-radius: 8px; padding: 7px 10px; color: #1e3a8a; }
  .quick-connect .quick-hint { margin: 10px 0 0; }
  .quick-connect .quick-hint code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; color: #334155; }

  .table-wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; background: #fff; font-size: 13px; }
  th, td { border-bottom: 1px solid var(--border); padding: 9px 8px; text-align: left; vertical-align: top; }
  th { background: #f8fafc; font-weight: 600; color: #475569; white-space: nowrap; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(168px, 1fr)); gap: 12px; margin-bottom: 16px; }
  .stat-card { background: #fff; border: 1px solid var(--border); border-radius: 12px; padding: 12px 14px; }
  .stat-card .label { color: var(--muted); font-size: 12px; }
  .stat-card .value { font-size: 19px; font-weight: 650; margin-top: 4px; }

  .settings-overlay { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.32); z-index: 40; }
  .settings-panel { position: fixed; top: 0; right: -360px; width: 340px; max-width: 92vw; height: 100vh; background: #fff; z-index: 50; box-shadow: -12px 0 40px rgba(15, 23, 42, 0.16); transition: right 0.2s ease; display: flex; flex-direction: column; }
  .settings-panel.open { right: 0; }
  .settings-head { display: flex; align-items: center; padding: 16px 18px; border-bottom: 1px solid var(--border); }
  .settings-head h3 { margin: 0; font-size: 16px; }
  .settings-body { padding: 16px 18px; overflow-y: auto; flex: 1; }
  .settings-account { display: flex; align-items: center; gap: 11px; padding-bottom: 14px; border-bottom: 1px solid var(--border); margin-bottom: 12px; }
  .settings-account-name { font-weight: 600; font-size: 14px; }
  .settings-group-title { font-size: 11px; color: #94a3b8; font-weight: 600; margin: 14px 0 6px; letter-spacing: 0.05em; }
  .settings-item { display: flex; align-items: center; justify-content: space-between; width: 100%; padding: 10px 11px; border: 1px solid transparent; border-radius: 9px; background: transparent; color: var(--text); font-size: 14px; margin: 0 0 4px; }
  .settings-item:hover { background: #f1f5f9; text-decoration: none; }
  .settings-item.admin-entry { background: #eef4ff; color: var(--primary-dark); font-weight: 600; }
  .settings-item.admin-entry:hover { background: #e0ecff; }
  .settings-item.danger { color: var(--danger); }

  @media (max-width: 820px) {
    .shell { flex-direction: column; }
    .sidebar { width: 100%; border-right: none; border-bottom: 1px solid var(--border); flex-direction: row; flex-wrap: wrap; padding: 8px; gap: 4px; }
    .sidebar-section, .sidebar-foot { display: none; }
    .nav-item { width: auto; }
    .content { padding: 16px 12px 40px; }
    .topbar { padding: 0 12px; }
    .brand-sub { display: none; }
    .github-link span { display: none; }
  }
</style>
</head>
<body>
<header class="topbar">
  <div class="brand">
    <span class="brand-mark">PG</span>
    <div class="brand-text">
      <div class="brand-title" id="serverName">Project Graph 协作服务器</div>
      <div class="brand-sub" id="serverInfo">加载中...</div>
    </div>
  </div>
  <div class="grow"></div>
  <div class="top-actions" id="topActions"></div>
</header>

<div class="shell">
  <aside class="sidebar" id="sidebar">
    <div class="sidebar-section" id="portalNavTitle">工作台</div>
    <button class="nav-item active" data-portal-tab="mine"><span class="nav-dot"></span>我的画布</button>
    <button class="nav-item" data-portal-tab="downloads"><span class="nav-dot"></span>客户端下载</button>
    <button class="nav-item" data-portal-tab="public"><span class="nav-dot"></span>公开画布</button>
    <div id="adminNav" class="hidden">
      <div class="sidebar-section">管理后台</div>
      <button class="nav-item" data-admin-tab="overview"><span class="nav-dot"></span>概览</button>
      <button class="nav-item" data-admin-tab="rooms"><span class="nav-dot"></span>画布</button>
      <button class="nav-item" data-admin-tab="users"><span class="nav-dot"></span>用户</button>
      <button class="nav-item" data-admin-tab="releases"><span class="nav-dot"></span>客户端下载</button>
    </div>
    <div class="sidebar-foot" id="sidebarFoot">Project Graph 协作服务</div>
  </aside>

  <main class="content">
    <div class="page-max">
      <div id="flashBox" class="flash hidden"></div>
      <div id="errorBox" class="error-box hidden"></div>

      <section id="authView" class="auth-wrap hidden">
        <div class="auth-card">
          <h2 id="authTitle">登录 Project Graph 协作服务器</h2>
          <div class="muted" id="authSubtitle">使用同一账号登录；管理员将在设置中看到管理后台入口。</div>
          <div class="auth-tabs">
            <button id="authTabLogin" class="active">登录</button>
            <button id="authTabRegister">注册账号</button>
          </div>
          <form id="loginForm">
            <div class="field"><label for="loginEmail">邮箱</label><input id="loginEmail" type="email" autocomplete="username" required placeholder="name@example.com" /></div>
            <div class="field"><label for="loginPassword">密码</label><input id="loginPassword" type="password" autocomplete="current-password" required placeholder="请输入密码" /></div>
            <button type="submit" class="primary auth-submit" id="loginBtn">登录</button>
          </form>
          <form id="registerForm" class="hidden">
            <div class="field"><label for="registerName">昵称</label><input id="registerName" type="text" maxlength="64" required placeholder="显示名称" /></div>
            <div class="field"><label for="registerEmail">邮箱</label><input id="registerEmail" type="email" autocomplete="username" required placeholder="name@example.com" /></div>
            <div class="field"><label for="registerPassword">密码（至少 8 位）</label><input id="registerPassword" type="password" autocomplete="new-password" minlength="8" maxlength="128" required placeholder="设置密码" /></div>
            <button type="submit" class="primary auth-submit" id="registerBtn">注册并登录</button>
          </form>
          <div id="authError" class="error-box hidden" style="margin-top:12px;margin-bottom:0"></div>
          <div class="auth-hint hidden" id="authHint">当前服务器还没有任何账户，首个注册的本地账号将自动成为超级管理员。</div>
        </div>
      </section>

      <section id="portalView" class="hidden">
        <div id="portalMine">
          <div class="page-head">
            <h2>我的画布</h2>
            <span class="muted" id="mineSummary"></span>
            <div class="grow"></div>
            <button id="refreshBtn">刷新</button>
          </div>
          <div class="card quick-connect" id="quickConnect">
            <h3>快速连接</h3>
            <p class="muted quick-steps">打开客户端「设置 → 账户」，选择「自建服务器」，在「账户服务地址（API）」中填入下方地址：</p>
            <div class="quick-url-row">
              <code id="quickConnectUrl">加载中...</code>
              <button id="quickConnectCopy" class="small primary" type="button">复制地址</button>
            </div>
            <p class="muted quick-hint" id="quickConnectCollabRow">协作服务地址（客户端可留空自动推导，自定义端口时填写）：<code id="quickConnectCollabUrl">加载中...</code></p>
          </div>
          <div id="roomList"></div>
        </div>
        <div id="portalDownloads" class="hidden">
          <div class="page-head"><h2>客户端下载</h2></div>
          <div class="card"><div id="downloads">加载中...</div></div>
        </div>
        <div id="portalPublic" class="hidden">
          <div class="page-head"><h2>公开画布</h2></div>
          <div class="card"><div id="rooms" class="muted">加载中...</div></div>
        </div>
      </section>

      <section id="adminView" class="hidden">
        <div class="page-head">
          <h2>管理后台</h2>
          <span class="muted" id="whoami"></span>
          <div class="grow"></div>
          <button id="adminRefreshBtn">刷新</button>
        </div>
        <div id="adminError" class="error-box hidden"></div>
        <div id="adminContent"></div>
      </section>
    </div>
  </main>
</div>

<div id="settingsOverlay" class="settings-overlay hidden"></div>
<aside id="settingsPanel" class="settings-panel" aria-hidden="true">
  <div class="settings-head">
    <h3>设置</h3>
    <div class="grow"></div>
    <button id="settingsCloseBtn" class="small">关闭</button>
  </div>
  <div class="settings-body" id="settingsBody"></div>
</aside>

<script>
(function () {
  var TOKEN_KEY = "pg_user_token";
  var ADMIN_STATS_REFRESH_MS = 10000;
  var GITHUB_ICON_SVG = '<svg class="github-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.55.73.55 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>';
  var GITHUB_LINKS_HTML =
    '<div class="github-links">' +
      '<a class="github-link" href="https://github.com/2128cz/project-graph" target="_blank" rel="noopener noreferrer" title="客户端 GitHub 仓库" aria-label="客户端 GitHub 仓库">' + GITHUB_ICON_SVG + '<span>客户端</span></a>' +
      '<a class="github-link" href="https://github.com/2128cz/project-graph-myserver" target="_blank" rel="noopener noreferrer" title="服务器端 GitHub 仓库" aria-label="服务器端 GitHub 仓库">' + GITHUB_ICON_SVG + '<span>服务器</span></a>' +
    '</div>';
  var adminStatsRefreshing = false;
  var publicDownloadsOnly = location.pathname.replace(/\\/+$/, "") === "/downloads";
  var initialRoute = location.pathname === "/admin" ? "admin" : location.pathname === "/register" ? "register" : "portal";
  var state = {
    me: null,
    meta: null,
    isAdmin: false,
    isSuperAdmin: false,
    serverName: "Project Graph 协作服务器",
    serverInfo: null,
    view: "auth",
    authMode: initialRoute === "register" ? "register" : "login",
    portalTab: publicDownloadsOnly ? "downloads" : "mine",
    rooms: [],
    publicRooms: [],
    admin: { stats: null, rooms: [], users: [], releases: [], tab: "overview", loaded: false }
  };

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
  function deviceId() {
    var key = "pg_portal_device_id";
    var existing = localStorage.getItem(key);
    if (existing) return existing;
    var created = "portal-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 12);
    localStorage.setItem(key, created);
    return created;
  }
  function setText(id, text) {
    var el = document.getElementById(id);
    if (el) el.textContent = text;
  }
  function setBox(id, message) {
    var el = document.getElementById(id);
    if (!el) return;
    el.textContent = message || "";
    el.classList.toggle("hidden", !message);
  }
  function showError(message) { setBox("errorBox", message ? "操作失败：" + message : ""); }
  function showAdminError(message) { setBox("adminError", message ? "操作失败：" + message : ""); }
  function showAuthError(message) { setBox("authError", message || ""); }
  function flash(message, warn) {
    var el = document.getElementById("flashBox");
    if (!el) return;
    el.textContent = message || "";
    el.className = "flash" + (warn ? " warn" : "") + (message ? "" : " hidden");
    if (message) setTimeout(function () { if (el.textContent === message) el.classList.add("hidden"); }, 6000);
  }

  async function api(path, options) {
    options = options || {};
    var headers = Object.assign({ Authorization: "Bearer " + token() }, options.headers || {});
    if (options.body && typeof options.body !== "string" && !(options.body instanceof Blob)) {
      headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(options.body);
    }
    var response = await fetch(path, Object.assign({ cache: "no-store" }, options, { headers: headers }));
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
  function roleLabel(role) {
    if (role === "owner") return "房主";
    if (role === "editor") return "可编辑";
    if (role === "viewer") return "只读";
    if (role === "superadmin") return "超级管理员";
    if (role === "admin") return "管理员";
    return String(role || "");
  }
  function policyLabel(policy) {
    if (policy === "open") return "所有人可编辑";
    if (policy === "request") return "需申请编辑";
    return "仅邀请编辑";
  }
  function avatarHtml(person, online, small) {
    var label = person.name || person.email || "未知成员";
    var role = person.role ? " · " + roleLabel(person.role) : "";
    var color = online && person.color ? person.color : avatarColor(label);
    return '<span class="avatar' + (online ? " online" : "") + (small ? " sm" : "") + '" style="background:' + esc(color) + '" title="' +
      esc(label + role + (online ? " · 在线" : "")) + '">' + esc(initial(person.name, person.email)) + "</span>";
  }
  function avatarsHtml(people, online, max) {
    if (!people || people.length === 0) return '<span class="muted">无</span>';
    var html = "";
    people.slice(0, max).forEach(function (person) { html += avatarHtml(person, online, false); });
    if (people.length > max) {
      var rest = people.slice(max).map(function (person) { return person.name || person.email || "未知成员"; }).join("、");
      html += '<span class="avatar more" title="' + esc(rest) + '">+' + (people.length - max) + "</span>";
    }
    return html;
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

  function renderPublicInfo(info) {
    state.serverInfo = info;
    state.serverName = info.name || "Project Graph 协作服务器";
    setText("serverName", state.serverName);
    document.title = state.serverName;
    setText("serverInfo", "认证模式：" + info.authMode + " · " + (info.registrationOpen ? "开放注册" : "仅官方账号登录"));
    var quickUrl = info.apiBaseUrl || location.origin;
    setText("quickConnectUrl", quickUrl);
    var quickCollabRow = document.getElementById("quickConnectCollabRow");
    if (quickCollabRow) {
      var collabUrl = info.collabBaseUrl || "";
      setText("quickConnectCollabUrl", collabUrl || "自动推导");
      quickCollabRow.classList.toggle("hidden", !collabUrl);
    }
    var hint = document.getElementById("authHint");
    if (hint) hint.classList.toggle("hidden", info.hasUsers !== false);
    var box = document.getElementById("downloads");
    var downloads = info.downloads || [];
    if (downloads.length === 0) {
      box.textContent = "暂无可下载文件（管理员可在管理后台上传）。";
      return;
    }
    var latest = null;
    var history = [];
    for (var i = 0; i < downloads.length; i++) {
      if (!latest && downloads[i].available !== false) latest = downloads[i];
      else history.push(downloads[i]);
    }
    var latestHtml = "";
    if (latest) {
      var latestNotes = typeof latest.notes === "string" ? latest.notes.trim() : "";
      var latestVersion = typeof latest.version === "string" ? latest.version.trim() : "";
      var latestVersionBadge = latestVersion ? '<span class="pill">v' + esc(latestVersion) + "</span>" : "";
      var latestUrl = "/downloads/" + encodeURIComponent(latest.name);
      latestHtml =
        '<div class="download-latest">' +
          '<div class="download-latest-head"><span class="pill ok">最新版本</span> ' + latestVersionBadge + "</div>" +
          '<div class="download-latest-title"><a class="dl-link" href="' + latestUrl + '">' + esc(latest.name) + "</a></div>" +
          '<div class="download-latest-meta">' +
            (latestVersion ? "版本 v" + esc(latestVersion) + " · " : "") +
            formatSize(latest.size) + " · " + formatTime(latest.updatedAt) + "</div>" +
          '<div class="download-latest-actions"><a class="btn primary" href="' + latestUrl + '">下载最新版本</a></div>' +
          (latestNotes
            ? '<div class="release-notes"><strong>版本介绍</strong>' + esc(latestNotes) + "</div>"
            : '<div class="muted release-notes-empty">暂无版本介绍</div>') +
        "</div>";
    } else {
      latestHtml = '<div class="muted">暂无可用安装包。</div>';
    }
    var historyHtml = "";
    if (history.length > 0) {
      historyHtml =
        '<details class="download-history"><summary>历史版本（' + history.length + '）</summary>' +
        '<div class="download-history-list">' +
        history.map(function (file) {
          var available = file.available !== false;
          var notes = typeof file.notes === "string" ? file.notes.trim() : "";
          var version = typeof file.version === "string" ? file.version.trim() : "";
          var versionText = version ? "版本 v" + esc(version) + " · " : "";
          var badge = available ? "" : '<span class="pill warn">安装包已删除</span>';
          var title = available
            ? '<a class="dl-link" href="/downloads/' + encodeURIComponent(file.name) + '">' + esc(file.name) + "</a>"
            : '<span class="release-unavailable">' + esc(file.name) + "</span>";
          var meta = available
            ? versionText + formatSize(file.size) + " · " + formatTime(file.updatedAt)
            : versionText + "仅保留版本记录 · " + formatTime(file.removedAt || file.updatedAt);
          var notesHtml = notes
            ? '<div class="release-notes"><strong>版本介绍</strong>' + esc(notes) + "</div>"
            : "";
          return '<div class="list-item"><div>' + badge + title +
            '<div class="muted">' + meta + "</div></div>" + notesHtml + "</div>";
        }).join("") +
        "</div></details>";
    }
    box.innerHTML = latestHtml + historyHtml;
  }
  function renderPublicRooms(list) {
    state.publicRooms = list || [];
    var box = document.getElementById("rooms");
    if (!list || list.length === 0) { box.textContent = "暂无公开画布。"; return; }
    box.innerHTML = list.map(function (room) {
      return '<div class="list-item"><strong>' + esc(room.title) + '</strong> ' +
        '<span class="pill">房间号：' + esc(room.roomCode) + "</span>" +
        '<div class="muted">房主：' + esc(room.ownerName || "—") + " · 在线 " + (room.onlineCount || 0) +
        " · 成员 " + (room.memberCount || 0) + " · " + (room.requiresPassword ? "需要密码" : "无需密码") +
        " · 更新于 " + formatTime(room.updatedAt) + "</div></div>";
    }).join("");
  }
  async function loadPublicInfo() {
    try {
      var info = await fetch("/api/public/info", { cache: "no-store" }).then(function (r) { return r.json(); });
      renderPublicInfo(info);
    } catch (error) {
      document.getElementById("downloads").textContent = "加载失败：" + String(error);
    }
  }
  async function loadPublicRooms() {
    try {
      var data = await fetch("/api/public/rooms", { cache: "no-store" }).then(function (r) { return r.json(); });
      renderPublicRooms(data.rooms || []);
    } catch (error) {
      document.getElementById("rooms").textContent = "加载失败：" + String(error);
    }
  }
  async function loadPublic() {
    await Promise.all([loadPublicInfo(), loadPublicRooms()]);
  }
  async function refreshPortalTab(tab) {
    if (tab === "downloads") {
      await loadPublicInfo();
      return;
    }
    if (tab === "public") {
      await loadPublicRooms();
      return;
    }
    if (tab === "mine" && state.me) {
      showError("");
      try {
        await refreshUser();
      } catch (error) {
        if (error.status === 401) { handleAuthExpired(); return; }
        showError(error.message || String(error));
      }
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
    box.innerHTML = rooms.map(function (room) {
      var members = room.members || [];
      var owner = members.find(function (m) { return m.role === "owner"; }) || { name: room.ownerName || "房主", role: "owner" };
      var online = dedupeByUser(room.presences || []);
      var onlineIds = {};
      online.forEach(function (p) { onlineIds[p.userId] = true; });
      var others = members.filter(function (m) { return m.role !== "owner" && !onlineIds[m.userId]; });
      var backups = room.backups || [];
      var latest = backups[0];
      var backupHistory = backups.length > 0 ? '<details class="backup-list"><summary>查看备份记录</summary><ul>' + backups.map(function (backup) {
        return '<li>v' + backup.version + " · " + formatTime(backup.createdAt) + " · " + formatSize(backup.size) + " " +
          '<button class="small" data-action="download-backup" data-room-id="' + esc(room.roomId) + '" data-backup-id="' + esc(backup.backupId) + '">下载</button>' +
          '<button class="small danger" data-action="delete-backup" data-room-id="' + esc(room.roomId) + '" data-backup-id="' + esc(backup.backupId) + '">删除</button></li>';
      }).join("") + "</ul></details>" : "";
      return '<div class="card">' +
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
        avatarHtml(owner, onlineIds[owner.userId] === true, false) +
        '<span class="person-name">' + esc(owner.name || owner.email || "房主") + "（房主）</span></div></div>" +
        '<div class="people-row"><div class="people-label">在线人员（' + online.length + '）</div><div class="avatars">' +
        avatarsHtml(online, true, 8) + "</div></div>" +
        '<div class="people-row"><div class="people-label">其他人员（' + others.length + '）</div><div class="avatars">' +
        avatarsHtml(others, false, 6) + "</div></div>" +
        '<div class="backup-box"><strong>服务器备份</strong>：' +
        (latest ? "最近备份 " + formatTime(latest.createdAt) + "（v" + latest.version + "，共 " + backups.length + " 份）" : "暂无备份") +
        backupHistory + "</div>" +
        '<div class="actions">' +
        '<button class="primary small" data-action="backup" data-room-id="' + esc(room.roomId) + '">立即备份</button>' +
        (latest ? '<button class="small" data-action="download-backup" data-room-id="' + esc(room.roomId) + '" data-backup-id="' + esc(latest.backupId) + '">下载最近备份</button>' : "") +
        '<button class="small" data-action="rename" data-room-id="' + esc(room.roomId) + '" data-title="' + esc(room.title) + '">改名</button>' +
        '<button class="small" data-action="toggle-listed" data-room-id="' + esc(room.roomId) + '" data-listed="' + (room.listed ? "1" : "0") + '">' + (room.listed ? "设为不公开" : "设为公开") + "</button>" +
        '<button class="small danger" data-action="delete-room" data-room-id="' + esc(room.roomId) + '" data-title="' + esc(room.title) + '">删除画布</button>' +
        "</div></div>";
    }).join("");
  }
  async function refreshUser() {
    var me = await api("/api/user/me");
    state.me = me.user;
    state.meta = me.meta;
    state.isAdmin = Boolean(me.isAdmin);
    state.isSuperAdmin = Boolean(me.meta && me.meta.role === "superadmin");
    var data = await api("/api/user/rooms");
    state.rooms = data.rooms || [];
    renderRooms();
  }
  async function refreshRoomsSilently() {
    if (!token() || !state.me || state.view !== "portal" || state.portalTab !== "mine") return;
    try {
      var data = await api("/api/user/rooms");
      state.rooms = data.rooms || [];
      renderRooms();
    } catch (error) {
      if (error.status === 401) {
        localStorage.removeItem(TOKEN_KEY);
        state.me = null;
        showAuth("login");
      }
    }
  }
  async function refreshAdminStatsSilently() {
    if (adminStatsRefreshing || !token() || !state.isAdmin || state.view !== "admin" || state.admin.tab !== "overview" || document.hidden) return;
    adminStatsRefreshing = true;
    try {
      var stats = await api("/api/admin/stats");
      if (!state.isAdmin) return;
      state.admin.stats = stats;
      state.admin.loaded = true;
      if (state.view === "admin" && state.admin.tab === "overview") renderAdminOverview();
    } catch (error) {
      if (error.status === 401) {
        handleAuthExpired();
        flash("登录已过期，请重新登录。", true);
        return;
      }
      if (error.status === 403) {
        state.isAdmin = false;
        state.isSuperAdmin = false;
        if (location.pathname === "/admin") history.replaceState(null, "", "/");
        showPortal();
        flash("当前账号没有管理员权限，已进入我的画布。", true);
        return;
      }
    } finally {
      adminStatsRefreshing = false;
    }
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
  function updateSidebar() {
    var isAuth = state.view === "auth";
    var isAdminView = state.view === "admin";
    var hideSidebar = isAuth || (publicDownloadsOnly && !state.me);
    document.getElementById("sidebar").classList.toggle("hidden", hideSidebar);
    document.getElementById("portalNavTitle").classList.toggle("hidden", isAdminView);
    document.querySelectorAll("[data-portal-tab]").forEach(function (button) {
      button.classList.toggle("hidden", isAdminView);
      button.classList.toggle("active", button.getAttribute("data-portal-tab") === state.portalTab);
    });
    document.getElementById("adminNav").classList.toggle("hidden", !isAdminView);
    document.querySelectorAll("[data-admin-tab]").forEach(function (button) {
      button.classList.toggle("active", button.getAttribute("data-admin-tab") === state.admin.tab);
    });
  }
  function setView(view) {
    state.view = view;
    document.getElementById("authView").classList.toggle("hidden", view !== "auth");
    document.getElementById("portalView").classList.toggle("hidden", view !== "portal");
    document.getElementById("adminView").classList.toggle("hidden", view !== "admin");
    updateSidebar();
  }
  function renderTopActions() {
    var box = document.getElementById("topActions");
    if (state.me) {
      var meta = state.meta || {};
      var name = meta.name || state.me.name || state.me.email || "账号";
      box.innerHTML = GITHUB_LINKS_HTML + '<button class="top-user-btn" id="topSettingsBtn" type="button">' +
        avatarHtml({ name: name, email: meta.email || state.me.email }, false, true) +
        '<span class="muted">' + esc(name) + '</span><span>设置</span></button>';
    } else {
      box.innerHTML = GITHUB_LINKS_HTML + '<button id="topLoginBtn" type="button">登录</button><button id="topRegisterBtn" class="primary" type="button">注册</button>';
    }
  }
  function setAuthMode(mode) {
    state.authMode = mode === "register" ? "register" : "login";
    document.getElementById("loginForm").classList.toggle("hidden", state.authMode !== "login");
    document.getElementById("registerForm").classList.toggle("hidden", state.authMode !== "register");
    document.getElementById("authTabLogin").classList.toggle("active", state.authMode === "login");
    document.getElementById("authTabRegister").classList.toggle("active", state.authMode === "register");
    showAuthError("");
  }
  function showAuth(mode) {
    closeSettings();
    setView("auth");
    renderTopActions();
    setAuthMode(mode || "login");
  }
  function switchPortalTab(tab) {
    state.portalTab = tab;
    document.getElementById("portalMine").classList.toggle("hidden", tab !== "mine");
    document.getElementById("portalDownloads").classList.toggle("hidden", tab !== "downloads");
    document.getElementById("portalPublic").classList.toggle("hidden", tab !== "public");
    updateSidebar();
  }
  function showPortal() {
    closeSettings();
    setView("portal");
    renderTopActions();
    switchPortalTab(state.portalTab);
  }
  function showPublicDownloads() {
    closeSettings();
    setView("portal");
    renderTopActions();
    switchPortalTab("downloads");
  }
  function showAdminView() {
    closeSettings();
    setView("admin");
    renderTopActions();
    updateSidebar();
    renderAdmin();
  }
  function renderSettingsBody() {
    var meta = state.meta || {};
    var name = meta.name || (state.me && (state.me.name || state.me.email)) || "账号";
    var email = meta.email || (state.me && state.me.email) || "";
    var html = '<div class="settings-account">' + avatarHtml({ name: name, email: email }, false, false) +
      '<div><div class="settings-account-name">' + esc(name) + '</div><div class="muted">' + esc(email) + "</div>" +
      '<div style="margin-top:4px">' + (state.isSuperAdmin ? '<span class="pill superadmin">超级管理员</span>' : state.isAdmin ? '<span class="pill admin">管理员</span>' : '<span class="pill">普通用户</span>') + "</div></div></div>";
    html += '<div class="settings-group-title">页面</div>';
    html += '<a class="settings-item" href="/">我的画布 <span>→</span></a>';
    if (state.isAdmin) {
      html += '<a class="settings-item admin-entry" href="/admin">管理后台 <span>→</span></a>';
    }
    html += '<div class="settings-group-title">服务器</div>';
    html += '<div class="muted" style="padding:4px 10px 10px">' + esc(state.serverName) + "</div>";
    html += '<div class="settings-group-title">账户</div>';
    html += '<button class="settings-item danger" id="settingsLogoutBtn" type="button">退出登录</button>';
    document.getElementById("settingsBody").innerHTML = html;
  }
  function openSettings() {
    renderSettingsBody();
    document.getElementById("settingsOverlay").classList.remove("hidden");
    var panel = document.getElementById("settingsPanel");
    panel.classList.add("open");
    panel.setAttribute("aria-hidden", "false");
  }
  function closeSettings() {
    document.getElementById("settingsOverlay").classList.add("hidden");
    var panel = document.getElementById("settingsPanel");
    if (panel) {
      panel.classList.remove("open");
      panel.setAttribute("aria-hidden", "true");
    }
    var body = document.getElementById("settingsBody");
    if (body) body.innerHTML = "";
  }
  async function requestSignIn(email, password) {
    var response = await fetch("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-device-id": deviceId() },
      body: JSON.stringify({ email: email, password: password })
    });
    var text = await response.text();
    var body = null;
    try { body = JSON.parse(text); } catch (e) { body = null; }
    var nextToken = (body && body.token) || response.headers.get("set-auth-token") || "";
    if (!response.ok || !nextToken) {
      throw new Error(body && body.message ? body.message : (text || ("HTTP " + response.status)));
    }
    return nextToken;
  }
  function enterAfterAuth() {
    if (publicDownloadsOnly || location.pathname === "/downloads") {
      publicDownloadsOnly = false;
      history.replaceState(null, "", "/");
    }
    if (initialRoute === "admin") {
      if (state.isAdmin) {
        initialRoute = "admin";
        showAdminView();
        loadAdminAll();
        return;
      }
      initialRoute = "portal";
      if (location.pathname === "/admin") history.replaceState(null, "", "/");
      showPortal();
      flash("当前账号没有管理员权限，已进入我的画布。", true);
      return;
    }
    if (location.pathname === "/register") history.replaceState(null, "", "/");
    initialRoute = "portal";
    showPortal();
  }
  async function handleLoginSubmit(event) {
    event.preventDefault();
    var email = document.getElementById("loginEmail").value.trim();
    var password = document.getElementById("loginPassword").value;
    showAuthError("");
    if (!email || !password) { showAuthError("请输入邮箱和密码"); return; }
    var button = document.getElementById("loginBtn");
    button.disabled = true;
    button.textContent = "登录中...";
    try {
      var nextToken = await requestSignIn(email, password);
      localStorage.setItem(TOKEN_KEY, nextToken);
      await refreshUser();
      document.getElementById("loginPassword").value = "";
      enterAfterAuth();
    } catch (error) {
      showAuthError("登录失败：" + (error.message || String(error)));
    } finally {
      button.disabled = false;
      button.textContent = "登录";
    }
  }
  async function handleRegisterSubmit(event) {
    event.preventDefault();
    var name = document.getElementById("registerName").value.trim();
    var email = document.getElementById("registerEmail").value.trim();
    var password = document.getElementById("registerPassword").value;
    showAuthError("");
    if (!name || !email || !password) { showAuthError("请填写昵称、邮箱和密码"); return; }
    if (password.length < 8) { showAuthError("密码至少需要 8 位"); return; }
    var button = document.getElementById("registerBtn");
    button.disabled = true;
    button.textContent = "注册中...";
    try {
      var response = await fetch("/api/auth/sign-up/email", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-device-id": deviceId() },
        body: JSON.stringify({ name: name, email: email, password: password })
      });
      var text = await response.text();
      var body = null;
      try { body = JSON.parse(text); } catch (e) { body = null; }
      if (!response.ok) {
        throw new Error(body && body.message ? body.message : (text || ("HTTP " + response.status)));
      }
      var nextToken = await requestSignIn(email, password);
      localStorage.setItem(TOKEN_KEY, nextToken);
      await refreshUser();
      document.getElementById("registerPassword").value = "";
      enterAfterAuth();
      loadPublic();
      flash("注册成功，已自动登录。");
    } catch (error) {
      showAuthError("注册失败：" + (error.message || String(error)));
    } finally {
      button.disabled = false;
      button.textContent = "注册并登录";
    }
  }
  function logout() {
    localStorage.removeItem(TOKEN_KEY);
    state.me = null;
    state.meta = null;
    state.isAdmin = false;
    state.isSuperAdmin = false;
    state.rooms = [];
    state.admin = { stats: null, rooms: [], users: [], releases: [], tab: "overview", loaded: false };
    closeSettings();
    showAuth("login");
    loadPublic();
    flash("已退出登录。");
  }
  async function loadAdminAll() {
    if (!state.isAdmin) return;
    showAdminError("");
    try {
      var results = await Promise.all([
        api("/api/admin/stats"),
        api("/api/admin/rooms"),
        api("/api/admin/users"),
        api("/api/admin/releases")
      ]);
      state.admin.stats = results[0];
      state.admin.rooms = results[1].rooms || [];
      state.admin.users = results[2].users || [];
      state.admin.releases = results[3].releases || [];
      state.admin.loaded = true;
      renderAdmin();
    } catch (error) {
      if (error.status === 401) {
        localStorage.removeItem(TOKEN_KEY);
        state.me = null;
        state.isAdmin = false;
        state.isSuperAdmin = false;
        showAuth("login");
        flash("登录已过期，请重新登录。", true);
        return;
      }
      if (error.status === 403) {
        state.isAdmin = false;
        state.isSuperAdmin = false;
        if (location.pathname === "/admin") history.replaceState(null, "", "/");
        showPortal();
        flash("当前账号没有管理员权限，已进入我的画布。", true);
        return;
      }
      showAdminError(error.message || String(error));
    }
  }
  async function loadAdminTab(tab) {
    if (!state.isAdmin) return;
    showAdminError("");
    try {
      if (tab === "rooms") {
        var roomsData = await api("/api/admin/rooms");
        state.admin.rooms = roomsData.rooms || [];
      } else if (tab === "users") {
        var usersData = await api("/api/admin/users");
        state.admin.users = usersData.users || [];
      } else if (tab === "releases") {
        var releasesData = await api("/api/admin/releases");
        state.admin.releases = releasesData.releases || [];
      } else {
        state.admin.stats = await api("/api/admin/stats");
      }
      state.admin.loaded = true;
      if (state.view === "admin" && state.admin.tab === tab) renderAdmin();
    } catch (error) {
      if (error.status === 401) {
        handleAuthExpired();
        flash("登录已过期，请重新登录。", true);
        return;
      }
      if (error.status === 403) {
        state.isAdmin = false;
        state.isSuperAdmin = false;
        if (location.pathname === "/admin") history.replaceState(null, "", "/");
        showPortal();
        flash("当前账号没有管理员权限，已进入我的画布。", true);
        return;
      }
      showAdminError(error.message || String(error));
    }
  }
  function renderAdminOverview() {
    var s = state.admin.stats && state.admin.stats.server ? state.admin.stats.server : {};
    function card(label, value) {
      return '<div class="stat-card"><div class="label">' + esc(label) + '</div><div class="value">' + esc(value) + "</div></div>";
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
    var activeRooms = (state.admin.stats && state.admin.stats.rooms ? state.admin.stats.rooms : []).filter(function (room) { return room.onlineCount > 0; });
    html += '<div class="card"><h3>正在同步的画布</h3>';
    if (activeRooms.length === 0) {
      html += '<p class="muted">当前没有在线协作的画布。</p>';
    } else {
      html += '<div class="table-wrap"><table><thead><tr><th>画布</th><th>房间号</th><th>房主</th><th>在线成员</th><th>版本</th><th>体积</th><th>更新时间</th></tr></thead><tbody>';
      activeRooms.forEach(function (room) {
        html += "<tr><td>" + esc(room.title) + "</td><td>" + esc(room.roomCode) + "</td><td>" + esc(room.ownerName || "—") +
          "</td><td>" + room.onlineCount + "</td><td>v" + room.version + "</td><td>" + formatSize(room.totalBytes) +
          "</td><td>" + formatTime(room.updatedAt) + "</td></tr>";
      });
      html += "</tbody></table></div>";
    }
    html += '</div><div class="card"><h3>流量说明</h3><p class="muted" style="margin:0">上行/下行统计包含 WebSocket 同步消息与 HTTP API 传输字节（含附件上传/下载），按最近 10 秒滑动平均计算每秒速率。</p></div>';
    document.getElementById("adminContent").innerHTML = html;
  }
  function renderAdminRooms() {
    var rooms = state.admin.stats && state.admin.stats.rooms ? state.admin.stats.rooms : state.admin.rooms;
    var html = '<div class="card"><div class="table-wrap"><table><thead><tr><th>画布</th><th>房间号 / 邀请码</th><th>房主</th><th>状态</th><th>成员 / 在线</th><th>体积</th><th>编辑申请</th><th>操作</th></tr></thead><tbody>';
    if (rooms.length === 0) html += '<tr><td colspan="8" class="muted">暂无画布</td></tr>';
    rooms.forEach(function (room) {
      var membersHtml = (room.members || []).map(function (member) {
        return '<span class="pill">' + esc(member.name || member.email) + " · " + esc(roleLabel(member.role)) + "</span>";
      }).join("");
      var presencesHtml = (room.presences || []).map(function (presence) {
        return '<span class="pill ok">' + esc(presence.name || presence.email) + " · " + esc(roleLabel(presence.role)) + "</span>";
      }).join("");
      var requests = (room.editRequests || []).filter(function (request) { return request.status === "pending"; });
      html += '<tr><td><div class="cell-stack">' +
        '<strong class="admin-room-title">' + esc(room.title) + "</strong>" +
        (room.description ? '<span class="cell-muted">' + esc(room.description) + "</span>" : "") +
        '<div class="pill-row">' +
        '<span class="pill">' + (room.listed ? "公开" : "不公开") + "</span>" +
        '<span class="pill">' + (room.inviteRequired ? "需邀请码" : "免邀请码") + "</span>" +
        (room.requiresPassword ? '<span class="pill warn">有密码</span>' : "") +
        '<span class="pill">' + esc(policyLabel(room.editPolicy)) + "</span></div></div></td>" +
        '<td><div class="cell-stack"><span class="cell-line">' + esc(room.roomCode) + '</span><span class="cell-muted">邀请码：' + esc(room.inviteCode || "—") + "</span></div></td>" +
        '<td><div class="cell-stack"><span class="cell-line">' + esc(room.ownerName || "—") +
        (!room.ownerName ? '<span class="pill warn">可能无主</span>' : "") +
        '</span><span class="cell-muted cell-ellipsis" title="' + esc(room.ownerId || "") + '">' + esc(room.ownerId || "") + "</span></div></td>" +
        '<td><div class="cell-stack"><span class="cell-line">v' + room.version + '</span><span class="cell-muted">更新：' + formatTime(room.updatedAt) + "</span></div></td>" +
        '<td><div class="cell-stack">' +
        '<div class="cell-line">成员 ' + (room.members || []).length + "：</div>" +
        (membersHtml ? '<div class="pill-row">' + membersHtml + "</div>" : '<span class="cell-muted">无</span>') +
        '<div class="cell-line">在线 ' + room.onlineCount + "：</div>" +
        (presencesHtml ? '<div class="pill-row">' + presencesHtml + "</div>" : '<span class="cell-muted">无</span>') +
        "</div></td>" +
        '<td><div class="cell-stack"><span class="cell-line">总计 ' + formatSize(room.totalBytes) + '</span><span class="cell-muted">画布 ' + formatSize(room.stageBytes) + " / 附件 " + formatSize(room.attachmentBytes) + "</span></div></td>" +
        '<td><div class="cell-stack">' + (requests.length === 0 ? '<span class="cell-muted">无</span>' : requests.map(function (request) {
          return '<div class="cell-line">' + esc(request.name || request.email) + (request.message ? "：" + esc(request.message) : "") + "</div>";
        }).join("")) + "</div></td>" +
        '<td><div class="actions" style="margin-top:0">' +
        '<button class="small" data-action="transfer-owner" data-room-id="' + esc(room.roomId) + '" data-title="' + esc(room.title) + '">转移房主</button>' +
        '<button class="small danger" data-action="delete-room" data-room-id="' + esc(room.roomId) + '" data-title="' + esc(room.title) + '">删除画布</button>' +
        "</div></td></tr>";
    });
    html += "</tbody></table></div></div>";
    document.getElementById("adminContent").innerHTML = html;
  }
  function renderAdminUsers() {
    var viewerIsSuper = Boolean(state.meta && state.meta.role === "superadmin");
    var html = '<div class="card"><div class="table-wrap"><table><thead><tr><th>用户</th><th>角色 / 类型</th><th>状态</th><th>名下画布</th><th>操作</th></tr></thead><tbody>';
    if (state.admin.users.length === 0) html += '<tr><td colspan="5" class="muted">暂无用户</td></tr>';
    state.admin.users.forEach(function (user) {
      var roomsHtml = (user.rooms || []).length === 0 ? '<span class="muted">无</span>' : (user.rooms || []).map(function (room) {
        return "<div>" + esc(room.title) + "（" + esc(room.roomCode) + "）· " + formatSize(room.totalBytes) + (room.listed ? " · 公开" : "") + "</div>";
      }).join("");
      var rolePill = user.role === "superadmin" ? '<span class="pill superadmin">超级管理员</span>' :
        user.role === "admin" ? '<span class="pill admin">管理员</span>' : '<span class="pill">普通用户</span>';
      var manageable = viewerIsSuper ? user.role !== "superadmin" : user.role === "user";
      var canChangeRole = viewerIsSuper && user.role !== "superadmin";
      var actions = "";
      if (manageable) {
        actions += user.localAccount
          ? '<button class="small" data-action="reset-password" data-user-id="' + esc(user.userId) + '">重置密码</button>'
          : '<span class="muted">官方账号请在官方平台重置</span><br />';
        actions += '<button class="small" data-action="toggle-disabled" data-user-id="' + esc(user.userId) + '" data-disabled="' + (user.disabled ? "1" : "0") + '">' + (user.disabled ? "启用" : "禁用") + "</button>";
        actions += '<button class="small" data-action="rename-user" data-user-id="' + esc(user.userId) + '" data-name="' + esc(user.name || "") + '">改名</button>';
      }
      if (canChangeRole) {
        actions += '<button class="small" data-action="toggle-role" data-user-id="' + esc(user.userId) + '" data-role="' + esc(user.role) + '">' + (user.role === "admin" ? "降为普通用户" : "设为管理员") + "</button>";
      } else if (user.role === "superadmin") {
        actions += '<span class="muted">超级管理员不可降级</span>';
      } else if (!viewerIsSuper && user.role === "admin") {
        actions += '<span class="muted">仅超级管理员可调整角色</span>';
      }
      if (!actions) actions = '<span class="muted">无权限操作</span>';
      html += "<tr><td><strong>" + esc(user.name || "—") + "</strong><br />" + esc(user.email) +
        '<br /><span class="muted">' + esc(user.userId) + "</span></td>" +
        "<td>" + rolePill + '<span class="pill">' + (user.provider === "local" ? "本地账号" : "官方账号") + "</span></td>" +
        "<td>" + (user.disabled ? '<span class="pill warn">已禁用</span>' : '<span class="pill ok">正常</span>') +
        '<br /><span class="muted">注册：' + formatTime(user.createdAt) + "</span></td>" +
        "<td>" + user.roomCount + " 个 · " + formatSize(user.totalBytes) + "<br />" + roomsHtml + "</td>" +
        '<td><div class="actions" style="margin-top:0">' + actions + "</div></td></tr>";
    });
    html += "</tbody></table></div></div>";
    document.getElementById("adminContent").innerHTML = html;
  }
  function renderAdminReleases() {
    var html = '<div class="card" style="margin-bottom:12px"><strong>上传安装包</strong><br /><br />' +
      '<div><input id="releaseFile" type="file" /></div>' +
      '<div class="field" style="margin-top:10px"><label>版本号</label>' +
      '<input id="releaseVersion" type="text" maxlength="65" placeholder="例如 4.3.8 或 4.3.8-rem8，留空则尝试从文件名识别" /></div>' +
      '<div class="field" style="margin-top:10px"><label>更新说明（给普通用户阅读）</label>' +
      '<textarea id="releaseNotes" maxlength="4000" placeholder="用通俗的话说明这次更新带来了什么，例如：新增桌面端 MCP 工具支持；修复打开失效最近文件时提示异常的问题。"></textarea></div>' +
      '<button id="uploadReleaseBtn" class="primary" type="button">上传</button>' +
      '<div class="muted" style="margin-top:6px">上传新版本不会清除旧版本记录；旧安装包可点击「删除安装包」释放空间，版本记录和更新说明会继续保留在下载页面。显式填写的版本号优先于文件名识别结果，建议文件名也包含版本号，如 ProjectGraph_1.2.3_x64-setup.exe</div></div>';
    html += '<div class="card"><div class="table-wrap"><table><thead><tr><th>版本文件</th><th>版本</th><th>状态</th><th>更新说明</th><th>时间</th><th>操作</th></tr></thead><tbody>';
    if (state.admin.releases.length === 0) html += '<tr><td colspan="6" class="muted">暂无安装包</td></tr>';
    state.admin.releases.forEach(function (release) {
      var available = release.available !== false;
      var notes = typeof release.notes === "string" ? release.notes.trim() : "";
      var version = typeof release.version === "string" ? release.version.trim() : "";
      var versionHtml = version ? '<span class="pill">v' + esc(version) + "</span>" : '<span class="muted">未设置</span>';
      var notesHtml = notes ? '<div class="release-notes">' + esc(notes) + "</div>" : '<span class="muted">暂无说明</span>';
      var statusHtml = available ? '<span class="pill ok">可下载</span>' : '<span class="pill warn">安装包已删除</span>';
      var timeHtml = formatTime(release.updatedAt);
      if (!available && release.removedAt) timeHtml += '<br /><span class="muted">移除于 ' + formatTime(release.removedAt) + "</span>";
      var actions = "";
      if (available) {
        actions += '<a href="/downloads/' + encodeURIComponent(release.name) + '" target="_blank" rel="noopener"><button class="small" type="button">下载</button></a>' +
          '<button class="small" data-action="copy-link" data-name="' + esc(release.name) + '">复制链接</button>';
      }
      actions += '<button class="small" data-action="edit-release-version" data-name="' + esc(release.name) + '">编辑版本</button>';
      actions += '<button class="small" data-action="edit-release-notes" data-name="' + esc(release.name) + '">编辑说明</button>';
      if (available) {
        actions += '<button class="small danger" data-action="delete-release" data-name="' + esc(release.name) + '">删除安装包</button>';
      }
      actions += '<button class="small danger" data-action="delete-release-record" data-name="' + esc(release.name) + '">删除记录</button>';
      html += "<tr><td><strong>" + esc(release.name) + '</strong><br /><span class="muted">' + formatSize(release.size) + "</span></td>" +
        "<td>" + versionHtml + "</td><td>" + statusHtml + "</td><td>" + notesHtml + "</td><td>" + timeHtml + '</td><td><div class="actions" style="margin-top:0">' + actions + "</div></td></tr>";
    });
    html += "</tbody></table></div></div>";
    document.getElementById("adminContent").innerHTML = html;
    var uploadBtn = document.getElementById("uploadReleaseBtn");
    if (uploadBtn) {
      uploadBtn.addEventListener("click", async function () {
        var input = document.getElementById("releaseFile");
        if (!input.files || input.files.length === 0) { alert("请选择文件"); return; }
        var notesInput = document.getElementById("releaseNotes");
        var notes = notesInput ? notesInput.value.trim() : "";
        var versionInput = document.getElementById("releaseVersion");
        var version = versionInput ? versionInput.value.trim() : "";
        var file = input.files[0];
        uploadBtn.disabled = true;
        uploadBtn.textContent = "上传中...";
        showAdminError("");
        try {
          var url = "/api/admin/releases/" + encodeURIComponent(file.name);
          var params = [];
          if (notes) params.push("notes=" + encodeURIComponent(notes));
          if (version) params.push("version=" + encodeURIComponent(version));
          if (params.length > 0) url += "?" + params.join("&");
          await api(url, {
            method: "PUT",
            headers: { "Content-Type": "application/octet-stream" },
            body: file
          });
          await loadAdminAll();
          alert("上传成功");
        } catch (error) {
          showAdminError(error.message || String(error));
        } finally {
          uploadBtn.disabled = false;
          uploadBtn.textContent = "上传";
        }
      });
    }
  }
  function renderAdmin() {
    if (!state.isAdmin) return;
    var meta = state.meta || {};
    var label = (meta.name || (state.me && state.me.name) || "") + " <" + (meta.email || (state.me && state.me.email) || "") + "> · " + roleLabel(meta.role || "user");
    setText("whoami", label);
    updateSidebar();
    if (state.admin.tab === "rooms") renderAdminRooms();
    else if (state.admin.tab === "users") renderAdminUsers();
    else if (state.admin.tab === "releases") renderAdminReleases();
    else renderAdminOverview();
  }
  function handleAuthExpired() {
    localStorage.removeItem(TOKEN_KEY);
    state.me = null;
    state.isAdmin = false;
    state.isSuperAdmin = false;
    showAuth("login");
    flash("登录已过期，请重新登录。", true);
  }
  document.getElementById("adminContent").addEventListener("click", async function (event) {
    var target = event.target;
    if (!target || !target.getAttribute) return;
    var action = target.getAttribute("data-action");
    if (!action) return;
    showAdminError("");
    try {
      if (action === "delete-room") {
        var roomId = target.getAttribute("data-room-id");
        var title = target.getAttribute("data-title");
        if (!confirm("确定删除画布「" + title + "」吗？该操作不可恢复，将清理房间数据、聊天、附件与备份。")) return;
        await api("/api/admin/rooms/" + encodeURIComponent(roomId), { method: "DELETE" });
        await loadAdminAll();
      } else if (action === "transfer-owner") {
        var transferRoomId = target.getAttribute("data-room-id");
        var transferTitle = target.getAttribute("data-title");
        var candidates = (state.admin.users || []).map(function (u) {
          return (u.name || u.email) + " (" + u.email + ") [" + u.userId + "]";
        }).join("\\n");
        var input = prompt("将画布「" + transferTitle + "」转移给用户：\\n请输入 userId 或邮箱。\\n\\n可选用户：\\n" + candidates, "");
        if (!input) return;
        var query = String(input).trim().toLowerCase();
        var matched = (state.admin.users || []).find(function (u) {
          return u.userId === input.trim() || String(u.email || "").toLowerCase() === query;
        });
        var targetUserId = matched ? matched.userId : input.trim();
        await api("/api/admin/rooms/" + encodeURIComponent(transferRoomId) + "/owner", {
          method: "POST",
          body: { userId: targetUserId }
        });
        await loadAdminAll();
        alert("房主已转移。");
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
        await loadAdminAll();
      } else if (action === "toggle-disabled") {
        var uid = target.getAttribute("data-user-id");
        var isDisabled = target.getAttribute("data-disabled") === "1";
        if (!confirm(isDisabled ? "确定启用该账号吗？" : "确定禁用该账号吗？禁用后其会话会立即失效。")) return;
        await api("/api/admin/users/" + encodeURIComponent(uid), { method: "PATCH", body: { disabled: !isDisabled } });
        await loadAdminAll();
      } else if (action === "toggle-role") {
        var uid2 = target.getAttribute("data-user-id");
        var role = target.getAttribute("data-role");
        var nextRole = role === "admin" ? "user" : "admin";
        if (!confirm("确定将该用户角色修改为「" + (nextRole === "admin" ? "管理员" : "普通用户") + "」吗？")) return;
        await api("/api/admin/users/" + encodeURIComponent(uid2), { method: "PATCH", body: { role: nextRole } });
        await loadAdminAll();
      } else if (action === "rename-user") {
        var uid3 = target.getAttribute("data-user-id");
        var currentName = target.getAttribute("data-name") || "";
        var newName = prompt("输入新的昵称：", currentName);
        if (newName === null) return;
        await api("/api/admin/users/" + encodeURIComponent(uid3), { method: "PATCH", body: { name: newName } });
        await loadAdminAll();
      } else if (action === "copy-link") {
        var name = target.getAttribute("data-name");
        var link = location.origin + "/downloads/" + encodeURIComponent(name);
        if (navigator.clipboard) await navigator.clipboard.writeText(link);
        alert("已复制下载链接：\\n" + link);
      } else if (action === "edit-release-version") {
        var versionReleaseName = target.getAttribute("data-name");
        var versionRelease = state.admin.releases.find(function (item) { return item.name === versionReleaseName; });
        var currentVersion = versionRelease && versionRelease.version ? versionRelease.version : "";
        var nextVersion = prompt("输入版本号（留空清除显式版本，尝试从文件名识别）：", currentVersion);
        if (nextVersion === null) return;
        var trimmedVersion = nextVersion.trim();
        await api("/api/admin/releases/" + encodeURIComponent(versionReleaseName), { method: "PATCH", body: { version: trimmedVersion || null } });
        await loadAdminAll();
      } else if (action === "edit-release-notes") {
        var releaseName = target.getAttribute("data-name");
        var existingRelease = state.admin.releases.find(function (item) { return item.name === releaseName; });
        var currentNotes = existingRelease && existingRelease.notes ? existingRelease.notes : "";
        var nextNotes = prompt("更新说明（给普通用户阅读，可填写新增与修复内容）：", currentNotes);
        if (nextNotes === null) return;
        await api("/api/admin/releases/" + encodeURIComponent(releaseName), { method: "PATCH", body: { notes: nextNotes } });
        await loadAdminAll();
      } else if (action === "delete-release") {
        var releaseName = target.getAttribute("data-name");
        if (!confirm("确定删除安装包「" + releaseName + "」吗？版本记录和更新说明会继续保留在页面中。")) return;
        await api("/api/admin/releases/" + encodeURIComponent(releaseName), { method: "DELETE" });
        await loadAdminAll();
      } else if (action === "delete-release-record") {
        var recordName = target.getAttribute("data-name");
        if (!confirm("确定永久删除版本记录「" + recordName + "」吗？对应的安装包文件（如有）也会一起删除。")) return;
        await api("/api/admin/releases/" + encodeURIComponent(recordName) + "/record", { method: "DELETE" });
        await loadAdminAll();
      }
    } catch (error) {
      if (error.status === 401) { handleAuthExpired(); return; }
      showAdminError(error.message || String(error));
    }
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
        loadPublic();
      } else if (action === "delete-room") {
        var title = target.getAttribute("data-title");
        if (!confirm("确定删除画布「" + title + "」吗？该操作不可恢复，将同时清理聊天、附件与服务器备份。")) return;
        await api("/api/user/rooms/" + encodeURIComponent(roomId), { method: "DELETE" });
        await refreshUser();
      }
    } catch (error) {
      if (error.status === 401) { handleAuthExpired(); return; }
      showError(error.message || String(error));
    }
  });
  document.getElementById("topActions").addEventListener("click", function (event) {
    var target = event.target;
    if (!target || !target.getAttribute) return;
    var id = target.id || (target.parentElement && target.parentElement.id) || "";
    if (id === "topSettingsBtn") {
      openSettings();
    } else if (id === "topLoginBtn") {
      showAuth("login");
    } else if (id === "topRegisterBtn") {
      showAuth("register");
    }
  });
  document.getElementById("authTabLogin").addEventListener("click", function () { setAuthMode("login"); });
  document.getElementById("authTabRegister").addEventListener("click", function () { setAuthMode("register"); });
  document.getElementById("loginForm").addEventListener("submit", handleLoginSubmit);
  document.getElementById("registerForm").addEventListener("submit", handleRegisterSubmit);
  document.getElementById("settingsCloseBtn").addEventListener("click", closeSettings);
  document.getElementById("settingsOverlay").addEventListener("click", closeSettings);
  document.getElementById("settingsBody").addEventListener("click", function (event) {
    var target = event.target;
    if (target && target.id === "settingsLogoutBtn") logout();
  });
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") closeSettings();
  });
  document.querySelectorAll("[data-portal-tab]").forEach(function (button) {
    button.addEventListener("click", function () {
      var tab = button.getAttribute("data-portal-tab");
      switchPortalTab(tab);
      void refreshPortalTab(tab);
    });
  });
  document.querySelectorAll("[data-admin-tab]").forEach(function (button) {
    button.addEventListener("click", function () {
      var tab = button.getAttribute("data-admin-tab");
      state.admin.tab = tab;
      updateSidebar();
      document.getElementById("adminContent").innerHTML = '<div class="card muted">加载中...</div>';
      void loadAdminTab(tab);
    });
  });
  document.getElementById("refreshBtn").addEventListener("click", async function () {
    showError("");
    try {
      await refreshUser();
      loadPublic();
    } catch (error) {
      if (error.status === 401) { handleAuthExpired(); return; }
      showError(error.message || String(error));
    }
  });
  document.getElementById("adminRefreshBtn").addEventListener("click", function () { loadAdminAll(); });
  document.getElementById("quickConnectCopy").addEventListener("click", function () {
    var url = document.getElementById("quickConnectUrl").textContent || "";
    if (!navigator.clipboard || !navigator.clipboard.writeText) {
      flash("当前浏览器不支持自动复制，请手动选择地址复制。", true);
      return;
    }
    navigator.clipboard.writeText(url).then(function () {
      flash("已复制服务器地址：" + url);
    }).catch(function () {
      flash("复制失败，请手动选择地址复制。", true);
    });
  });
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) refreshAdminStatsSilently();
  });

  (async function init() {
    renderTopActions();
    await loadPublic();
    if (publicDownloadsOnly && !token()) {
      showPublicDownloads();
    } else if (token()) {
      try {
        await refreshUser();
        enterAfterAuth();
      } catch (error) {
        if (error.status === 401) localStorage.removeItem(TOKEN_KEY);
        showAuth(initialRoute === "register" ? "register" : "login");
        if (error.status !== 401) showAuthError(error.message || String(error));
      }
    } else {
      showAuth(state.authMode);
    }
    setInterval(refreshRoomsSilently, 15000);
    setInterval(refreshAdminStatsSilently, ADMIN_STATS_REFRESH_MS);
  })();










})();

</script>
</body>
</html>`;
