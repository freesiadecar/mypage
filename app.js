const LEGACY_STORAGE_KEY = "mypage.workspace.v1";
const WORKSPACE_TABLE = "mypage_workspaces";
const SUPABASE_CONFIG = window.MYPAGE_SUPABASE_CONFIG ?? {};
const supabaseClient = window.supabase?.createClient && SUPABASE_CONFIG.url && SUPABASE_CONFIG.publishableKey
  ? window.supabase.createClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.publishableKey)
  : null;
let toastTimer;
let gameQuery = "";
let taskTab = "pending";
let gameStatusFilter = "all";
let articleQuery = "";
let articleCategory = "all";
let articleStatus = "all";
let articleRoute = "";
const ARTICLE_STATUSES = ["草稿", "完善中", "验证中", "已定稿"];
const ARTICLE_CATEGORY_GROUPS = [
  ["游戏开发", ["system", "tech"]],
  ["世界设定", ["world", "character", "place", "faction", "item", "equipment", "story", "inspiration"]]
];
const ARTICLE_VIEWS = { overview: "项目概览", all: "全部条目", favorites: "我的收藏", timeline: "故事时间线" };
const DEFAULT_GAME_PROJECT_ID = "untitled";
let currentUser = null;
let cloudReady = false;
let loadingUserId = null;
let authRun = 0;
let saveQueue = Promise.resolve();
let workspaceVersion = null;

function emptyData() {
  return {
    projects: [], tasks: [], notes: [], games: [], gameProjects: [{ id: DEFAULT_GAME_PROJECT_ID, name: "untitled" }],
    articles: [], articleTrash: [], articleCategories: [
      ["world", "世界观"], ["character", "角色档案"], ["place", "地点与地图"], ["faction", "组织与势力"],
      ["item", "物品"], ["equipment", "装备"], ["story", "剧情与任务"], ["system", "玩法设计"],
      ["tech", "技术开发"], ["inspiration", "灵感与参考"]
    ].map(([id, name]) => ({ id, name })), articleSettings: {}
  };
}

function normalizeArticle(article, deleted = false) {
  if (!article || typeof article !== "object") return null;
  const title = String(article.title ?? "").trim();
  if (!title) return null;
  return {
    id: String(article.id || id()),
    title,
    gameProjectId: String(article.gameProjectId || DEFAULT_GAME_PROJECT_ID),
    category: String(article.category ?? "inspiration"),
    status: String(article.status ?? "草稿"),
    summary: String(article.summary ?? ""),
    content: String(article.content ?? ""),
    tags: Array.isArray(article.tags) ? article.tags.map(String) : [],
    relations: Array.isArray(article.relations) ? article.relations.map(String) : [],
    favorite: Boolean(article.favorite),
    example: Boolean(article.example),
    year: String(article.year ?? ""),
    createdAt: String(article.createdAt ?? ""),
    updatedAt: String(article.updatedAt ?? ""),
    ...(deleted ? { deletedAt: String(article.deletedAt ?? "") } : {})
  };
}

function normalizeWorkspace(value) {
  if (typeof value === "string") value = JSON.parse(value);
  if (value?.data !== undefined) value = typeof value.data === "string" ? JSON.parse(value.data) : value.data;
  if (value?.format === "jieshu-site-json-export") {
    if (!Array.isArray(value.entries) || !Array.isArray(value.trash)) throw new Error("界书导出文件缺少 entries 或 trash 数据。");
    const defaults = emptyData();
    return {
      ...defaults,
      articles: value.entries.map((article) => normalizeArticle(article)).filter(Boolean),
      articleTrash: value.trash.map((article) => normalizeArticle(article, true)).filter(Boolean),
      articleCategories: Array.isArray(value.structure?.categories) ? value.structure.categories.filter((category) => category?.id && category?.name).map((category) => ({
        id: String(category.id), name: String(category.name), description: String(category.description ?? ""),
        icon: String(category.icon ?? ""), color: String(category.color ?? ""), template: String(category.template ?? "")
      })) : defaults.articleCategories,
      articleSettings: value.settings && typeof value.settings === "object" ? {
        projectName: String(value.settings.projectName ?? ""), subtitle: String(value.settings.subtitle ?? ""), note: String(value.settings.note ?? "")
      } : {}
    };
  }
  if (!value || !Array.isArray(value.projects) || !Array.isArray(value.tasks)) throw new Error("数据文件必须包含 projects 和 tasks 数组。");
  const projects = value.projects.map((project) => ({
    id: String(project.id || id()),
    name: String(project.name ?? "").trim(),
    description: String(project.description ?? ""),
    due: String(project.due ?? ""),
    color: escapeColor(project.color),
    meetings: Array.isArray(project.meetings) ? project.meetings.map((meeting) => ({
      id: String(meeting.id || id()),
      title: String(meeting.title ?? ""),
      date: String(meeting.date ?? ""),
      notes: String(meeting.notes ?? ""),
      nextSteps: String(meeting.nextSteps ?? "")
    })) : []
  })).filter((project) => project.name);
  const projectIds = new Set(projects.map((project) => project.id));
  const tasks = value.tasks.filter((task) => task && String(task.title ?? "").trim()).map((task) => ({
    id: String(task.id || id()),
    title: String(task.title).trim(),
    projectId: projectIds.has(String(task.projectId ?? "")) ? String(task.projectId) : "",
    due: String(task.due ?? ""),
    done: Boolean(task.done),
    priority: ["高", "中", "低"].includes(task.priority) ? task.priority : "中",
    description: String(task.description ?? "")
  }));
  const games = Array.isArray(value.games) ? value.games.filter((game) => game && String(game.title ?? "").trim()).map((game) => ({
    id: String(game.id || id()),
    title: String(game.title).trim(),
    platform: String(game.platform ?? ""),
    genre: String(game.genre ?? ""),
    status: ["planned", "playing", "completed", "paused"].includes(game.status) ? game.status : "planned",
    rating: game.rating != null && game.rating !== "" && Number.isFinite(Number(game.rating)) ? Math.max(1, Math.min(10, Number(game.rating))) : "",
    notes: String(game.notes ?? "")
  })) : [];
  const defaults = emptyData();
  const gameProjects = new Map();
  for (const project of Array.isArray(value.gameProjects) ? value.gameProjects : []) {
    if (typeof project?.id === "string" && project.id && typeof project.name === "string" && project.name.trim()) {
      gameProjects.set(project.id, { id: project.id, name: project.name.trim() });
    }
  }
  if (!gameProjects.size) gameProjects.set(DEFAULT_GAME_PROJECT_ID, defaults.gameProjects[0]);
  const articles = Array.isArray(value.articles) ? value.articles.map((article) => normalizeArticle(article)).filter(Boolean) : [];
  const articleTrash = Array.isArray(value.articleTrash) ? value.articleTrash.map((article) => normalizeArticle(article, true)).filter(Boolean) : [];
  for (const article of [...articles, ...articleTrash]) {
    if (!gameProjects.has(article.gameProjectId)) article.gameProjectId = gameProjects.keys().next().value;
  }
  const notes = new Map();
  for (const note of Array.isArray(value.notes) ? value.notes : []) {
    if (typeof note?.content !== "string" || !note.content.trim()) continue;
    const key = typeof note.id === "string" && note.id && !notes.has(note.id) ? note.id : id();
    notes.set(key, { id: key, title: String(note.title ?? ""), content: note.content, date: String(note.date ?? ""),
      ...(note.trashed === true ? { trashed: true } : {}) });
  }
  return {
    projects, tasks, games, notes: [...notes.values()],
    gameProjects: [...gameProjects.values()], articles, articleTrash,
    articleCategories: Array.isArray(value.articleCategories) ? value.articleCategories : defaults.articleCategories,
    articleSettings: value.articleSettings && typeof value.articleSettings === "object" ? value.articleSettings : {}
  };
}

function readLegacyData() {
  try {
    const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
    return raw ? normalizeWorkspace(raw) : null;
  } catch {
    return null;
  }
}

function hasRecords(value) {
  return value.projects.length + value.tasks.length + value.notes.length + value.games.length + value.articles.length + value.articleTrash.length > 0 ||
    value.gameProjects.some((project) => project.id !== DEFAULT_GAME_PROJECT_ID || project.name !== "untitled");
}

let data = emptyData();
const app = document.querySelector("#app");
const dialog = document.querySelector("#entry-dialog");
const toast = document.querySelector("#toast");
const authRoot = document.querySelector("#auth-root");
const workspaceShell = document.querySelector("#workspace-shell");

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}

function id() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("visible"), 2600);
}

function setSaveStatus(label, state = "") {
  document.querySelector("#save-label").textContent = label;
  document.querySelector(".save-indicator").classList.toggle("failed", state === "failed");
  document.querySelector(".save-indicator").classList.toggle("saving", state === "saving");
}

function saveData(message = "已同步到云端", verifyNotes = false) {
  if (!cloudReady || !currentUser) {
    showToast("请先登录，才能保存到云端。");
    return Promise.resolve(false);
  }
  const snapshot = JSON.parse(JSON.stringify(data));
  const userId = currentUser.id;
  const run = authRun;
  const queuedSave = saveQueue.then(async () => {
    if (run !== authRun) return false;
    setSaveStatus("正在同步…", "saving");
    const table = supabaseClient.from(WORKSPACE_TABLE);
    const previousTime = workspaceVersion ? Date.parse(workspaceVersion) : 0;
    const updated_at = new Date(Math.max(Date.now(), previousTime + 1)).toISOString();
    const write = workspaceVersion === null
      ? table.insert({ user_id: userId, data: snapshot, updated_at })
      : table.update({ data: snapshot, updated_at }).eq("user_id", userId).eq("updated_at", workspaceVersion);
    const { data: row, error } = await write.select(verifyNotes ? "updated_at,data" : "updated_at").maybeSingle();
    if (run !== authRun) return false;
    if (error) throw error;
    if (!row) {
      setSaveStatus("版本冲突，未保存", "failed");
      showToast("其他页面已更新工作台。请先复制未保存的内容，再刷新页面。");
      return false;
    }
    if (verifyNotes) {
      const notes = row.data?.notes;
      if (!Array.isArray(notes) || notes.length !== snapshot.notes.length ||
          snapshot.notes.some((note, i) => Object.keys(note).some((key) => note[key] !== notes[i]?.[key]))) {
        throw new Error("云端返回的笔记与提交内容不一致，请保留草稿并刷新核对。");
      }
    }
    workspaceVersion = row.updated_at;
    setSaveStatus("云端已同步");
    showToast(message);
    return true;
  });
  saveQueue = queuedSave.catch(() => false);
  return queuedSave.catch((error) => {
    setSaveStatus("同步失败", "failed");
    showToast(`云端保存失败：${error.message ?? "请检查网络后重试。"}`);
    return false;
  });
}

