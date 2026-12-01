import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, openOverlay, props, settings, shared, setShared, theme } from "herdr";
import { python } from "./python.js";

/** @typedef {{counts?: Record<string, number>, parts?: Record<string, {input: number, cache: number, output: number}>, status?: string}} Reading */
/** @typedef {{rows: Record<string, Reading>, at: number, error?: boolean}} Snapshot */
const palette = () => /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
const snapshotFor = mode => /** @type {Snapshot | null} */ (shared(key(mode)));

const MOD = "tokei-tokens";
const key = name => MOD + "." + name;
// Dark tints match the five native Tokei tool cards. Use deeper ink on light surfaces.
const AGENTS = [
  ["codex", "Codex", "codex", "#6badfa", "#245597"],
  ["agy", "agy", "antigravity", "#9e85eb", "#60429b"],
  ["opencode", "OpenCode", "opencode", "#8cbfe6", "#34617f"],
  ["pi", "Pi", "pi", "#bd94f2", "#734397"],
  ["cursor", "Cursor", "cursor", "#b8c4e6", "#475777"],
];
const PERIODS = [
  ["today", "今日"], ["yesterday", "昨日"], ["week", "本周"],
  ["last_week", "上周"], ["month", "本月"], ["year", "本年"],
];
const STATUS = { disabled: "未启用", login: "需登录 Cursor", unavailable: "读取失败", pending: "读取中" };
const POPUP_WIDTH = 512, POPUP_HEIGHT = 354;

function compact(n) {
  const short = (scale, suffix) => parseFloat((n / scale).toFixed(1)) + suffix;
  if (n >= 999950000) return short(1e9, "B");
  if (n >= 999950) return short(1e6, "M");
  if (n >= 1000) return short(1e3, "K");
  return String(n);
}

const exact = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
function dateLabel(period) {
  const end = new Date();
  const start = new Date(end);
  if (period === "yesterday") start.setDate(start.getDate() - 1);
  if (period === "week" || period === "last_week") {
    start.setDate(start.getDate() - (start.getDay() + 6) % 7 - (period === "last_week" ? 7 : 0));
    if (period === "last_week") end.setTime(new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6).getTime());
  }
  if (period === "month") start.setDate(1);
  if (period === "year") start.setMonth(0, 1);
  const format = d => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(v => String(v).padStart(2, "0")).join(".");
  const first = format(start), last = format(end);
  return period === "yesterday" || first === last ? first : first + " – " + last;
}

function ink(bg, dark, light) {
  const hex = parseInt((bg || "").slice(1, 7), 16);
  const luma = (hex >> 16) * 0.299 + ((hex >> 8) & 255) * 0.587 + (hex & 255) * 0.114;
  return luma >= 150 ? light : dark;
}
function icon(asset, size, tint) {
  const path = "icons/" + asset + ".svg";
  // Codex has a solid tile with a colored mark on top. A single SVG mask loses the mark.
  const el = asset === "codex" ? image(path) : svg(path).text_color(tint);
  return el.size(size).flex_none();
}

function reading(id) {
  const cursor = id === "cursor";
  if (cursor && !shared(key("cursor-enabled"))) return { status: "disabled" };
  const snapshot = snapshotFor(cursor ? "cursor" : "local");
  const row = snapshot?.rows?.[id];
  if (!row) return { status: snapshot?.error ? "unavailable" : "pending" };
  const stale = snapshot.error || Date.now() / 1000 - snapshot.at > (cursor ? 660 : 100);
  return stale && row.counts ? { ...row, status: "stale" } : row;
}

export default class TokenUsage extends View {
  init(_props, cx) {
    this.period = "today";
    this.running = new Set();
    if (checking() || props()?.overlay) return;
    this.refresh("local", cx);
    if (shared(key("cursor-enabled"))) this.refresh("cursor", cx);
    cx.timer.every(30000, tick => {
      this.refresh("local", tick);
      const cursor = snapshotFor("cursor");
      if (shared(key("cursor-enabled")) && (!cursor || Date.now() / 1000 - cursor.at >= 300))
        this.refresh("cursor", tick);
    });
  }

