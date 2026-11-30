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

  return groups ? `<div class="launcher-groups">${groups}</div>` : '<p class="launcher-empty">暂无可见的工具。可以添加工具，或在管理入口中恢复隐藏的工具。</p>';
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
    <div class="launcher-heading">
      <h1>我的工具</h1>
      <div class="launcher-actions">
        <button class="button" type="button" data-action="manage-tools">管理入口</button>
        <button class="button primary" type="button" data-action="add-tool">${workspaceIcon('<path d="M12 5v14M5 12h14"/>')}添加工具</button>
      </div>
    </div>
    <div id="launcher-tools">${renderToolGroups()}</div>
  </div>
  <footer class="launcher-footer launcher-width">Personal Workspace</footer>`;
}

function showToolDialog(title, content) {
  dialog.innerHTML = `<div class="dialog-form launcher-dialog">
    <header class="dialog-header"><h2 id="dialog-title">${title}</h2><button class="dialog-close" type="button" data-action="close-dialog" aria-label="关闭">×</button></header>
    ${content}<p class="launcher-error" role="alert"></p>
  </div>`;
  if (!dialog.open) dialog.showModal();
  (dialog.querySelector("#field-name") ?? dialog.querySelector(".dialog-close")).focus();
}

function openToolManager() {
  const items = registeredTools().map((tool) => `<li>
    <div><strong>${escapeHtml(tool.name)}</strong><span>${escapeHtml(tool.category)}${tool.hidden ? " · 已隐藏" : ""}</span></div>
    <button class="button" type="button" data-action="edit-tool" data-id="${escapeHtml(tool.id)}" aria-label="编辑 ${escapeHtml(tool.name)}">编辑</button>
    <button class="button danger" type="button" data-action="remove-tool" data-id="${escapeHtml(tool.id)}" aria-label="删除 ${escapeHtml(tool.name)} 的入口">删除</button>
  </li>`).join("");
  showToolDialog("管理入口", `<p class="launcher-note">入口设置保存在此浏览器。同一分类内按排序值从小到大显示。</p>${items ? `<ul class="launcher-tool-list">${items}</ul>` : "<p>还没有工具。</p>"}`);
}

function openToolForm(toolId) {
  const tools = registeredTools();
  const tool = tools.find((entry) => entry.id === toolId);
  const order = tool?.order ?? Math.max(0, ...tools.map((entry) => entry.order)) + 10;
  showToolDialog(tool ? "编辑工具" : "添加工具", `<form id="tool-entry-form" data-id="${escapeHtml(tool?.id)}">
    <div class="form-grid">
      ${field("名称", "name", tool?.name, { required: true })}
      ${field("分类", "category", tool?.category, { required: true, placeholder: "例如：工作、创作" })}
      ${field("功能介绍", "description", tool?.description, { required: true, full: true })}
      ${field("访问路径", "path", tool?.path, { required: true, full: true, placeholder: "#/overview 或 https://example.com/" })}
      ${field("图标", "icon", tool?.icon ?? "grid", { type: "select", choices: Object.entries(toolIcons).map(([key, [label]]) => [key, label]) })}
      ${field("排序", "order", order, { type: "number", required: true })}
    </div>
    <label class="launcher-hide"><input type="checkbox" name="hidden" ${tool?.hidden ? "checked" : ""}> 在工作台隐藏入口</label>
    <div class="dialog-actions"><button class="button" type="button" data-action="${tool ? "manage-tools" : "close-dialog"}">取消</button><button class="button primary" type="submit">保存</button></div>
  </form>`);
}

function writeToolChange(toolId, tool) {
  try {
    const changes = new Map(readToolChanges());
    if (tool === null && !workspaceTools.some((entry) => entry.id === toolId)) changes.delete(toolId);
    else changes.set(toolId, tool);
    localStorage.setItem(toolStorageKey(), JSON.stringify(Object.fromEntries(changes)));
  } catch {
    dialog.querySelector(".launcher-error").textContent = "无法保存入口设置，请检查浏览器存储。";
    return false;
  }
  app.querySelector("#launcher-tools").innerHTML = renderToolGroups();
  return true;
}

function saveToolEntry(event) {
  event.preventDefault();
  const form = event.target;
  const values = new FormData(form);
  const tool = Object.fromEntries(["name", "category", "description", "path", "icon"].map((key) => [key, String(values.get(key) ?? "").trim()]));
  tool.order = Number(values.get("order"));
  tool.hidden = values.has("hidden");
  const error = dialog.querySelector(".launcher-error");
  if (!tool.name || !tool.category || !tool.description || !Number.isSafeInteger(tool.order)) {
    error.textContent = "请输入名称、分类、功能介绍和整数排序值。";
  } else if (!toolHref(tool.path)) {
    error.textContent = "请输入站内路径或 HTTP、HTTPS 链接。";
    form.elements.path.focus();
  } else if (writeToolChange(form.dataset.id || id(), tool)) {
    if (form.dataset.id) openToolManager();
    else dialog.close();
  }
}

function removeToolEntry(toolId) {
  const tool = registeredTools().find((entry) => entry.id === toolId);
  if (tool && confirm(`从工作台删除「${tool.name}」的入口？工具内的数据会保留。`) && writeToolChange(toolId, null)) {
    openToolManager();
  }
}