function renderAuth(mode = "sign-in", message = "", isError = false) {
  authRoot.hidden = false;
  workspaceShell.hidden = true;
  if (!supabaseClient) {
    authRoot.innerHTML = `<section class="auth-card"><a class="brand auth-brand" href="#/home"><span class="brand-mark" aria-hidden="true">M</span><span class="brand-copy"><strong>我的工作台</strong><small>PERSONAL WORKSPACE</small></span></a><h1>云端空间还未连接</h1><p class="auth-description">登录和数据同步需要 Supabase 项目。连接后，项目、任务和游戏资料会保存在云端，换设备登录也能继续使用。</p><div class="auth-setup">下一步需要在 <code>supabase-config.js</code> 配置项目 URL 和公开 Publishable Key，并在 Supabase 执行 <code>supabase/schema.sql</code>。不要在网页中放服务端密钥。</div></section>`;
    return;
  }
  if (mode === "loading") {
    authRoot.innerHTML = `<section class="auth-card"><div class="auth-brand"><span class="brand-mark" aria-hidden="true">M</span><span class="brand-copy"><strong>我的工作台</strong><small>PERSONAL WORKSPACE</small></span></div><h1>正在连接云端</h1><p class="auth-description">${escapeHtml(message || "正在读取你的数据…")}</p></section>`;
    return;
  }
  const creating = mode === "sign-up";
  const authMode = creating ? "sign-up" : "sign-in";
  authRoot.innerHTML = `<section class="auth-card"><div class="auth-brand"><span class="brand-mark" aria-hidden="true">M</span><span class="brand-copy"><strong>我的工作台</strong><small>PERSONAL WORKSPACE</small></span></div><h1>${creating ? "创建你的账号" : "登录工作台"}</h1><p class="auth-description">使用同一个邮箱账号，在不同设备访问同一份云端数据。</p><form class="auth-form" id="auth-form" data-mode="${authMode}"><label for="auth-email">邮箱<input id="auth-email" name="email" type="email" autocomplete="email" required></label><label for="auth-password">密码<input id="auth-password" name="password" type="password" autocomplete="${creating ? "new-password" : "current-password"}" minlength="8" required></label><button class="button primary" type="submit">${creating ? "创建账号" : "登录"}</button></form><p class="auth-message${isError ? " error" : ""}" id="auth-message">${escapeHtml(message)}</p><button class="auth-switch" type="button" data-action="auth-switch" data-mode="${creating ? "sign-in" : "sign-up"}">${creating ? "已有账号？返回登录" : "还没有账号？创建一个"}</button></section>`;
}

async function handleAuthSubmit(event) {
  event.preventDefault();
  const form = event.target;
  const values = new FormData(form);
  const email = String(values.get("email") ?? "").trim();
  const password = String(values.get("password") ?? "");
  const submit = form.querySelector('[type="submit"]');
  const message = document.querySelector("#auth-message");
  submit.disabled = true;
  message.classList.remove("error");
  message.textContent = "正在连接…";
  try {
    const result = form.dataset.mode === "sign-up"
      ? await supabaseClient.auth.signUp({ email, password, options: { emailRedirectTo: `${location.origin}${location.pathname}` } })
      : await supabaseClient.auth.signInWithPassword({ email, password });
    submit.disabled = false;
    if (result.error) {
      message.classList.add("error");
      message.textContent = result.error.message;
    } else if (form.dataset.mode === "sign-up" && !result.data.session) {
      renderAuth("sign-in", "注册邮件已发送，请先完成邮箱验证，再回来登录。");
    } else {
      renderAuth("loading", "正在载入你的云端空间…");
    }
  } catch (error) {
    submit.disabled = false;
    message.classList.add("error");
    message.textContent = error.message || "连接失败，请稍后重试。";
  }
}

async function handleSession(session) {
  const user = session?.user;
  if (!user) {
    ++authRun;
    currentUser = null;
    cloudReady = false;
    loadingUserId = null;
    data = emptyData();
    if (dialog.open) dialog.close();
    workspaceShell.hidden = true;
    renderAuth("sign-in");
    return;
  }
  if (currentUser?.id === user.id && cloudReady) return;
  if (loadingUserId === user.id) return;
  const run = ++authRun;
  loadingUserId = user.id;
  currentUser = user;
  cloudReady = false;
  renderAuth("loading", "正在读取你的云端数据…");
  const { data: row, error } = await supabaseClient.from(WORKSPACE_TABLE).select("data,updated_at").eq("user_id", user.id).maybeSingle();
  if (run !== authRun) {
    if (loadingUserId === user.id) loadingUserId = null;
    return;
  }
  if (error) {
    currentUser = null;
    loadingUserId = null;
    renderAuth("sign-in", `读取云端空间失败：${error.message}。请确认数据库表和权限策略已配置。`, true);
    return;
  }
  let migrateLegacy = false;
  if (row) {
    try {
      data = normalizeWorkspace(row.data);
    } catch {
      loadingUserId = null;
      currentUser = null;
      renderAuth("sign-in", "云端数据格式无法读取，没有覆盖现有数据。", true);
      return;
    }
  } else {
    const legacy = readLegacyData();
    migrateLegacy = !!legacy && hasRecords(legacy) && confirm("检测到这个浏览器里有旧版本地数据。要把它上传到当前账号的云端空间吗？");
    data = migrateLegacy ? legacy : emptyData();
  }
  workspaceVersion = row?.updated_at ?? null;
  cloudReady = true;
  loadingUserId = null;
  document.querySelector("#profile-email").textContent = user.email || "我的云端空间";
  authRoot.hidden = true;
  workspaceShell.hidden = false;
  setSaveStatus("云端已同步");
  if (!location.hash.startsWith("#/")) {
    history.replaceState(null, "", `${location.pathname}${location.search}#/home`);
  }
  render();
  if (!row) await saveData(migrateLegacy ? "旧数据已迁移到云端" : "云端空间已创建");
}

async function startApp() {
  if (!supabaseClient) {
    renderAuth();
    return;
  }
  supabaseClient.auth.onAuthStateChange((_event, session) => {
    setTimeout(() => void handleSession(session), 0);
  });
  const { data: sessionData, error } = await supabaseClient.auth.getSession();
  if (error) renderAuth("sign-in", error.message, true);
  else await handleSession(sessionData.session);
}