  refresh(mode, cx) {
    if (this.running.has(mode)) return;
    this.running.add(mode);
    const home = appHome();
    cx.spawn(async task => {
      let next;
      try {
        const result = await exec(python, [home + "/mods/" + MOD + "/collect.py", mode,
          home + "/data/" + MOD], { timeout: mode === "cursor" ? 300000 : 120000 });
        if (result.code !== 0) throw new Error("collector failed");
        next = JSON.parse(result.stdout);
        if (!next.rows || !Number.isFinite(next.at)) throw new Error("invalid token snapshot");
      } catch {
        const previous = snapshotFor(mode);
        next = { rows: mode === "local" ? previous?.rows : {}, at: Date.now() / 1000, error: true };
      } finally {
        this.running.delete(mode);
      }
      if (mode === "local" || shared(key("cursor-enabled"))) setShared(key(mode), next);
      task.notify();
    });
  }

  render() {
    return props()?.overlay ? this.details() : this.bar();
  }

  bar() {
    const t = palette();
    const bar = h_flex().id("token-status").size_full().px(10).gap(8).items_center().overflow_hidden()
      .bg(t.chrome).border_t(1).border_color(t.border).cursor_pointer().text_size(12)
      .role("button").tooltip("查看各 Agent 的 Token 用量")
      .on_size_change((size, cx) => {
        const narrow = size.width < 540;
        if (this.narrow !== narrow) { this.narrow = narrow; cx.notify(); }
      })
      .on_mouse_down("left", (event, cx) => {
        this.anchor = { x: event.position.x - event.local_position.x, y: event.position.y - event.local_position.y };
        cx.stop_propagation();
      })
      .on_click(() => {
        const z = Number(settings()?.zoom) || 1;
        const b = this.anchor;
        openOverlay({ mod: MOD, kind: "popup", frame: "none", width: POPUP_WIDTH, height: POPUP_HEIGHT,
          at: b ? { x: b.x, y: Math.max(0, b.y - (POPUP_HEIGHT + 6) * z) } : "pointer" });
      })
      .child(div().whitespace_nowrap().text_color(t.foreground).child("今日 Token"));
    for (const [id, name, asset, dark, light] of AGENTS) {
      const row = reading(id), n = row.counts?.today;
      const tint = n > 0 ? ink(t.chrome, dark, light) : t.muted;
      const value = n == null ? (row.status === "pending" ? "…" : "—")
        : (row.status === "stale" ? "≈" : "") + compact(n);
      const detail = n == null ? STATUS[row.status] : (row.status === "stale" ? "上次 " : "") + exact(n) + " Token";
      const segment = h_flex().id("bar-" + id).flex_none().gap(4).items_center()
        .tooltip(name + " · " + detail).child(icon(asset, 13, tint));
      if (!this.narrow) segment.child(div().text_color(t.muted).child(name));
      bar.child(div().flex_none().h(12).w(1).bg(t.border))
        .child(segment.child(div().font_semibold().text_color(tint).child(value)));
    }
    return bar;
  }

  cursorControl(t) {
    const enabled = Boolean(shared(key("cursor-enabled")));
    return div().id("cursor-access").role("button").cursor_pointer().px(8).py(2)
      .border(1).border_color(t.border).text_size(11).text_color(t.foreground)
      .hover(el => el.border_color(t.accent).text_color(t.accent))
      .on_click((_e, cx) => {
        setShared(key("cursor"), null);
        setShared(key("cursor-enabled"), !enabled);
        if (!enabled) this.refresh("cursor", cx);
        cx.notify();
      }).child(enabled ? "关闭采集" : "启用采集");
  }

