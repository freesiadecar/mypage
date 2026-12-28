const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const vm = require("node:vm");

const workspace = readFileSync(`${__dirname}/../workspace.js`, "utf8");
const app = readFileSync(`${__dirname}/../app.js`, "utf8");

function loadWorkspace() {
  const storage = new Map();
  const context = vm.createContext({
    URL,
    location: { href: "https://example.test/mypage/#/home" },
    currentUser: { id: "first-user" },
    document: { body: { dataset: {} } },
    localStorage: { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) }
  });
  vm.runInContext(app.slice(app.indexOf("function escapeHtml("), app.indexOf("function id(")), context);
  vm.runInContext(workspace, context);
  return { context, storage };
}

test("default entries link to projects, notes and games and reject unsafe destinations", () => {
  const { context } = loadWorkspace();
  const home = context.renderHome();
  assert.match(home, /href="#\/overview"[\s\S]*项目罗盘/);
  assert.match(home, /<h2>日常<\/h2>\s*<div class="home-grid">\s*<a class="home-card" href="#\/notes">[\s\S]*记事本/);
  assert.match(home, /href="#\/games"[\s\S]*游戏创作资料站/);
  assert.doesNotMatch(home, /管理入口|添加工具/);
  assert.equal(context.toolHref("notes.html"), "https://example.test/mypage/notes.html");
  assert.equal(context.toolHref("https://example.org/notes"), "https://example.org/notes");
  assert.equal(context.toolHref("jav\tascript:alert(1)"), null);
  assert.equal(context.toolHref("data:text/html,example"), null);
});

test("previously saved entries keep their order, visibility and account scope", () => {
  const { context, storage } = loadWorkspace();
  const entry = { name: "<笔记>", description: "开发记录", category: "工作", icon: "grid", path: "notes.html", order: 5 };
  const games = context.registeredTools().find((tool) => tool.id === "game-creation-library");
  storage.set("mypage.tool-entries.v1.first-user", JSON.stringify({ notes: entry, [games.id]: { ...games, hidden: true } }));
  assert.match(context.renderToolGroups(), /&lt;笔记&gt;[\s\S]*项目罗盘/);
  assert.doesNotMatch(context.renderToolGroups(), /<h2>创作<\/h2>/);
  context.currentUser = { id: "second-user" };
  assert.match(context.renderToolGroups(), /游戏创作资料站/);
  assert.doesNotMatch(context.renderToolGroups(), /笔记/);
});