function exportWorkspace() {
  const file = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = `mypage-backup-${localDateString()}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast("已导出云端数据备份。");
}

function mergeJieshuArticles(workspace, imported, gameProjectId) {
  const knownIds = new Set([...workspace.articles, ...workspace.articleTrash].map((article) => article.id));
  const addNew = (records) => records.flatMap((article) => {
    if (knownIds.has(article.id)) return [];
    knownIds.add(article.id);
    return [{ ...article, gameProjectId }];
  });
  const categories = new Map(workspace.articleCategories.map((category) => [category.id, category]));
  for (const category of imported.articleCategories) categories.set(category.id, { ...categories.get(category.id), ...category });
  return {
    ...workspace,
    articles: [...workspace.articles, ...addNew(imported.articles)],
    articleTrash: [...workspace.articleTrash, ...addNew(imported.articleTrash)],
    articleCategories: [...categories.values()],
    articleSettings: { ...imported.articleSettings, ...workspace.articleSettings }
  };
}

async function importWorkspaceFile(file) {
  if (!file) return;
  const gameProject = gameProjectForRoute() ?? data.gameProjects[0];
  if (file.size > 5 * 1024 * 1024) {
    showToast("文件超过 5 MB，无法导入。");
    return;
  }
  try {
    const parsed = JSON.parse(await file.text());
    const source = parsed?.data !== undefined ? (typeof parsed.data === "string" ? JSON.parse(parsed.data) : parsed.data) : parsed;
    const imported = normalizeWorkspace(source);
    const isJieshuExport = source?.format === "jieshu-site-json-export";
    const merged = isJieshuExport ? mergeJieshuArticles(data, imported, gameProject.id) : null;
    const message = isJieshuExport
      ? `将向「${gameProject.name}」添加 ${merged.articles.length - data.articles.length} 条资料和 ${merged.articleTrash.length - data.articleTrash.length} 条回收站记录，已存在的条目会保留。继续吗？`
      : "导入会替换文件中包含的项目、任务、笔记和资料。文件未包含的笔记和资料会保留。继续吗？";
    if (!confirm(message)) return;
    const previous = data;
    if (isJieshuExport) data = merged;
    else {
      if (!Array.isArray(source.games)) imported.games = data.games;
      if (!Array.isArray(source.notes)) imported.notes = data.notes;
      if (!Array.isArray(source.gameProjects)) {
        imported.gameProjects = data.gameProjects;
        for (const article of [...imported.articles, ...imported.articleTrash]) article.gameProjectId = data.gameProjects[0].id;
      }
      if (!Array.isArray(source.articles)) imported.articles = data.articles;
      if (!Array.isArray(source.articleTrash)) imported.articleTrash = data.articleTrash;
      if (!Array.isArray(source.articleCategories)) imported.articleCategories = data.articleCategories;
      if (!source.articleSettings) imported.articleSettings = data.articleSettings;
      data = imported;
    }
    if (!await saveData("数据已导入并同步到云端")) data = previous;
    render();
  } catch (error) {
    showToast(`导入失败：${error.message ?? "请检查 JSON 文件格式。"}`);
  }
}

function escapeColor(value) {
  return /^#[0-9a-f]{6}$/i.test(value ?? "") ? value : "#5c6ce8";
}

function formatDate(value) {
  if (!value) return "未设截止";
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? "未设截止" : new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "short", day: "numeric" }).format(date);
}

function localDateString() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function percent(project) {
  const tasks = data.tasks.filter((task) => task.projectId === project.id);
  return tasks.length ? Math.round(tasks.filter((task) => task.done).length / tasks.length * 100) : 0;
}

function projectProgressText(project) {
  const tasks = data.tasks.filter((task) => task.projectId === project.id);
  return `${tasks.filter((task) => task.done).length}/${tasks.length} 项已完成`;
}

function updateShell(page) {
  const labels = { home: "个人工作台", overview: "工作项目", tasks: "所有任务", notes: "记事本", games: "游戏创作资料站", collection: "游玩记录", "article-trash": "资料回收站", project: "项目详情" };
  workspaceShell.classList.toggle("launcher-shell", page === "home");
  const libraryPage = ["games", "collection", "article-trash"].includes(page);
  const active = libraryPage ? "games" : page === "project" ? "overview" : page;
  const tool = libraryPage ? "library" : page === "notes" ? "notes" : "work";
  document.querySelectorAll(".sidebar-nav [data-tool]").forEach((item) => {
    item.hidden = item.dataset.tool !== tool;
  });
  document.querySelectorAll("[data-nav]").forEach((link) => link.classList.toggle("active", link.dataset.nav === active));
  document.querySelector("#nav-task-count").textContent = data.tasks.filter((task) => !task.done).length;
  document.title = page === "home" ? labels.home : `${labels[page]} · ${labels.home}`;
}

function heading(eyebrow, title, description, actions = "") {
  return `<div class="page-heading"><div><span class="eyebrow">${escapeHtml(eyebrow)}</span><h1>${escapeHtml(title)}</h1><p>${escapeHtml(description)}</p></div><div class="heading-actions">${actions}</div></div>`;
}

function emptyState(title, description, action, label) {
  return `<div class="empty-state"><div><span class="empty-icon" aria-hidden="true">${escapeHtml(action === "create-game" ? "▤" : action === "create-task" ? "✓" : "＋")}</span><strong>${escapeHtml(title)}</strong><p>${escapeHtml(description)}</p>${action ? `<button class="button primary" type="button" data-action="${escapeHtml(action)}"><span class="icon-plus" aria-hidden="true">＋</span>${escapeHtml(label)}</button>` : ""}</div></div>`;
}

function projectCard(project) {
  const progress = percent(project);
  const color = escapeColor(project.color);
  return `<article class="project-card">
    <div class="project-card-top"><span class="project-avatar" style="background:${color}">${escapeHtml((project.name || "项").slice(0, 1))}</span><div class="card-actions"><button class="button small" type="button" data-action="edit-project" data-id="${escapeHtml(project.id)}">编辑</button><button class="button small danger" type="button" data-action="delete-project" data-id="${escapeHtml(project.id)}" aria-label="删除 ${escapeHtml(project.name)}">删除</button></div></div>
    <a class="project-title" href="#/project/${encodeURIComponent(project.id)}">${escapeHtml(project.name)}</a>
    <p class="project-description">${escapeHtml(project.description || "暂无项目说明")}</p>
    <div class="progress-row"><span>项目进度</span><strong>${progress}%</strong></div><div class="progress-track" aria-label="项目进度 ${progress}%"><div class="progress-fill" style="width:${progress}%;background:${color}"></div></div>
    <div class="project-meta"><span>${escapeHtml(projectProgressText(project))}</span><span>截止 <b>${escapeHtml(formatDate(project.due))}</b></span></div>
  </article>`;
}

function taskRow(task) {
  const project = data.projects.find((item) => item.id === task.projectId);
  const priority = { 高: "高优先级", 中: "中优先级", 低: "低优先级" }[task.priority] ?? "中优先级";
  return `<article class="task-row ${task.done ? "is-done" : ""}">
    <input class="task-check" type="checkbox" data-action="toggle-task" data-id="${escapeHtml(task.id)}" aria-label="${task.done ? "标记未完成" : "标记完成"}: ${escapeHtml(task.title)}" ${task.done ? "checked" : ""}>
    <div class="task-main"><p class="task-title">${escapeHtml(task.title)}</p>${task.description ? `<p class="task-description">${escapeHtml(task.description)}</p>` : ""}<div class="task-meta"><span>${escapeHtml(project?.name ?? "未关联项目")}</span><span>${escapeHtml(formatDate(task.due))}</span><span class="priority">${escapeHtml(priority)}</span></div></div>
    <div class="card-actions"><button class="button small" type="button" data-action="edit-task" data-id="${escapeHtml(task.id)}">编辑</button><button class="button small danger" type="button" data-action="delete-task" data-id="${escapeHtml(task.id)}" aria-label="删除任务 ${escapeHtml(task.title)}">删除</button></div>
  </article>`;
}

function gameStatusLabel(status) {
  return ({ planned: "想玩", playing: "在玩", completed: "已通关", paused: "暂放" })[status] ?? "想玩";
}

function gameCard(game) {
  const status = ["planned", "playing", "completed", "paused"].includes(game.status) ? game.status : "planned";
  const rating = Number(game.rating);
  return `<article class="game-card">
    <div class="game-card-top"><span class="game-cover" aria-hidden="true">${escapeHtml((game.title || "游").slice(0, 1))}</span><span class="game-status ${status}">${gameStatusLabel(status)}</span></div>
    <h2 class="game-name">${escapeHtml(game.title)}</h2>
    <div class="game-tags">${game.platform ? `<span class="game-tag">${escapeHtml(game.platform)}</span>` : ""}${game.genre ? `<span class="game-tag">${escapeHtml(game.genre)}</span>` : ""}</div>
    <p class="game-notes">${escapeHtml(game.notes || "还没有添加游戏笔记。")}</p>
    <div class="game-footer"><span class="game-rating">${rating > 0 ? `评分 ${escapeHtml(rating)}/10` : "暂无评分"}</span><div class="card-actions"><button class="button small" type="button" data-action="edit-game" data-id="${escapeHtml(game.id)}">编辑</button><button class="button small danger" type="button" data-action="delete-game" data-id="${escapeHtml(game.id)}" aria-label="删除游戏 ${escapeHtml(game.title)}">删除</button></div></div>
  </article>`;
}

function renderOverview() {
  const openTasks = data.tasks.filter((task) => !task.done);
  const doneTasks = data.tasks.filter((task) => task.done);
  const today = localDateString();
  const attention = openTasks.filter((task) => task.due && task.due <= today);
  const activeProjects = data.projects.filter((project) => data.tasks.some((task) => task.projectId === project.id && !task.done) || !data.tasks.some((task) => task.projectId === project.id));
  const actions = `<button class="button" type="button" data-action="create-project"><span class="icon-plus" aria-hidden="true">＋</span>新建项目</button><button class="button primary" type="button" data-action="create-task"><span class="icon-plus" aria-hidden="true">＋</span>添加任务</button>`;
  const cards = data.projects.map(projectCard).join("");
  return `${heading("项目罗盘", "工作项目", "", actions)}
    <section class="stat-grid" aria-label="工作概况">
      <article class="stat-card"><div class="stat-top"><span>进行中的项目</span><span class="stat-icon" aria-hidden="true">▱</span></div><div class="stat-value">${activeProjects.length}<small>个项目</small></div><div class="stat-foot">你的项目进度总览</div></article>
      <article class="stat-card"><div class="stat-top"><span>待完成任务</span><span class="stat-icon" aria-hidden="true">◯</span></div><div class="stat-value">${openTasks.length}<small>项任务</small></div><div class="stat-foot">一步一步向前</div></article>
      <article class="stat-card"><div class="stat-top"><span>已完成任务</span><span class="stat-icon" aria-hidden="true">✓</span></div><div class="stat-value">${doneTasks.length}<small>项任务</small></div><div class="stat-foot">每一步都值得记录</div></article>
      <article class="stat-card attention"><div class="stat-top"><span>需要关注</span><span class="stat-icon" aria-hidden="true">◷</span></div><div class="stat-value">${attention.length}<small>项任务</small></div><div class="stat-foot">已到期且尚未完成</div></article>
    </section>
    <section><div class="section-heading"><div><h2>项目概览</h2></div><span class="game-count">${data.projects.length} 个项目</span></div>
      ${cards ? `<div class="project-grid">${cards}</div>` : emptyState("先创建一个项目", "记录目标、截止日期和任务进度。", "create-project", "新建项目")}
    </section>`;
}

function renderTasks() {
  const actions = `<button class="button primary" type="button" data-action="create-task"><span class="icon-plus" aria-hidden="true">＋</span>添加任务</button>`;
  const tasks = [...data.tasks].sort((a, b) => Number(a.done) - Number(b.done) || (a.due || "9999").localeCompare(b.due || "9999"));
  return `${heading("WORKSPACE", "所有任务", "跟进每件待办，也回顾已经完成的工作。", actions)}
    ${tasks.length ? `<div class="task-list">${tasks.map(taskRow).join("")}</div>` : emptyState("还没有任务", "为项目添加任务后，会在这里集中显示。", "create-task", "添加任务")}`;
}

function renderProjectDetail(projectId) {
  const project = data.projects.find((item) => item.id === projectId);
  if (!project) return `${heading("WORKSPACE", "找不到这个项目", "它可能已被删除或当前浏览器还没有这份数据。", `<a class="button" href="#/overview">返回项目概览</a>`)}${emptyState("没有项目内容", "返回项目概览继续管理。", null, "")}`;
  const tasks = data.tasks.filter((task) => task.projectId === project.id);
  const meetings = Array.isArray(project.meetings) ? project.meetings : [];
  const progress = percent(project);
  const actions = `<button class="button" type="button" data-action="edit-project" data-id="${escapeHtml(project.id)}">编辑项目</button><button class="button primary" type="button" data-action="create-task" data-project-id="${escapeHtml(project.id)}"><span class="icon-plus" aria-hidden="true">＋</span>添加任务</button>`;
  const groups = [
    { key: "pending", label: "未完成", items: tasks.filter((task) => !task.done) },
    { key: "done", label: "已完成", items: tasks.filter((task) => task.done) }
  ];
  const tabs = groups.map(({ key, label, items }) => `<button type="button" role="tab" id="tab-${key}" aria-controls="tasks-${key}" aria-selected="${taskTab === key}" tabindex="${taskTab === key ? 0 : -1}" data-action="task-tab" data-id="${key}">${label}（${items.length}）</button>`).join("");
  const taskContent = groups.map(({ key, label, items }) => {
    const empty = tasks.length ? `<p class="task-description">暂无${label}的任务。</p>` : emptyState("还没有任务", "为这个项目添加第一项任务。", "create-task", "添加任务");
    return `<div class="detail-scroll" role="tabpanel" id="tasks-${key}" aria-labelledby="tab-${key}" tabindex="0" ${taskTab === key ? "" : "hidden"}>
      ${items.length ? `<div class="task-list">${items.map(taskRow).join("")}</div>` : empty}
    </div>`;
  }).join("");
  const meetingContent = meetings.length ? meetings.map((meeting) => `<article class="meeting-card"><div class="meeting-title"><span>${escapeHtml(meeting.title)}</span><span class="meeting-date">${escapeHtml(formatDate(meeting.date))}</span></div>${meeting.notes ? `<p class="meeting-notes">${escapeHtml(meeting.notes)}</p>` : ""}${meeting.nextSteps ? `<p class="meeting-next"><strong>下一步：</strong>${escapeHtml(meeting.nextSteps)}</p>` : ""}<div class="card-actions"><button class="button small" type="button" data-action="edit-meeting" data-project-id="${escapeHtml(project.id)}" data-id="${escapeHtml(meeting.id)}">编辑</button><button class="button small danger" type="button" data-action="delete-meeting" data-project-id="${escapeHtml(project.id)}" data-id="${escapeHtml(meeting.id)}">删除</button></div></article>`).join("") : `<p class="task-description">还没有会议记录。</p>`;
  return `${heading("PROJECT", project.name, project.description || "暂无项目说明。", actions)}
    <div class="detail-grid"><section class="detail-panel"><div class="section-heading"><div><h2>项目任务</h2><p>${escapeHtml(projectProgressText(project))}</p></div><div class="task-tabs" role="tablist" aria-label="任务状态">${tabs}</div></div>${taskContent}</section>
    <section class="detail-panel"><div class="section-heading"><div><h2>会议记录</h2><p>整理讨论内容和后续行动。</p></div><button class="button small" type="button" data-action="create-meeting" data-project-id="${escapeHtml(project.id)}">新增记录</button></div><div class="detail-scroll" tabindex="0" role="region" aria-label="会议记录">${meetingContent}</div><div class="progress-row"><span>项目进度</span><strong>${progress}%</strong></div><div class="progress-track"><div class="progress-fill" style="width:${progress}%;background:${escapeColor(project.color)}"></div></div></section></div>`;
}

function drawGames() {
  const list = document.querySelector("#game-results");
  const count = document.querySelector("#game-count");
  if (!list || !count) return;
  const query = gameQuery.trim().toLocaleLowerCase();
  const filtered = data.games.filter((game) => {
    const matchesQuery = [game.title, game.platform, game.genre, game.notes].some((value) => String(value ?? "").toLocaleLowerCase().includes(query));
    return matchesQuery && (gameStatusFilter === "all" || game.status === gameStatusFilter);
  });
  count.textContent = `${filtered.length} 款游戏`;
  list.innerHTML = filtered.length ? filtered.map(gameCard).join("") : emptyState(query || gameStatusFilter !== "all" ? "没有匹配的游戏" : "资料库还是空的", query || gameStatusFilter !== "all" ? "试试修改搜索内容或筛选条件。" : "添加游戏后，可以记录平台、类型、游玩状态和攻略笔记。", query || gameStatusFilter !== "all" ? null : "create-game", "添加游戏");
}

function renderGameCollection() {
  const playing = data.games.filter((game) => game.status === "playing").length;
  const completed = data.games.filter((game) => game.status === "completed").length;
  return `${heading("PLAY LOG", "游玩记录", "记录你想玩、正在玩或已经通关的游戏。", `<a class="button" href="#/games">开发资料库</a><button class="button primary" type="button" data-action="create-game"><span class="icon-plus" aria-hidden="true">＋</span>添加游戏</button>`)}
    <section class="stat-grid game-stats"><article class="stat-card"><div class="stat-top"><span>全部游戏</span><span class="stat-icon" aria-hidden="true">▤</span></div><div class="stat-value">${data.games.length}<small>款游戏</small></div><div class="stat-foot">你的个人资料库</div></article><article class="stat-card"><div class="stat-top"><span>正在游玩</span><span class="stat-icon" aria-hidden="true">◉</span></div><div class="stat-value">${playing}<small>款游戏</small></div><div class="stat-foot">继续当前旅程</div></article><article class="stat-card"><div class="stat-top"><span>已经通关</span><span class="stat-icon" aria-hidden="true">✓</span></div><div class="stat-value">${completed}<small>款游戏</small></div><div class="stat-foot">值得回味的冒险</div></article><article class="stat-card attention"><div class="stat-top"><span>数据存储</span><span class="stat-icon" aria-hidden="true">☁</span></div><div class="stat-value">云端<small>已连接</small></div><div class="stat-foot">同一账号可在其他设备登录</div></article></section>
    <section><div class="section-heading"><div><h2>我的游戏</h2><p>按名称、平台或笔记搜索。</p></div><span class="game-count" id="game-count"></span></div>
    <div class="filter-bar"><label class="search-wrap"><span class="sr-only">搜索游戏</span><input class="search-input" id="game-search" type="search" placeholder="搜索游戏、平台、类型或笔记" value="${escapeHtml(gameQuery)}"></label><label><span class="sr-only">按游玩状态筛选</span><select class="filter-select" id="game-status-filter"><option value="all" ${gameStatusFilter === "all" ? "selected" : ""}>所有状态</option><option value="planned" ${gameStatusFilter === "planned" ? "selected" : ""}>想玩</option><option value="playing" ${gameStatusFilter === "playing" ? "selected" : ""}>在玩</option><option value="completed" ${gameStatusFilter === "completed" ? "selected" : ""}>已通关</option><option value="paused" ${gameStatusFilter === "paused" ? "selected" : ""}>暂放</option></select></label></div>
    <div class="game-grid" id="game-results"></div></section>`;
}

function articleCategoryName(categoryId) {
  return data.articleCategories.find((category) => category.id === categoryId)?.name ?? categoryId;
}

function gameProjectForRoute(parts = location.hash.replace(/^#\/?/, "").split("/")) {
  if (parts[0] === "games" && parts[1] === "project") {
    return data.gameProjects.find((project) => encodeURIComponent(project.id) === parts[2]);
  }
}

function gameLibraryPath(project) {
  return project ? `#/games/project/${encodeURIComponent(project.id)}` : "#/games";
}