  agentCard(r, t) {
    const heading = h_flex().items_center().gap(7).child(icon(r.asset, 17, r.tint))
      .child(div().font_semibold().text_size(14).child(r.name));
    if (r.id === "cursor") heading.child(this.cursorControl(t));
    const card = v_flex().id("card-" + r.id).flex_1().min_w(0).gap(7).p(11)
      .border(1).border_color(t.border).bg(t.surface).child(heading)
      .child(h_flex().gap(6).items_baseline()
        .child(div().font_semibold().text_size(r.n >= 1e9 ? 18 : 25).text_color(r.tint).child(exact(r.n)))
        .child(div().text_size(11).text_color(t.muted).child("Token")));
    if (r.status === "stale") card.child(div().text_size(11).text_color(t.muted).child("上次读数"));
    if (r.parts) {
      const metrics = h_flex().w_full().pt(6).border_t(1).border_color(t.border);
      for (const [key, title] of [["input", "输入"], ["cache", "缓存"], ["output", "输出"]]) {
        const n = r.parts[key];
        metrics.child(v_flex().id(r.id + "-" + key).flex_1().min_w(0)
          .tooltip(title + " · " + exact(n) + " Token")
          .child(div().text_size(11).text_color(t.muted).child(title))
          .child(div().text_size(12).child(n < 100000 ? exact(n) : compact(n))));
      }
      card.child(metrics);
    }
    return card;
  }

  details() {
    const t = palette();
    const rows = AGENTS.map(([id, name, asset, dark, light]) => {
      const row = reading(id);
      return { id, name, asset, tint: ink(t.surface, dark, light), n: row.counts?.[this.period],
        parts: row.parts?.[this.period], status: row.status };
    });
    const tabs = h_flex().w_full().flex_none().gap(3);
    for (const [period, label] of PERIODS) {
      const active = this.period === period;
      tabs.child(h_flex().id("period-" + period).role("button").flex_1().h(28).justify_center().items_center()
        .bg(active ? t.accent : t.chrome).border(1).border_color(active ? t.accent : t.border)
        .cursor_pointer().text_size(12).text_color(active ? t.accent_foreground : t.foreground)
        .hover(el => el.border_color(t.accent))
        .on_click((_e, cx) => { this.period = period; cx.notify(); }).child(label));
    }
    const content = v_flex().id("agent-cards").w_full().flex_1().min_h(0).gap(8).overflow_y_scroll();
    const active = rows.filter(r => r.n > 0).sort((a, b) => b.n - a.n);
    for (let i = 0; i < active.length; i += 2) {
      const pair = h_flex().w_full().flex_none().items_stretch().gap(8).child(this.agentCard(active[i], t));
      if (active[i + 1]) pair.child(this.agentCard(active[i + 1], t));
      content.child(pair);
    }
    const idle = rows.filter(r => !r.n);
    if (idle.length) {
      const list = v_flex().w_full().flex_none().px(10).bg(t.chrome).border(1).border_color(t.border);
      for (const [i, r] of idle.entries()) {
        const row = h_flex().w_full().h(32).gap(7).items_center();
        if (i) row.border_t(1).border_color(t.border);
        row.child(icon(r.asset, 14, t.muted))
          .child(div().flex_1().text_size(12).text_color(t.foreground).child(r.name))
          .child(div().text_size(12).text_color(t.muted)
            .child(r.n === 0 ? (r.status === "stale" ? "上次 0 Token" : "0 Token") : STATUS[r.status] ?? "—"));
        if (r.id === "cursor") row.child(this.cursorControl(t));
        list.child(row);
      }
      content.child(list);
    }
    return v_flex().id("token-detail").size_full().p(12).gap(10).rounded(0).border(1)
      .border_color(t.input).bg(t.popover).text_color(t.foreground)
      .child(h_flex().w_full().flex_none().items_center().justify_between()
        .child(div().text_size(17).font_semibold().child("Token 用量"))
        .child(div().text_size(12).text_color(t.muted).child(dateLabel(this.period))))
      .child(tabs).child(content);
  }
}
