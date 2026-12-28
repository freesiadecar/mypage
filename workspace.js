const workspaceTools = [
  {
    id: "project-compass",
    name: "项目罗盘",
    description: "跟进项目进度，整理需求、问题、技术资料和相关文档。",
    category: "工作",
    icon: "compass",
    path: "#/overview",
    order: 10
  },
  {
    id: "workspace-notebook",
    name: "记事本",
    description: "随手记下想法、待办和生活点滴。",
    category: "日常",
    icon: "notebook",
    path: "#/notes",
    order: 30
  },
  {
    id: "game-creation-library",
    name: "游戏创作资料站",
    description: "收集游戏灵感，整理世界观、角色、装备、玩法和开发资料。",
    category: "创作",
    icon: "book",
    path: "#/games",
    order: 20
  }
];

const toolIcons = {
  notebook: ["记事本", '<rect x="5" y="4" width="15" height="17" rx="2"/><path d="M3 8h4m-4 5h4m-4 4h4m4-8h5m-5 4h4"/>'],
  compass: ["罗盘", '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/>'],
  book: ["书本", '<path d="M5 4h12.5A1.5 1.5 0 0 1 19 5.5V20H7.5A2.5 2.5 0 0 1 5 17.5zM5 17.5A2.5 2.5 0 0 1 7.5 15H19M9 8h6m-6 3h4"/>'],
  grid: ["方格", '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>'],
  link: ["链接", '<path d="m10 14 4-4m-6.5 2.5-1 1a3.5 3.5 0 0 0 5 5l2-2a3.5 3.5 0 0 0 0-5m3 0 1-1a3.5 3.5 0 0 0-5-5l-2 2a3.5 3.5 0 0 0 0 5"/>']
};

function workspaceIcon(markup) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${markup}</svg>`;
}

function toolHref(path) {
  if (typeof path !== "string" || !path.trim()) return null;
  if (path.startsWith("#")) return path;
  try {
    const url = new URL(path, location.href);
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function toolStorageKey() {
  return `mypage.tool-entries.v1.${currentUser?.id ?? ""}`;
}

function readToolChanges() {
  return Object.entries(JSON.parse(localStorage.getItem(toolStorageKey()) ?? "{}"));
}

function registeredTools() {
  const tools = new Map(workspaceTools.map((tool) => [tool.id, tool]));
  try {
    for (const [toolId, tool] of readToolChanges()) {
      if (tool === null) tools.delete(toolId);
      else if (toolHref(tool?.path)) tools.set(toolId, { ...tool, id: toolId });
    }
  } catch {
    // Built-in entries remain available when browser storage cannot be read.
  }
  return [...tools.values()].sort((first, second) => first.order - second.order);
}

const workspaceThemeKey = "mypage.workspace-theme";
try {
  const theme = localStorage.getItem(workspaceThemeKey);
  if (theme === "light" || theme === "dark") document.body.dataset.workspaceTheme = theme;
} catch {
  // Use the system theme when browser storage is unavailable.
}

function toggleWorkspaceTheme(button) {
  const current = getComputedStyle(button).colorScheme;
  const dark = current === "dark" || (current === "light dark" && matchMedia("(prefers-color-scheme: dark)").matches);
  const theme = dark ? "light" : "dark";
  document.body.dataset.workspaceTheme = theme;
  try {
    localStorage.setItem(workspaceThemeKey, theme);
  } catch {
    showToast("主题已切换，浏览器无法保存偏好。");
  }
}

function renderToolGroups() {
  const categories = new Map();
  for (const tool of registeredTools()) {
    const href = toolHref(tool.path);
    if (tool.hidden || !href) continue;
    if (!categories.has(tool.category)) categories.set(tool.category, []);
    categories.get(tool.category).push({ ...tool, href });
  }
  const groups = [...categories].map(([category, tools]) => `
    <section class="launcher-group">
      <h2>${escapeHtml(category)}</h2>
      <div class="home-grid">${tools.map((tool) => `
        <a class="home-card" href="${escapeHtml(tool.href)}">
          <span class="home-card-icon" data-icon="${escapeHtml(tool.icon)}">${workspaceIcon(Object.hasOwn(toolIcons, tool.icon) ? toolIcons[tool.icon][1] : toolIcons.grid[1])}</span>
          <strong>${escapeHtml(tool.name)}</strong>
          <span class="home-card-description">${escapeHtml(tool.description)}</span>
        </a>`).join("")}</div>
    </section>`).join("");

  return groups ? `<div class="launcher-groups">${groups}</div>` : '<p class="launcher-empty">暂无可见的工具。</p>';
}

function renderHome() {
  return `<header class="launcher-header">
    <div class="launcher-width">
      <div class="launcher-brand"><span class="launcher-mark">${workspaceIcon(toolIcons.grid[1])}</span><strong>个人工作台</strong></div>
      <div class="launcher-actions">
        <button class="button launcher-theme" type="button" data-action="toggle-workspace-theme" aria-label="切换浅色或深色模式" title="切换浅色或深色模式">${workspaceIcon('<path d="M20 15.2A8.4 8.4 0 0 1 8.8 4 8.4 8.4 0 1 0 20 15.2Z"/>')}</button>
        <button class="button" type="button" data-action="sign-out">退出登录</button>
      </div>
    </div>
  </header>
  <div class="launcher-body launcher-width">
    <h1 class="launcher-heading">我的工具</h1>
    ${renderToolGroups()}
  </div>
  <footer class="launcher-footer launcher-width">Personal Workspace</footer>`;
}