function articlesForGameProject(gameProjectId, articles = data.articles) {
  return gameProjectId ? articles.filter((article) => article.gameProjectId === gameProjectId) : articles;
}

function articleCard(article, inTrash = false) {
  const tags = article.tags.map((tag) => `<span class="game-tag">${escapeHtml(tag)}</span>`).join("");
  const preview = article.summary || article.content.slice(0, 160) || "还没有摘要或正文。";
  return `<article class="article-card"><div class="article-card-head"><div><span class="article-category">${escapeHtml(articleCategoryName(article.category))}</span><h2><button class="article-title" type="button" data-action="show-article" data-id="${escapeHtml(article.id)}">${escapeHtml(article.title)}</button></h2></div>${inTrash ? "" : `<button class="article-favorite" type="button" data-action="toggle-article-favorite" data-id="${escapeHtml(article.id)}" aria-label="${article.favorite ? "取消收藏" : "收藏"}">${article.favorite ? "★" : "☆"}</button>`}</div><p class="article-summary">${escapeHtml(preview)}</p><div class="article-tags">${tags}<span class="article-status">${escapeHtml(article.status)}</span>${article.year ? `<span class="article-year">${escapeHtml(article.year)}</span>` : ""}</div><div class="article-card-actions">${inTrash ? `<button class="button small" type="button" data-action="restore-article" data-id="${escapeHtml(article.id)}">恢复</button>` : `<button class="button small" type="button" data-action="edit-article" data-id="${escapeHtml(article.id)}">编辑</button><button class="button small danger" type="button" data-action="delete-article" data-id="${escapeHtml(article.id)}">移到回收站</button>`}</div></article>`;
}

function drawArticles() {
  const list = document.querySelector("#article-results");
  const count = document.querySelector("#article-count");
  if (!list || !count) return;
  const { view, category, gameProjectId } = list.dataset;
  const selectedCategory = category || articleCategory;
  const query = articleQuery.trim().toLocaleLowerCase();
  const filtered = articlesForGameProject(gameProjectId).filter((article) => {
    const text = [article.title, article.summary, article.content, ...article.tags, ...article.relations].join(" ").toLocaleLowerCase();
    return (!query || text.includes(query)) && (selectedCategory === "all" || article.category === selectedCategory) && (articleStatus === "all" || article.status === articleStatus) && (view !== "favorites" || article.favorite);
  }).sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt));
  count.textContent = `${filtered.length} 条资料`;
  const hasFilter = query || articleStatus !== "all" || (!category && articleCategory !== "all");
  if (view === "favorites" && !hasFilter && !filtered.length) {
    list.innerHTML = emptyState("还没有收藏", "可以在条目卡片上收藏常用资料。");
  } else {
    list.innerHTML = filtered.length ? filtered.map((article) => articleCard(article)).join("") : emptyState(hasFilter ? "没有匹配的资料" : "这里还没有条目", hasFilter ? "调整搜索词或筛选条件。" : "可以在当前分类中创建条目。", null);
  }
}

function articleReferences(article) {
  const inline = [...article.content.matchAll(/\[\[([^\[\]\r\n]+)\]\]/g)].map((match) => match[1].trim());
  return [...new Set([...article.relations, ...inline])];
}

function articleReference(reference, fallback = reference, gameProjectId = DEFAULT_GAME_PROJECT_ID) {
  const article = data.articles.find((item) => item.id === reference) ??
    data.articles.find((item) => item.gameProjectId === gameProjectId && item.title === reference);
  return article ? `<button class="article-reference" type="button" data-action="show-article" data-id="${escapeHtml(article.id)}">${escapeHtml(article.title)}</button>` : escapeHtml(fallback);
}

