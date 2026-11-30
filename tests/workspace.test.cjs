const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const vm = require("node:vm");

const workspace = readFileSync(`${__dirname}/../workspace.js`, "utf8");
const app = readFileSync(`${__dirname}/../app.js`, "utf8");

function loadWorkspace() {
  const storage = new Map();
  const launcher = { innerHTML: "" };
  const context = vm.createContext({
    URL,
    location: { href: "https://example.test/mypage/#/home" },
    currentUser: { id: "first-user" },
    document: { body: { dataset: {} } },
    app: { querySelector: () => launcher },
    localStorage: { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) }
  });
  vm.runInContext(app.slice(app.indexOf("function escapeHtml("), app.indexOf("function id(")), context);
  vm.runInContext(workspace, context);
  return { context, launcher };
}

test("default entries keep both existing routes and reject unsafe destinations", () => {
  const { context } = loadWorkspace();
  const home = context.renderHome();
  assert.match(home, /href="#\/overview"[\s\S]*项目罗盘/);
  assert.match(home, /href="#\/games"[\s\S]*游戏创作资料站/);
  assert.equal(context.toolHref("notes.html"), "https://example.test/mypage/notes.html");
  assert.equal(context.toolHref("https://example.org/notes"), "https://example.org/notes");
  assert.equal(context.toolHref("jav\tascript:alert(1)"), null);
  assert.equal(context.toolHref("data:text/html,example"), null);
});

test("entry changes preserve category ordering, hide empty categories and stay scoped to the account", () => {
  const { context, launcher } = loadWorkspace();
  const entry = { name: "<笔记>", description: "开发记录", category: "工作", icon: "grid", path: "notes.html", order: 5 };
  assert.equal(context.writeToolChange("notes", entry), true);
  assert.match(launcher.innerHTML, /&lt;笔记&gt;[\s\S]*项目罗盘/);
  assert.equal(context.writeToolChange("notes", { ...entry, order: 15 }), true);
  assert.match(launcher.innerHTML, /项目罗盘[\s\S]*&lt;笔记&gt;/);

  const games = context.registeredTools().find((tool) => tool.id === "game-creation-library");
  assert.equal(context.writeToolChange(games.id, { ...games, hidden: true }), true);
  assert.doesNotMatch(launcher.innerHTML, /<h2>创作<\/h2>/);
  assert.equal(context.registeredTools().find((tool) => tool.id === games.id).hidden, true);
  assert.equal(context.writeToolChange(games.id, games), true);
  assert.match(launcher.innerHTML, /游戏创作资料站/);

  assert.equal(context.writeToolChange("notes", null), true);
  assert.equal(context.writeToolChange(games.id, null), true);
  assert.doesNotMatch(launcher.innerHTML, /笔记|游戏创作资料站/);
  context.currentUser = { id: "second-user" };
  assert.match(context.renderToolGroups(), /游戏创作资料站/);
});
