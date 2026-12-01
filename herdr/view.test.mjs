import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

// Keep a small element tree so tests can operate the same click handlers as Herdr.
function element() {
  const node = { children: [], events: {} };
  const proxy = new Proxy(node, { get(target, name) {
    if (name in target && typeof target[name] !== "object") return target[name];
    return (...args) => {
      if (name === "id") target.key = args[0];
      if (name === "child") target.children.push(args[0]);
      if (name === "children") target.children.push(...args[0]);
      if (name.startsWith("on_")) target.events[name] = args.at(-1);
      return proxy;
    };
  } });
  // Expose the backing tree separately from chainable child/children methods.
  trees.set(proxy, node);
  return proxy;
}
const trees = new WeakMap();
function walk(view, visit) {
  const node = trees.get(view);
  if (!node) return visit(view);
  visit(node);
  for (const child of node.children) walk(child, visit);
}

test("status, six period clicks and opt-in Cursor use the installed view", async () => {
  const values = new Map(), calls = [], tasks = [];
  let overlay = null, checks = true;
  const cx = { notify() {}, timer: { every() {} }, spawn(fn) { tasks.push(fn(cx)); } };
  const rows = { codex: { counts: { today: 1234, yesterday: 2, week: 3, last_week: 4, month: 5, year: 6 } } };
  rows.codex.parts = { today: { input: 1000, output: 200, cache: 34 } };
  rows.agy = { counts: { today: 0 } };
  const source = readFileSync(new URL("./tokei-tokens/main.js", import.meta.url), "utf8");
  const mod = new vm.SourceTextModule(source);
  const hosts = {
    "gpui-kit": { View: class {}, div: element, svg: element, image: element },
    "gpui-base": { h_flex: element, v_flex: element },
    "./python.js": { python: "python3" },
    herdr: { shared: k => values.get(k), setShared: (k, v) => values.set(k, v),
      appHome: () => "/test", checking: () => checks, props: () => ({ overlay }),
      settings: () => ({}), theme: () => ({}), openOverlay: spec => { overlay = spec.mod; },
      exec: async (_cmd, args) => { calls.push(args[1]); return { code: 0,
        stdout: JSON.stringify({ at: Date.now() / 1000, rows: args[1] === "local" ? rows : { cursor: { status: "login" } } }) }; } },
  };
  await mod.link(name => new vm.SyntheticModule(Object.keys(hosts[name]), function () {
    for (const [k,v] of Object.entries(hosts[name])) this.setExport(k,v);
  }));
  await mod.evaluate();
  const bar = new mod.namespace.default();
  bar.init({}, cx);
  assert.deepEqual(calls, []);
  checks = false;
  bar.init({}, cx);
  await Promise.all(tasks);
  const render = view => {
    const ids = {}, labels = [];
    walk(view.render(), x => { if (typeof x === "string") labels.push(x); else if (x.key) ids[x.key] = x; });
    return { ids, labels };
  };
  const row = values.get("tokei-tokens.local").rows.codex;
  const status = render(bar);
  assert.ok(status.labels.includes("0"));
  assert.ok(status.labels.includes("…"));
  assert.ok(status.labels.includes("—"));
  row.status = "stale";
  assert.ok(render(bar).labels.includes("≈1.2K"));
  delete row.status;
  assert.ok(status.labels.includes("1.2K"));
  status.ids["token-status"].events.on_click();
  assert.equal(overlay, "tokei-tokens");
  const panel = new mod.namespace.default();
  panel.init({}, cx);
  const today = render(panel);
  for (const label of ["输入", "缓存", "输出", "1,000", "200", "34", "0 Token", "未启用"])
    assert.ok(today.labels.includes(label), label);
  assert.ok(today.ids["card-codex"]);
  assert.ok(!today.ids["card-agy"]);
  for (const [range, count] of Object.entries(rows.codex.counts)) {
    render(panel).ids["period-" + range].events.on_click(null, cx);
    assert.ok(render(panel).labels.includes(count.toLocaleString("en-US")));
  }
  assert.deepEqual(calls, ["local"]);
  render(panel).ids["cursor-access"].events.on_click(null, cx);
  await Promise.all(tasks);
  assert.ok(render(panel).labels.includes("需登录 Cursor"));
  assert.deepEqual(calls, ["local", "cursor"]);
});