function renderArticleContent(content, gameProjectId, resolveReference = articleReference) {
  const inline = (line) => line.split(/(\[\[[^\[\]\r\n]+\]\])/g).map((part, index) =>
    index % 2 ? resolveReference(part.slice(2, -2).trim(), part, gameProjectId) : escapeHtml(part)
  ).join("");
  const blocks = [];
  let type = "";
  let lines = [];
  function flush() {
    if (type === "list") blocks.push(`<ul>${lines.map((line) => `<li>${inline(line)}</li>`).join("")}</ul>`);
    if (type === "text") blocks.push(`<p>${lines.map(inline).join("<br>")}</p>`);
    lines = [];
    type = "";
  }
  for (const line of content.split(/\r?\n/)) {
    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    const bullet = line.match(/^[-*]\s+(.+)$/);
    if (!line.trim() || heading) {
      flush();
      if (heading) {
        const level = heading[1].length + 1;
        blocks.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      }
    } else {
      const nextType = bullet ? "list" : "text";
      if (type !== nextType) flush();
      type = nextType;
      lines.push(bullet ? bullet[1] : line);
    }
  }
  flush();
  return blocks.join("") || `<p class="muted">暂无正文。</p>`;
}

function showArticle(articleId) {
  const article = data.articles.find((item) => item.id === articleId) || data.articleTrash.find((item) => item.id === articleId);
  if (!article) return;
  const related = articleReferences(article).map((reference) => articleReference(reference, reference, article.gameProjectId));
  const backlinks = data.articles.filter((item) => item.id !== article.id && articleReferences(item).some((reference) =>
    reference === article.id || (reference === article.title && item.gameProjectId === article.gameProjectId)
  ));
  const actions = data.articles.some((item) => item.id === article.id)
    ? `<button class="button primary" type="button" data-action="edit-article" data-id="${escapeHtml(article.id)}">编辑资料</button>`
    : `<button class="button" type="button" data-action="restore-article" data-id="${escapeHtml(article.id)}">恢复资料</button>`;
  dialog.innerHTML = `<article class="article-reader"><header class="dialog-header"><div><span class="article-category">${escapeHtml(articleCategoryName(article.category))}</span><h2 id="dialog-title">${escapeHtml(article.title)}</h2><p>${escapeHtml(article.status)}${article.year ? ` · ${escapeHtml(article.year)}` : ""}</p></div><button class="dialog-close" type="button" data-action="close-dialog" aria-label="关闭">×</button></header>${article.summary ? `<p class="article-reader-summary">${escapeHtml(article.summary)}</p>` : ""}<div class="article-reader-body">${renderArticleContent(article.content, article.gameProjectId)}</div>${article.tags.length ? `<div class="article-tags">${article.tags.map((tag) => `<span class="game-tag">${escapeHtml(tag)}</span>`).join("")}</div>` : ""}${related.length ? `<section class="article-links"><strong>关联条目</strong><p>${related.join("、")}</p></section>` : ""}${backlinks.length ? `<section class="article-links"><strong>被这些条目引用</strong><p>${backlinks.map((item) => articleReference(item.id)).join("、")}</p></section>` : ""}<div class="dialog-actions"><button class="button" type="button" data-action="close-dialog">关闭</button>${actions}</div></article>`;
  if (!dialog.open) dialog.showModal();
  dialog.querySelector(".dialog-close").focus();
}

function articleNavigation(activeView, project) {
  const base = gameLibraryPath(project);
  const views = Object.entries(ARTICLE_VIEWS).map(([id, name]) =>
    `<a href="${base}${id === "overview" ? "" : `/${id}`}"${id === activeView ? ' aria-current="page"' : ""}>${!project && id === "overview" ? "所有游戏项目" : name}</a>`
  ).join("");
  return `<nav class="library-nav" aria-label="资料站导航">${project ? '<a href="#/games">所有游戏项目</a>' : ""}${views}
    <a href="${project ? `${base}/trash` : "#/article-trash"}"${activeView === "trash" ? ' aria-current="page"' : ""}>回收站</a></nav>`;
}

function renderGameProjectFolders() {
  const folderIcon = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3.5 7A1.5 1.5 0 0 1 5 5.5h4l2 2h8A1.5 1.5 0 0 1 20.5 9v8A1.5 1.5 0 0 1 19 18.5H5A1.5 1.5 0 0 1 3.5 17Z"/></svg>';
  const counts = new Map();
  for (const article of data.articles) counts.set(article.gameProjectId, (counts.get(article.gameProjectId) ?? 0) + 1);
  const actions = '<button class="button primary" type="button" data-action="create-game-project">新建游戏项目</button>';
  return `${heading("界书", "游戏项目", "", actions)}
    <div class="library-categories">${data.gameProjects.map((project) => `<a class="library-category-card library-folder" href="${gameLibraryPath(project)}">
      ${folderIcon}<strong>${escapeHtml(project.name)}</strong><small>${counts.get(project.id) ?? 0} 条</small>
    </a>`).join("")}</div>`;
}

function renderArticleOverview(project) {
  const { projectName, subtitle, note } = project.id === DEFAULT_GAME_PROJECT_ID ? data.articleSettings : {};
  const articles = articlesForGameProject(project.id);
  const base = gameLibraryPath(project);
  const categories = new Map(data.articleCategories.map((category) => [category.id, category]));
  const counts = new Map();
  for (const article of articles) counts.set(article.category, (counts.get(article.category) ?? 0) + 1);
  const groups = ARTICLE_CATEGORY_GROUPS.map(([name, ids]) => {
    const entries = ids.map((id) => categories.get(id)).filter(Boolean);
    for (const entry of entries) categories.delete(entry.id);
    return [name, entries];
  });
  groups.push(["其他分类", [...categories.values()]]);
  const sections = groups.filter(([, entries]) => entries.length).map(([name, entries]) => `
    <section class="library-group">
      <h2>${name}</h2>
      <div class="library-categories">${entries.map((category) => `<a class="library-category-card" href="${base}/category/${encodeURIComponent(category.id)}">
        <span><strong>${escapeHtml(category.name)}</strong><span>${counts.get(category.id) ?? 0} 条</span></span>
        ${category.description ? `<p>${escapeHtml(category.description)}</p>` : ""}
      </a>`).join("")}</div>
    </section>`).join("");
  const recent = [...articles].sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt)).slice(0, 6);
  return `<div class="library-overview">
    <div class="library-intro">
      <div><h2>${escapeHtml(projectName || "项目概览")}</h2>${subtitle ? `<p>${escapeHtml(subtitle)}</p>` : ""}</div>
      <div class="library-totals">${articles.length} 条资料 · ${data.articleCategories.length} 个分类 · ${articles.filter((article) => article.favorite).length} 条收藏</div>
    </div>
    ${note ? `<aside class="library-note"><strong>项目便笺</strong><p>${escapeHtml(note)}</p></aside>` : ""}
    ${sections}
    ${recent.length ? `<section class="library-group"><div class="library-recent-heading"><h2>最近更新</h2><a href="${base}/all">查看全部</a></div><div class="article-grid">${recent.map((article) => articleCard(article)).join("")}</div></section>` : ""}
  </div>`;
}

function renderArticleTimeline(project) {
  const years = new Map();
  for (const article of articlesForGameProject(project?.id)) {
    const year = article.year.trim();
    if (!year) continue;
    if (!years.has(year)) years.set(year, []);
    years.get(year).push(article);
  }
  if (!years.size) return emptyState("时间线还没有条目", "给资料填写年份或故事时间，就会显示在这里。", null);
  return `<div class="library-timeline">${[...years].sort(([a], [b]) => a.localeCompare(b, "zh-CN", { numeric: true })).map(([year, articles]) =>
    `<section><h3>${escapeHtml(year)}</h3><div class="article-grid">${articles.map((article) => articleCard(article)).join("")}</div></section>`
  ).join("")}</div>`;
}

function renderGames(view, category, project) {
  if (view === "overview" && !project) return renderGameProjectFolders();
  const categoryOptions = data.articleCategories.map((entry) => `<option value="${escapeHtml(entry.id)}" ${articleCategory === entry.id ? "selected" : ""}>${escapeHtml(entry.name)}</option>`).join("");
  const statusOptions = ARTICLE_STATUSES.map((status) => `<option ${articleStatus === status ? "selected" : ""}>${status}</option>`).join("");
  const renameAction = project ? `<button class="button" type="button" data-action="rename-game-project" data-id="${escapeHtml(project.id)}">重命名项目</button>` : "";
  const headingActions = `<a class="button" href="#/collection">游玩记录</a>${renameAction}<button class="button primary" type="button" data-action="create-article" data-category="${escapeHtml(category?.id)}" data-project-id="${escapeHtml(project?.id)}"><span class="icon-plus" aria-hidden="true">＋</span>新建条目</button>`;
  const header = heading(project ? "游戏项目" : "界书", project?.name ?? "游戏创作资料站", "", headingActions) + articleNavigation(view, project);
  if (view === "overview") return header + renderArticleOverview(project);
  if (view === "timeline") return header + `<section class="library-group"><h2>故事时间线</h2>${renderArticleTimeline(project)}</section>`;
  if (view === "trash") return header + renderArticleTrashList(project);
  return `${header}<section>
    <div class="section-heading"><div><h2>${escapeHtml(category?.name ?? ARTICLE_VIEWS[view])}</h2>${category?.description ? `<p>${escapeHtml(category.description)}</p>` : ""}</div><span class="game-count" id="article-count"></span></div>
    <div class="filter-bar">
      <label class="search-wrap"><span class="sr-only">搜索条目</span><input class="search-input" id="article-search" type="search" placeholder="搜索标题、正文或标签" value="${escapeHtml(articleQuery)}"></label>
      ${category ? "" : `<label><span class="sr-only">按分类筛选</span><select class="filter-select" id="article-category-filter"><option value="all">全部分类</option>${categoryOptions}</select></label>`}
      <label><span class="sr-only">按状态筛选</span><select class="filter-select" id="article-status-filter"><option value="all">全部状态</option>${statusOptions}</select></label>
    </div>
    <div class="article-grid" id="article-results" data-view="${view}" data-category="${escapeHtml(category?.id)}" data-game-project-id="${escapeHtml(project?.id)}"></div>
  </section>`;
}

function renderArticleTrashList(project) {
  const trash = articlesForGameProject(project?.id, data.articleTrash);
  return `<div class="article-grid">${trash.length ? trash.map((article) => articleCard(article, true)).join("") : emptyState("回收站为空", "删除的开发资料会暂存在这里。", null)}</div>`;
}

function renderArticleTrash() {
  return heading("界书", "资料回收站", "已删除的资料可以恢复到资料站。") + articleNavigation("trash") + renderArticleTrashList();
}

