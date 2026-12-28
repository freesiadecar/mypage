const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const vm = require("node:vm");

const appSource = readFileSync(`${__dirname}/../app.js`, "utf8");

function loadLibrary(initialHash = "") {
  const elements = new Map(["#app", "#entry-dialog", "#auth-root", "#workspace-shell", "#profile-email", "#save-label", ".save-indicator", "#nav-task-count"]
    .map((selector) => [selector, { classList: { toggle() {} } }]));
  const location = { hash: initialHash, pathname: "/mypage/", search: "" };
  const context = vm.createContext({
    location,
    history: { replaceState: (_state, _title, url) => { location.hash = new URL(url, "https://example.test").hash; } },
    renderHome: () => "我的工具",
    window: {
      addEventListener() {},
      MYPAGE_SUPABASE_CONFIG: { url: "https://example.test", publishableKey: "test" },
      supabase: { createClient: () => ({ from: () => ({ select() { return this; }, eq() { return this; }, async maybeSingle() { return { data: { data: context.fixture } }; } }) }) }
    },
    document: { querySelector: (selector) => elements.get(selector), querySelectorAll: () => [], addEventListener() {} },
    fixture: {
      format: "jieshu-site-json-export",
      structure: { categories: [
        { id: "world", name: "世界观", template: "## 世界背景" },
        { id: "system", name: "玩法设计", template: "## 核心循环" },
        { id: "custom", name: "待整理" }
      ] },
      settings: { projectName: "测试设定集", note: "一段便笺" },
      entries: [
        { id: "world", title: "群岛", category: "world", year: "2", content: "## 开端\n- [[核心]]\n- <script>" },
        { id: "mechanic", title: "核心", category: "system", year: "10", favorite: true }
      ],
      trash: [{ id: "removed", title: "废弃资料", status: "完善中", deletedAt: "2026-11-30" }]
    }
  });
  vm.runInContext(appSource.replace(/\bvoid startApp\(\);\s*$/, ""), context);
  vm.runInContext("data = normalizeWorkspace(fixture)", context);
  return { context, elements };
}

test("旧标签页保存任务不会覆盖另一页的笔记，连续保存使用最新版本", async () => {
  let row = null;
  async function openTab() {
    const { context } = loadLibrary("#/notes");
    context.showToast = () => {};
    context.table = () => ({
      select() { return this; },
      eq(key, value) { if (key === "updated_at") this.expected = value; return this; },
      update(value) { this.change = value; return this; },
      insert(value) { assert.equal(row, null); this.change = value; return this; },
      async maybeSingle() {
        if (this.change) {
          if (row && row.updated_at !== this.expected) return { data: null };
          row = structuredClone(this.change);
        }
        return { data: structuredClone(row) };
      }
    });
    vm.runInContext("supabaseClient.from = table", context);
    await context.handleSession({ user: { id: "demo" } });
    return context;
  }
  const first = await openTab();
  const stale = await openTab();
  vm.runInContext('data.notes.push({ id: "n", content: "内容" })', first);
  assert.equal(await first.saveData("保存笔记", true), true);
  assert.equal(await first.saveData(), true);
  vm.runInContext('data.tasks.push({ id: "t" })', stale);
  assert.equal(await stale.saveData(), false);
  assert.equal(row.data.notes[0].content, "内容");
  assert.equal(row.data.tasks.length, 0);
});

test("旧工作台默认没有笔记，笔记重新加载后保留换行并安全显示", () => {
  const { context, elements } = loadLibrary("#/notes");
  context.render();
  assert.match(elements.get("#app").innerHTML, /还没有云端笔记/);
  const note = { id: "n1", title: "", content: "<标题>\n正文 & 内容", date: "2026-12-28" };
  context.fixture = { projects: [], tasks: [], notes: [note] };
  vm.runInContext("data = normalizeWorkspace(fixture)", context);
  assert.equal(vm.runInContext("hasRecords(data)", context), true);
  assert.equal(vm.runInContext("data.notes[0].content", context), note.content);
  context.render();
  assert.match(elements.get("#app").innerHTML, /<ul class="note-list"><li>[\s\S]*&lt;标题&gt;[\s\S]*正文 &amp; 内容/);
  note.trashed = true;
  vm.runInContext("data = normalizeWorkspace(fixture)", context);
  assert.doesNotMatch(context.renderNotes(), /&lt;标题&gt;/);
  assert.match(context.renderNotes(true), /&lt;标题&gt;[\s\S]*restore-note/);
});