function noteDrafts() {
  const drafts = [];
  if (!currentUser) return drafts;
  const prefix = `mypage.note-draft.${currentUser.id}.`;
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue;
      const raw = localStorage.getItem(key);
      let draft;
      try { draft = JSON.parse(raw); } catch { continue; }
      if (typeof draft?.title === "string" && typeof draft.content === "string") drafts.push({ ...draft, key, raw });
    }
  } catch {
    return null;
  }
  return drafts;
}

function renderNotes(trash = false) {
  const removed = data.notes.filter((note) => note.trashed).length;
  const header = heading("WORKSPACE", trash ? "笔记回收站" : "记事本",
    trash ? `${removed} 篇笔记，可恢复到记事本。` : `${data.notes.length - removed} 篇笔记，最近编辑的排在前面。`,
    trash ? '<a class="button" href="#/notes">返回记事本</a>' :
      `<a class="button" href="#/notes/trash">回收站（${removed}）</a><button class="button primary" type="button" data-action="create-note">＋ 新建笔记</button>`);
  const drafts = trash ? [] : noteDrafts();
  let body = header;
  if (!drafts) body += '<p role="alert">浏览器存储不可用，无法读取或暂存本机草稿。</p>';
  else if (drafts.length) body += `<section class="note-drafts"><h2>本机草稿（${drafts.length}）</h2>
    <ul class="note-list">${drafts.map((draft) => `<li>
      <button class="note-open" type="button" data-action="resume-note" data-id="${escapeHtml(draft.key)}">
        <strong class="note-title">${escapeHtml(draft.title || draft.content.trim().slice(0, 50) || "未命名草稿")}</strong>
        <span class="note-preview">未同步 · 继续编辑并另存为新笔记</span>
      </button>
      <button class="button small danger" type="button" data-action="discard-note" data-id="${escapeHtml(draft.key)}">丢弃</button>
    </li>`).join("")}</ul></section>`;
  const notes = data.notes.filter((note) => Boolean(note.trashed) === trash);
  if (!notes.length) {
    return body + (trash ? emptyState("回收站为空", "删除的笔记会保存在这里。") : emptyState("还没有云端笔记", "点击「新建笔记」，写下第一个想法。"));
  }
  return body + `<ul class="note-list">${notes.map((note) => {
    const text = note.content.trim();
    const title = note.title || [...text.slice(0, 64).split("\n")[0]].slice(0, 32).join("");
    const preview = note.title ? text : text.slice(title.length).trimStart();
    return `<li>
      <button class="note-open" type="button" data-action="edit-note" data-id="${escapeHtml(note.id)}" ${trash ? "disabled" : ""}>
        <strong class="note-title">${escapeHtml(title)}</strong>
        ${preview ? `<span class="note-preview">${escapeHtml(preview.slice(0, 500))}</span>` : ""}
        ${note.date ? `<span class="note-date">${escapeHtml(formatDate(note.date))}</span>` : ""}
      </button>
      <button class="button small ${trash ? "" : "danger"}" type="button" data-action="${trash ? "restore-note" : "delete-note"}" data-id="${escapeHtml(note.id)}" aria-label="${trash ? "恢复" : "删除"}笔记 ${escapeHtml(title)}">${trash ? "恢复" : "删除"}</button>
    </li>`;
  }).join("")}</ul>`;
}

function render() {
  const parts = location.hash.replace(/^#\/?/, "").split("/");
  const route = parts[0] === "projects" ? "overview" : parts[0];
  const page = ["home", "overview", "tasks", "notes", "games", "collection", "article-trash", "project"].includes(route) ? route : "home";
  updateShell(page);
  if (page === "home") app.innerHTML = renderHome();
  else if (page === "overview") app.innerHTML = renderOverview();
  else if (page === "tasks") app.innerHTML = renderTasks();
  else if (page === "notes") app.innerHTML = renderNotes(parts[1] === "trash");
  else if (page === "games") {
    if (articleRoute !== location.hash) {
      articleRoute = location.hash;
      articleQuery = "";
      articleCategory = "all";
      articleStatus = "all";
    }
    const project = gameProjectForRoute(parts);
    const [subpage, categoryPath] = parts.slice(project ? 3 : 1);
    const category = subpage === "category" ? data.articleCategories.find((entry) => encodeURIComponent(entry.id) === categoryPath) : undefined;
    const view = category ? "category" : subpage === "trash" || Object.hasOwn(ARTICLE_VIEWS, subpage) ? subpage : "overview";
    app.innerHTML = renderGames(view, category, project);
  }
  else if (page === "collection") app.innerHTML = renderGameCollection();
  else if (page === "article-trash") app.innerHTML = renderArticleTrash();
  else app.innerHTML = renderProjectDetail(decodeURIComponent(parts[1] ?? ""));
  if (page === "games") drawArticles();
  if (page === "collection") drawGames();
}

function field(label, name, value = "", options = {}) {
  const idValue = `field-${name}`;
  const required = options.required ? "required" : "";
  const full = options.full ? " full" : "";
  let control;
  if (options.type === "select") {
    control = `<select id="${idValue}" name="${name}" ${required}>${options.choices.map(([key, title]) => `<option value="${escapeHtml(key)}" ${value === key ? "selected" : ""}>${escapeHtml(title)}</option>`).join("")}</select>`;
  } else if (options.type === "textarea") {
    control = `<textarea id="${idValue}" name="${name}" ${required} ${options.placeholder ? `placeholder="${escapeHtml(options.placeholder)}"` : ""}>${escapeHtml(value)}</textarea>`;
  } else {
    const type = options.type ?? "text";
    control = `<input id="${idValue}" name="${name}" type="${type}" value="${escapeHtml(value)}" ${required} ${options.min !== undefined ? `min="${options.min}"` : ""} ${options.max !== undefined ? `max="${options.max}"` : ""} ${options.placeholder ? `placeholder="${escapeHtml(options.placeholder)}"` : ""}>`;
  }
  return `<div class="form-field${full}"><label for="${idValue}">${escapeHtml(label)}${options.required ? " *" : ""}</label>${control}</div>`;
}

function openForm(kind, recordId = "", parentId = "") {
  const records = { project: data.projects, game: data.games };
  const existing = records[kind]?.find((record) => record.id === recordId);
  let title = "", fields = "";
  if (kind === "project") {
    title = existing ? "编辑项目" : "新建项目";
    fields = `${field("项目名称", "name", existing?.name, { required: true, full: true, placeholder: "例如：产品改版"})}${field("项目说明", "description", existing?.description, { type: "textarea", full: true, placeholder: "写下项目目标或背景"})}${field("截止日期", "due", existing?.due, { type: "date"})}${field("项目颜色", "color", escapeColor(existing?.color), { type: "color"})}`;
  } else if (kind === "game") {
    title = existing ? "编辑游戏资料" : "添加游戏";
    fields = `${field("游戏名称", "title", existing?.title, { required: true, full: true, placeholder: "输入游戏名称"})}${field("游戏平台", "platform", existing?.platform, { placeholder: "例如：PC、Switch"})}${field("游戏类型", "genre", existing?.genre, { placeholder: "例如：动作、策略"})}${field("游玩状态", "status", existing?.status ?? "planned", { type: "select", choices: [["planned", "想玩"], ["playing", "在玩"], ["completed", "已通关"], ["paused", "暂放"]]})}${field("个人评分（1–10）", "rating", existing?.rating ?? "", { type: "number", min: 1, max: 10, placeholder: "可不填"})}${field("资料与笔记", "notes", existing?.notes, { type: "textarea", full: true, placeholder: "记录世界观、角色、攻略或自己的游玩感受"})}`;
  } else if (kind === "meeting") {
    const project = data.projects.find((item) => item.id === parentId);
    const meeting = project?.meetings?.find((item) => item.id === recordId);
    title = meeting ? "编辑会议记录" : "新增会议记录";
    fields = `${field("会议主题", "title", meeting?.title, { required: true, full: true, placeholder: "会议主题"})}${field("会议日期", "date", meeting?.date, { type: "date"})}${field("讨论记录", "notes", meeting?.notes, { type: "textarea", full: true})}${field("后续行动", "nextSteps", meeting?.nextSteps, { type: "textarea", full: true})}`;
  }
  dialog.innerHTML = `<form class="dialog-form" id="entry-form"><div class="dialog-header"><div><h2 id="dialog-title">${escapeHtml(title)}</h2><p>内容会同步到云端。</p></div><button class="dialog-close" type="button" data-action="close-dialog" aria-label="关闭">×</button></div><div class="form-grid">${fields}</div><div class="dialog-actions"><button class="button" type="button" data-action="close-dialog">取消</button><button class="button primary" type="submit">保存</button></div></form>`;
  dialog.showModal();
  dialog.querySelector("#entry-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (kind === "project") {
      const values = { name: String(form.get("name")).trim(), description: String(form.get("description") ?? "").trim(), due: String(form.get("due") ?? ""), color: String(form.get("color") ?? "#5c6ce8") };
      if (existing) Object.assign(existing, values);
      else data.projects.push({ id: id(), ...values, meetings: [] });
    } else if (kind === "game") {
      const ratingValue = String(form.get("rating") ?? "").trim();
      const rating = ratingValue ? Number(ratingValue) : "";
      const values = { title: String(form.get("title")).trim(), platform: String(form.get("platform") ?? "").trim(), genre: String(form.get("genre") ?? "").trim(), status: String(form.get("status") ?? "planned"), rating: Number.isFinite(rating) ? Math.min(10, Math.max(1, rating)) : "", notes: String(form.get("notes") ?? "").trim() };
      if (existing) Object.assign(existing, values);
      else data.games.push({ id: id(), ...values });
    } else if (kind === "meeting") {
      const project = data.projects.find((item) => item.id === parentId);
      if (!project) return;
      project.meetings = Array.isArray(project.meetings) ? project.meetings : [];
      const meeting = project.meetings.find((item) => item.id === recordId);
      const values = { title: String(form.get("title")).trim(), date: String(form.get("date") ?? ""), notes: String(form.get("notes") ?? "").trim(), nextSteps: String(form.get("nextSteps") ?? "").trim() };
      if (meeting) Object.assign(meeting, values);
      else project.meetings.push({ id: id(), ...values });
    }
    saveData();
    dialog.close();
    render();
  });
}

function openTaskForm(recordId, parentId = "") {
  if (!data.projects.length) {
    showToast("请先创建项目，再添加关联任务。");
    return;
  }
  const existing = data.tasks.find((task) => task.id === recordId);
  const editor = openRecordEditor("task-form", existing ? "编辑任务" : "添加任务", "任务属性", `
    ${field("任务名称", "title", existing?.title, { required: true, placeholder: "写下要完成的事情" })}
    ${field("任务说明", "description", existing?.description, { type: "textarea" })}`, `
    ${field("所属项目", "projectId", existing?.projectId ?? parentId, { type: "select", choices: data.projects.map((project) => [project.id, project.name]), required: true })}
    ${field("截止日期", "due", existing?.due, { type: "date" })}
    ${field("优先级", "priority", existing?.priority ?? "中", { type: "select", choices: [["高", "高"], ["中", "中"], ["低", "低"]] })}`);
  editor.addEventListener("submit", (event) => {
    event.preventDefault();
    if (editor.dataset.saving === "true") return;
    const form = new FormData(editor);
    const title = String(form.get("title") ?? "").trim();
    const projectId = String(form.get("projectId") ?? "");
    const status = editor.querySelector(".record-editor-status");
    if (!title || !data.projects.some((project) => project.id === projectId)) {
      status.textContent = title ? "请选择所属项目。" : "请输入任务名称。";
      editor.elements[title ? "projectId" : "title"].focus();
      return;
    }
    const values = { title, projectId, due: String(form.get("due") ?? ""), priority: String(form.get("priority") ?? "中"), description: String(form.get("description") ?? "").trim() };
    const updated = existing
      ? data.tasks.map((task) => task.id === recordId ? { ...task, ...values } : task)
      : [...data.tasks, { id: id(), ...values, done: false }];
    void saveRecordEditor(editor, "tasks", updated, existing ? "任务已更新" : "任务已添加");
  });
}

function openGameProjectForm(projectId) {
  const existing = data.gameProjects.find((project) => project.id === projectId);
  const title = existing ? "重命名游戏项目" : "新建游戏项目";
  dialog.innerHTML = `<form class="dialog-form" id="game-project-form">
    <div class="dialog-header"><h2 id="dialog-title">${title}</h2><button class="dialog-close" type="button" data-action="close-dialog" aria-label="关闭">×</button></div>
    ${field("项目名称", "name", existing?.name, { required: true })}
    <div class="dialog-actions"><button class="button" type="button" data-action="close-dialog">取消</button><button class="button primary" type="submit">保存</button></div>
  </form>`;
  dialog.showModal();
  const form = dialog.querySelector("#game-project-form");
  const input = form.elements.name;
  const submit = form.querySelector('[type="submit"]');
  input.focus();
  input.addEventListener("input", () => input.setCustomValidity(""));
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = input.value.trim();
    const duplicate = data.gameProjects.some((project) => project.id !== projectId && project.name.toLocaleLowerCase() === name.toLocaleLowerCase());
    if (!name || duplicate) {
      input.setCustomValidity(name ? "已存在同名的游戏项目。" : "请输入项目名称。");
      input.reportValidity();
      return;
    }
    const project = { id: existing?.id ?? id(), name };
    const previous = data.gameProjects;
    const updated = existing ? previous.map((item) => item.id === project.id ? project : item) : [...previous, project];
    data.gameProjects = updated;
    submit.disabled = true;
    const saved = await saveData(existing ? "游戏项目已重命名" : "游戏项目已创建");
    if (!saved && data.gameProjects === updated) data.gameProjects = previous;
    if (!dialog.open || !dialog.contains(form)) return;
    if (!saved) {
      submit.disabled = false;
      return;
    }
    dialog.close();
    if (existing) render();
    else location.hash = gameLibraryPath(project);
  });
}

function openRecordEditor(formId, title, propertiesTitle, content, properties, submitLabel = "保存") {
  dialog.innerHTML = `<form class="record-editor" id="${formId}">
    <header class="dialog-header record-editor-header">
      <h2 id="dialog-title">${escapeHtml(title)}</h2>
      <button class="dialog-close" type="button" data-action="close-dialog" aria-label="关闭">×</button>
    </header>
    <div class="record-editor-scroll">
      <section class="record-editor-main" aria-label="编辑内容">${content}</section>
      ${propertiesTitle ? `<section class="record-editor-properties" aria-labelledby="record-properties-title">
        <h3 id="record-properties-title">${escapeHtml(propertiesTitle)}</h3>
        ${properties}
      </section>` : ""}
    </div>
    <footer class="dialog-actions record-editor-footer">
      <span class="record-editor-status" role="status"></span>
      <button class="button" type="button" data-action="close-dialog">取消</button>
      <button class="button primary" type="submit">${escapeHtml(submitLabel)}</button>
    </footer>
  </form>`;
  dialog.showModal();
  const editor = dialog.querySelector(".record-editor");
  editor.dataset.initial = JSON.stringify([...new FormData(editor)]);
  editor.elements.title.focus();
  editor.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      editor.requestSubmit();
    }
  });
  return editor;
}

async function saveRecordEditor(editor, collection, updated, message) {
  if (editor.dataset.saving === "true") return;
  const previous = data[collection];
  data[collection] = updated;
  const submit = editor.querySelector('[type="submit"]');
  const fields = editor.querySelector(".record-editor-scroll");
  const status = editor.querySelector(".record-editor-status");
  editor.dataset.saving = "true";
  submit.disabled = true;
  fields.inert = true;
  status.textContent = "正在保存…";
  const saved = await saveData(message, collection === "notes");
  if (!saved && data[collection] === updated) data[collection] = previous;
  if (!dialog.open || !dialog.contains(editor)) return;
  if (!saved) {
    editor.dataset.saving = "false";
    submit.disabled = false;
    fields.inert = false;
    status.textContent = "云端保存失败，当前修改已保留。请重试。";
    return;
  }
  if (collection === "notes") clearNoteDraft(editor.noteDraft);
  dialog.close();
  render();
}

async function moveNote(recordId, trashed) {
  const note = data.notes.find((item) => item.id === recordId);
  if (!note || Boolean(note.trashed) === trashed) return;
  if (trashed && !confirm(`将笔记「${note.title || note.content.trim().slice(0, 32)}」移入回收站？`)) return;
  const previous = data.notes;
  const updated = previous.map((item) => item === note ? { ...note, trashed } : item);
  data.notes = updated;
  workspaceShell.inert = true;
  try {
    const saved = await saveData(trashed ? "笔记已移入回收站" : "笔记已恢复", true);
    if (data.notes !== updated) return;
    if (!saved) data.notes = previous;
    render();
  } finally {
    workspaceShell.inert = false;
  }
}

function clearNoteDraft(draft) {
  if (!draft?.raw) return;
  try {
    if (localStorage.getItem(draft.key) === draft.raw) localStorage.removeItem(draft.key);
  } catch {
    showToast("浏览器无法清除本页草稿。");
  }
}

function openNoteForm(recordId, draft) {
  const existing = data.notes.find((note) => note.id === recordId && !note.trashed);
  const source = draft || existing;
  const editor = openRecordEditor("note-editor", draft ? "恢复草稿为新笔记" : existing ? "编辑笔记" : "新建笔记", "",
    field("标题", "title", source?.title, { placeholder: "选填，留空使用正文首行" }) +
    field("正文", "content", "\n" + (source?.content ?? ""), { type: "textarea", required: true, placeholder: "写点什么…" }));
  editor.elements.content.focus();
  const newKey = () => `mypage.note-draft.${currentUser.id}.${id()}`;
  editor.noteDraft = draft || { key: newKey(), raw: null };
  editor.addEventListener("input", () => {
    const status = editor.querySelector(".record-editor-status");
    try {
      const previous = editor.noteDraft;
      const key = localStorage.getItem(previous.key) === previous.raw ? previous.key : newKey();
      const raw = JSON.stringify(Object.fromEntries(new FormData(editor)));
      localStorage.setItem(key, raw);
      editor.noteDraft = { key, raw };
      status.textContent = "草稿已保存到本机，尚未同步。";
    } catch {
      status.textContent = "无法暂存草稿，请在关闭前保存。";
    }
  });
  editor.addEventListener("submit", (event) => {
    event.preventDefault();
    const content = editor.elements.content.value;
    if (!content.trim()) {
      editor.querySelector(".record-editor-status").textContent = "请填写笔记正文。";
      return;
    }
    const note = { id: existing?.id ?? id(), title: editor.elements.title.value.trim(), content, date: localDateString() };
    void saveRecordEditor(editor, "notes", [note, ...data.notes.filter((item) => item !== existing)], "笔记已保存");
  });
}