test("本机草稿按账号隔离，清理时保留另一页的修改", () => {
  const { context } = loadLibrary("#/notes");
  const key = "mypage.note-draft.u.1";
  const raw = JSON.stringify({ title: "草稿", content: "第一版" });
  context.localStorage = { [key]: raw, "mypage.note-draft.v.1": raw,
    getItem(k) { return this[k]; }, removeItem(k) { delete this[k]; } };
  vm.runInContext('currentUser = {id:"u"}', context);
  const drafts = context.noteDrafts();
  assert.equal(drafts.length, 1);
  context.localStorage[key] = JSON.stringify({ title: "草稿", content: "第二版" });
  context.clearNoteDraft(drafts[0]);
  assert.equal(context.noteDrafts()[0].content, "第二版");
  context.clearNoteDraft(context.noteDrafts()[0]);
  assert.equal(context.noteDrafts().length, 0);
});

test("界书数据按分类组织，便笺、模板与回收站状态保留", () => {
  const { context } = loadLibrary();
  const project = context.gameProjectForRoute(["games", "project", "untitled"]);
  const overview = context.renderGames("overview", undefined, project);
  assert.match(overview, /我的收藏[\s\S]*故事时间线[\s\S]*回收站/);
  assert.match(overview, /测试设定集[\s\S]*一段便笺/);
  assert.match(overview, /游戏开发[\s\S]*#\/games\/project\/untitled\/category\/system[\s\S]*世界设定[\s\S]*#\/games\/project\/untitled\/category\/world[\s\S]*其他分类/);
  const category = vm.runInContext("data.articleCategories.find((entry) => entry.id === 'system')", context);
  assert.equal(category.template, "## 核心循环");
  assert.match(context.renderGames("category", category), /data-action="create-article" data-category="system"/);
  assert.match(context.renderArticleTrash(), /废弃资料[\s\S]*完善中/);
});

test("恢复会话和登录后保留游戏项目列表及项目详情链接", async () => {
  const session = { user: { id: "test-user" } };
  const signedIn = loadLibrary("#/games");
  await signedIn.context.handleSession(session);
  assert.equal(signedIn.context.location.hash, "#/games");
  assert.match(signedIn.elements.get("#app").innerHTML, /<h1>游戏项目<\/h1>/);

  const signingIn = loadLibrary("#/games/project/untitled");
  await signingIn.context.handleSession(null);
  assert.match(signingIn.elements.get("#auth-root").innerHTML, /登录工作台/);
  await signingIn.context.handleSession(session);
  assert.equal(signingIn.context.location.hash, "#/games/project/untitled");
  assert.match(signingIn.elements.get("#app").innerHTML, /<h1>untitled<\/h1>/);

  const defaultPage = loadLibrary();
  await defaultPage.context.handleSession(session);
  assert.equal(defaultPage.context.location.hash, "#/home");
  assert.equal(defaultPage.elements.get("#app").innerHTML, "我的工具");
});

test("工作项目概览同页展示全部项目，侧栏只显示当前工具的导航", () => {
  const { context, elements } = loadLibrary("#/overview");
  const work = { dataset: { tool: "work" } };
  const library = { dataset: { tool: "library" } };
  context.document.querySelectorAll = (selector) => selector === ".sidebar-nav [data-tool]" ? [work, library] : [];
  vm.runInContext(`data.projects = Array.from({ length: 5 }, (_, i) => ({ id: "work-" + i, name: "项目 " + i }))`, context);
  context.render();
  const overview = elements.get("#app").innerHTML;
  assert.equal((overview.match(/class="project-card"/g) ?? []).length, 5);
  assert.match(overview, /项目概览[\s\S]*5 个项目[\s\S]*href="#\/project\/work-4"/);
  assert.equal(work.hidden, false);
  assert.equal(library.hidden, true);

  context.location.hash = "#/projects";
  context.render();
  assert.equal(elements.get("#app").innerHTML, overview);

  vm.runInContext(`data.tasks = [
    { id: "finished", projectId: "work-4", title: "已验收", done: true },
    { id: "task-for-four", projectId: "work-4", title: "项目四的任务" },
    { id: "task-for-zero", projectId: "work-0", title: "别的项目任务" }
  ]`, context);
  context.location.hash = "#/project/work-4";
  context.render();
  const detail = elements.get("#app").innerHTML;
  assert.match(detail, /aria-selected="true"[^>]*>未完成（1）[\s\S]*aria-selected="false"[^>]*>已完成（1）/);
  assert.match(detail, /id="tasks-pending"[^>]*>[\s\S]*项目四的任务[\s\S]*id="tasks-done"[^>]*hidden>[\s\S]*已验收/);
  assert.doesNotMatch(detail, /别的项目任务/);

  context.location.hash = "#/games";
  context.render();
  assert.equal(work.hidden, true);
  assert.equal(library.hidden, false);
});

test("任务编辑保留完成状态，新建任务归入所选项目", () => {
  const { context } = loadLibrary();
  vm.runInContext(`data.projects = [{ id: "p1", name: "项目一" }, { id: "p2", name: "项目二" }];
    data.tasks = [{ id: "t1", projectId: "p1", title: "原任务", description: "原说明", done: true }];`, context);
  let layout, submit, pending;
  const status = {};
  context.openRecordEditor = (...args) => {
    layout = args;
    return { dataset: {}, querySelector: () => status, addEventListener: (_event, handler) => { submit = handler; } };
  };
  context.saveRecordEditor = (_editor, collection, records) => { pending = { collection, records }; };
  context.FormData = class { get(key) { return { title: "任务", projectId: "p2", description: "任务说明", priority: "高" }[key]; } };

  context.openTaskForm("t1");
  assert.match(layout[3], /任务名称[\s\S]*任务说明[\s\S]*原说明/);
  assert.match(layout[4], /<option value="p1" selected>/);
  submit({ preventDefault() {} });
  assert.equal(pending.collection, "tasks");
  assert.equal(pending.records[0].id, "t1");
  assert.equal(pending.records[0].done, true);
  assert.equal(pending.records[0].projectId, "p2");

  context.openTaskForm("", "p2");
  assert.match(layout[4], /<option value="p2" selected>/);
  submit({ preventDefault() {} });
  assert.equal(pending.records.length, 2);
  assert.equal(pending.records[1].done, false);
  assert.equal(pending.records[1].description, "任务说明");
});

test("游戏资料站入口只列出项目，资料和分类在各项目页显示", () => {
  const { context } = loadLibrary();
  vm.runInContext("data.gameProjects.push({ id: 'second', name: '第二款游戏' })", context);
  const directory = context.renderGames("overview");
  assert.match(directory, /新建游戏项目[\s\S]*href="#\/games\/project\/untitled"[\s\S]*href="#\/games\/project\/second"/);
  assert.match(directory, /<svg width="20" height="20" viewBox=/);
  assert.doesNotMatch(directory, /library-nav|我的收藏|世界观|群岛|第二款游戏[\s\S]*最近更新/);
  const project = context.gameProjectForRoute(["games", "project", "untitled"]);
  const overview = context.renderGames("overview", undefined, project);
  assert.match(overview, /href="#\/games">所有游戏项目[\s\S]*世界观[\s\S]*群岛/);
  assert.doesNotMatch(overview, /data-action="create-game-project"|第二款游戏/);
});

test("收藏与分类筛选、时间线和正文内链都使用导入条目", () => {
  const { context, elements } = loadLibrary();
  const count = {};
  const list = { dataset: { view: "favorites", category: "" } };
  elements.set("#article-results", list);
  elements.set("#article-count", count);
  context.drawArticles();
  assert.match(list.innerHTML, /核心/);
  assert.doesNotMatch(list.innerHTML, /群岛/);
  assert.equal(count.textContent, "1 条资料");
  list.dataset = { view: "category", category: "world" };
  context.drawArticles();
  assert.match(list.innerHTML, /群岛/);
  assert.match(context.renderArticleTimeline(), /<h3>2<\/h3>[\s\S]*<h3>10<\/h3>/);
  const article = vm.runInContext("data.articles[0]", context);
  assert.equal(context.articleReferences(article).join(","), "核心");
  const content = context.renderArticleContent(article.content);
  assert.match(content, /<h3>开端<\/h3><ul><li><button[^>]+data-id="mechanic">核心<\/button>/);
  assert.match(content, /&lt;script&gt;/);
  assert.doesNotMatch(content, /<script>/);
  const preview = context.renderArticleContent(article.content, article.gameProjectId, context.escapeHtml);
  assert.match(preview, /<li>核心<\/li>/);
  assert.doesNotMatch(preview, /<button|<script>/);
});

test("旧备份归入 untitled，重命名和重新读取备份时保留项目归属", () => {
  const { context, elements } = loadLibrary();
  vm.runInContext(`data = normalizeWorkspace({ ...data, gameProjects: undefined,
    articles: data.articles.map((article) => ({ ...article, gameProjectId: undefined })),
    articleTrash: data.articleTrash.map((article) => ({ ...article, gameProjectId: undefined })) })`, context);
  assert.match(context.renderGameProjectFolders(), /#\/games\/project\/untitled[\s\S]*untitled[\s\S]*2 条/);
  assert.equal(vm.runInContext("[...data.articles, ...data.articleTrash].every((article) => article.gameProjectId === 'untitled')", context), true);
  vm.runInContext(`data.gameProjects[0].name = '群岛项目';
    data.gameProjects.push({ id: 'second', name: '另一款游戏' });
    data.articles.push(normalizeArticle({ id: 'other-core', title: '核心', gameProjectId: 'second', year: '40', favorite: true }));
    data = normalizeWorkspace(JSON.stringify(data));`, context);
  const oldProject = context.gameProjectForRoute(["games", "project", "untitled"]);
  const newProject = context.gameProjectForRoute(["games", "project", "second"]);
  assert.equal(oldProject.name, "群岛项目");
  assert.match(context.renderGames("overview", undefined, oldProject), /群岛项目[\s\S]*#\/games\/project\/untitled\/category\/world/);
  assert.doesNotMatch(context.renderArticleTimeline(oldProject), /40/);
  assert.doesNotMatch(context.renderArticleTrashList(newProject), /废弃资料/);
  assert.match(context.renderArticleTrashList(oldProject), /废弃资料/);
  const list = { dataset: { view: "favorites", gameProjectId: "second" } };
  elements.set("#article-results", list);
  elements.set("#article-count", {});
  context.drawArticles();
  assert.match(list.innerHTML, /data-id="other-core"/);
  assert.doesNotMatch(list.innerHTML, /data-id="mechanic"/);
  assert.match(context.articleReference("核心", undefined, "second"), /data-id="other-core"/);
});

test("重复导入界书只添加新条目，并保留其他游戏项目和回收站", () => {
  const { context } = loadLibrary();
  const merged = vm.runInContext(`mergeJieshuArticles(data, normalizeWorkspace({ ...fixture, entries: [
    { id: 'world', title: '不同的标题' }, { id: 'removed', title: '回收站的旧条目' }, { id: 'new', title: '新资料' }
  ] }), 'second')`, context);
  assert.equal(merged.articles.map((article) => article.title).join(","), "群岛,核心,新资料");
  assert.equal(merged.articles.find((article) => article.id === "new").gameProjectId, "second");
  assert.equal(merged.articleTrash.length, 1);
  assert.equal(merged.articleTrash[0].gameProjectId, "untitled");
});