function openArticleForm(recordId = "", categoryId = "", gameProjectId = "") {
  const existing = data.articles.find((article) => article.id === recordId);
  const initialProjectId = existing?.gameProjectId || gameProjectId || data.gameProjects[0].id;
  const projectChoices = data.gameProjects.map((project) => [project.id, project.name]);
  const categoryChoices = data.articleCategories.map((category) => [category.id, category.name]);
  const initialCategory = existing?.category || categoryId || "inspiration";
  if (!categoryChoices.some(([id]) => id === initialCategory)) categoryChoices.push([initialCategory, initialCategory]);
  const statuses = [...new Set([...ARTICLE_STATUSES, existing?.status || "草稿"])];
  const relations = existing?.relations.map((relation) => data.articles.find((article) => article.id === relation)?.title ?? relation).join(", ") ?? "";
  const initialTemplate = data.articleCategories.find((category) => category.id === initialCategory)?.template ?? "";
  const editor = openRecordEditor("article-form", existing ? "编辑资料" : "新建资料", "资料属性", `
        ${field("标题", "title", existing?.title, { required: true, placeholder: "输入资料标题" })}
        <div class="article-editor-toolbar">
          <small>支持 Markdown 和 [[条目名称]]</small>
          <button class="button" type="button" id="article-preview-toggle" aria-controls="article-preview">预览</button>
        </div>
        <div id="article-write">${field("正文", "content", existing?.content ?? initialTemplate, { type: "textarea", placeholder: "从这里开始写…" })}</div>
        <div class="article-reader-body article-editor-preview" id="article-preview" aria-label="正文预览" hidden></div>
  `, `
        ${field("游戏项目", "gameProjectId", initialProjectId, { type: "select", choices: projectChoices, required: true })}
        ${field("分类", "category", initialCategory, { type: "select", choices: categoryChoices, required: true })}
        ${field("状态", "status", existing?.status ?? "草稿", { type: "select", choices: statuses.map((status) => [status, status]) })}
        <details class="article-editor-extra">
          <summary>更多属性</summary>
          ${field("一句话摘要", "summary", existing?.summary, { type: "textarea" })}
          ${field("标签（逗号分隔）", "tags", existing?.tags.join(", "))}
          ${field("关联条目（逗号分隔）", "relations", relations)}
          ${field("年份 / 时间线", "year", existing?.year)}
          ${field("收藏", "favorite", String(Boolean(existing?.favorite)), { type: "select", choices: [["false", "否"], ["true", "是"]] })}
        </details>
  `, "保存资料");
  editor.elements.category.dataset.currentCategory = initialCategory;
  const preview = editor.querySelector("#article-preview");
  const write = editor.querySelector("#article-write");
  const toggle = editor.querySelector("#article-preview-toggle");
  const refreshPreview = () => {
    if (!preview.hidden) preview.innerHTML = renderArticleContent(editor.elements.content.value, editor.elements.gameProjectId.value, escapeHtml);
  };
  toggle.addEventListener("click", () => {
    preview.hidden = !preview.hidden;
    write.hidden = !preview.hidden;
    toggle.textContent = preview.hidden ? "预览" : "返回编辑";
    refreshPreview();
  });
  editor.elements.category.addEventListener("change", (event) => {
    const category = event.target;
    const content = editor.elements.content;
    const previousTemplate = data.articleCategories.find((entry) => entry.id === category.dataset.currentCategory)?.template ?? "";
    if (!content.value.trim() || content.value === previousTemplate) {
      content.value = data.articleCategories.find((entry) => entry.id === category.value)?.template ?? "";
    }
    category.dataset.currentCategory = category.value;
    refreshPreview();
  });
  editor.addEventListener("submit", (event) => {
    event.preventDefault();
    if (editor.dataset.saving === "true") return;
    const form = new FormData(event.currentTarget);
    const now = new Date().toISOString();
    const values = {
      title: String(form.get("title") ?? "").trim(),
      gameProjectId: data.gameProjects.find((project) => project.id === form.get("gameProjectId"))?.id ?? initialProjectId,
      category: String(form.get("category") ?? "inspiration"),
      status: String(form.get("status") ?? "草稿"),
      summary: String(form.get("summary") ?? "").trim(),
      content: String(form.get("content") ?? "").trim(),
      tags: String(form.get("tags") ?? "").split(/[,，、\n]/).map((tag) => tag.trim()).filter(Boolean),
      relations: String(form.get("relations") ?? "").split(/[,，、\n]/).map((item) => item.trim()).filter(Boolean),
      favorite: form.get("favorite") === "true",
      year: String(form.get("year") ?? "").trim(),
      updatedAt: now
    };
    const status = editor.querySelector(".record-editor-status");
    if (!values.title) {
      status.textContent = "请输入资料标题。";
      editor.elements.title.focus();
      return;
    }
    const updated = existing
      ? data.articles.map((article) => article.id === existing.id ? { ...article, ...values } : article)
      : [{ id: id(), ...values, example: false, createdAt: now }, ...data.articles];
    void saveRecordEditor(editor, "articles", updated, existing ? "资料已更新" : "资料已创建");
  });
}

function closeEntryDialog() {
  const editor = dialog.querySelector(".record-editor");
  if (editor?.dataset.saving === "true") return;
  if (editor && JSON.stringify([...new FormData(editor)]) !== editor.dataset.initial && !confirm("还有未保存的修改，确定关闭？")) return;
  dialog.close();
  if (editor?.id === "note-editor") render();
}

function restoreArticle(recordId) {
  const article = data.articleTrash.find((item) => item.id === recordId);
  if (!article) return;
  const restored = normalizeArticle(article);
  data.articleTrash = data.articleTrash.filter((item) => item.id !== recordId);
  data.articles.unshift(restored);
  if (dialog.open) dialog.close();
  saveData("资料已恢复");
  render();
}

function removeRecord(action, recordId, parentId = "") {
  const returnToProjects = action === "delete-project" && location.hash === `#/project/${encodeURIComponent(recordId)}`;
  if (action === "delete-project") {
    const project = data.projects.find((item) => item.id === recordId);
    if (!project || !confirm(`删除“${project.name}”及其任务和会议记录？`)) return;
    data.projects = data.projects.filter((item) => item.id !== recordId);
    data.tasks = data.tasks.filter((item) => item.projectId !== recordId);
  } else if (action === "delete-task") {
    data.tasks = data.tasks.filter((item) => item.id !== recordId);
  } else if (action === "delete-game") {
    const game = data.games.find((item) => item.id === recordId);
    if (!game || !confirm(`删除游戏“${game.title}”？`)) return;
    data.games = data.games.filter((item) => item.id !== recordId);
  } else if (action === "delete-article") {
    const article = data.articles.find((item) => item.id === recordId);
    if (!article || !confirm(`将“${article.title}”移到资料回收站？`)) return;
    data.articles = data.articles.filter((item) => item.id !== recordId);
    data.articleTrash.unshift({ ...article, deletedAt: new Date().toISOString() });
  } else if (action === "delete-meeting") {
    const project = data.projects.find((item) => item.id === parentId);
    if (project) project.meetings = (project.meetings ?? []).filter((item) => item.id !== recordId);
  }
  saveData("已删除");
  if (returnToProjects) location.hash = "#/overview";
  else render();
}

document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const { action, id: recordId = "", projectId = "" } = button.dataset;
  if (action === "auth-switch") renderAuth(button.dataset.mode);
  else if (action === "task-tab") {
    taskTab = recordId;
    for (const tab of button.parentElement.children) {
      tab.setAttribute("aria-selected", String(tab === button));
      tab.tabIndex = tab === button ? 0 : -1;
      document.getElementById(tab.getAttribute("aria-controls")).hidden = tab !== button;
    }
  }
  else if (action === "toggle-workspace-theme") toggleWorkspaceTheme(button);
  else if (action === "import-data") document.querySelector("#data-import-file").click();
  else if (action === "export-data") exportWorkspace();
  else if (action === "sign-out") void supabaseClient.auth.signOut().then(({ error }) => {
    if (error) showToast(`退出登录失败：${error.message}`);
  });
  else if (action === "show-article") showArticle(recordId);
  else if (action === "create-note" || action === "edit-note") openNoteForm(recordId);
  else if (action === "resume-note" || action === "discard-note") {
    const draft = noteDrafts()?.find((item) => item.key === recordId);
    if (!draft) return render();
    if (action === "resume-note") openNoteForm("", draft);
    else if (confirm("确定丢弃这份本机草稿？此操作无法撤销。")) {
      clearNoteDraft(draft);
      render();
    }
  }
  else if (action === "delete-note" || action === "restore-note") void moveNote(recordId, action === "delete-note");
  else if (action === "create-game-project" || action === "rename-game-project") openGameProjectForm(recordId);
  else if (action === "create-article") openArticleForm("", button.dataset.category, projectId);
  else if (action === "edit-article") {
    if (dialog.open) dialog.close();
    openArticleForm(recordId);
  }
  else if (action === "toggle-article-favorite") {
    const article = data.articles.find((item) => item.id === recordId);
    if (article) {
      article.favorite = !article.favorite;
      article.updatedAt = new Date().toISOString();
      saveData(article.favorite ? "已收藏" : "已取消收藏");
      render();
    }
  }
  else if (action === "restore-article") restoreArticle(recordId);
  else if (action === "create-project") openForm("project");
  else if (action === "edit-project") openForm("project", recordId);
  else if (action === "create-task") {
    const parts = location.hash.replace(/^#\/?/, "").split("/");
    openTaskForm("", projectId || (parts[0] === "project" ? decodeURIComponent(parts[1] ?? "") : ""));
  }
  else if (action === "edit-task") openTaskForm(recordId);
  else if (action === "create-game") openForm("game");
  else if (action === "edit-game") openForm("game", recordId);
  else if (action === "create-meeting") openForm("meeting", "", projectId);
  else if (action === "edit-meeting") openForm("meeting", recordId, projectId);
  else if (action.startsWith("delete-")) removeRecord(action, recordId, projectId);
  else if (action === "close-dialog") closeEntryDialog();
});

document.addEventListener("change", (event) => {
  const target = event.target;
  if (target.id === "data-import-file") {
    void importWorkspaceFile(target.files?.[0]).finally(() => { target.value = ""; });
  } else if (target.matches('[data-action="toggle-task"]')) {
    const task = data.tasks.find((item) => item.id === target.dataset.id);
    if (task) {
      task.done = target.checked;
      saveData();
      render();
    }
  } else if (target.id === "game-status-filter") {
    gameStatusFilter = target.value;
    drawGames();
  } else if (target.id === "article-category-filter") {
    articleCategory = target.value;
    drawArticles();
  } else if (target.id === "article-status-filter") {
    articleStatus = target.value;
    drawArticles();
  }
});

document.addEventListener("input", (event) => {
  if (event.target.id === "game-search" || event.target.id === "article-search") {
    const cursor = event.target.selectionStart;
    const isArticleSearch = event.target.id === "article-search";
    if (isArticleSearch) articleQuery = event.target.value;
    else gameQuery = event.target.value;
    if (isArticleSearch) drawArticles();
    else drawGames();
    const search = document.querySelector(isArticleSearch ? "#article-search" : "#game-search");
    search?.focus();
    search?.setSelectionRange(cursor, cursor);
  }
});

window.addEventListener("hashchange", () => {
  taskTab = "pending";
  render();
});
window.addEventListener("keydown", (event) => {
  if (event.target.matches?.('[data-action="task-tab"]') && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
    event.preventDefault();
    const list = event.target.parentElement;
    const next = event.key === "Home" ? list.firstElementChild : event.key === "End" ? list.lastElementChild
      : list.querySelector('[aria-selected="false"]');
    next.focus();
    next.click();
  }
  if (event.key === "Escape" && dialog.open) {
    event.preventDefault();
    closeEntryDialog();
  }
});

document.addEventListener("submit", (event) => {
  if (event.target.id === "auth-form") void handleAuthSubmit(event);
});

void startApp();
