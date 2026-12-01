import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, openOverlay, props, settings, shared, setShared, theme } from "herdr";
import { python } from "./python.js";

/** @typedef {{counts?: Record<string, number>, status?: string}} Reading */
/** @typedef {{rows: Record<string, Reading>, at: number, error?: boolean}} Snapshot */
const palette = () => /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
const snapshotFor = mode => /** @type {Snapshot | null} */ (shared(key(mode)));

const MOD = "tokei-tokens";
const key = name => MOD + "." + name;
const AGENTS = [
  ["codex", "Codex", "ansi4"], ["agy", "agy", "ansi5"], ["opencode", "OpenCode", "ansi2"],
  ["pi", "Pi", "ansi3"], ["cursor", "Cursor", "ansi6"],
];
const PERIODS = [
  ["today", "今日"], ["yesterday", "昨日"], ["week", "本周"],
  ["last_week", "上周"], ["month", "本月"], ["year", "本年"],
];
const SHORT = { codex: "Cx", agy: "agy", opencode: "OC", pi: "Pi", cursor: "Cu" };
const STATUS = { disabled: "未启用", login: "需登录 Cursor", unavailable: "读取失败", pending: "读取中" };

const POPUP_HEIGHT = 304;

function compact(n) {
  if (n >= 100000000) return (n / 100000000).toFixed(1) + "亿";
  if (n >= 1000000) return (n / 1000000).toFixed(1) + "M";
  if (n >= 1000) return (n / 1000).toFixed(0) + "K";
  return String(n);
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
    return h_flex().id("token-status").size_full().px(10).gap(10).items_center().overflow_hidden()
      .bg(t.chrome).border_t(1).border_color(t.border).cursor_pointer().text_size(12)
      .hover(el => el.bg(t.hover)).role("button").tooltip("查看各 Agent 的 Token 用量")
      .on_size_change((size, cx) => {
        const narrow = size.width < 450;
        if (this.narrow !== narrow) { this.narrow = narrow; cx.notify(); }
      })
      .on_mouse_down("left", (event, cx) => {
        this.anchor = { x: event.position.x - event.local_position.x, y: event.position.y - event.local_position.y };
        cx.stop_propagation();
      })
      .on_click(() => {
        const z = Number(settings()?.zoom) || 1;
        const b = this.anchor;
        openOverlay({ mod: MOD, kind: "popup", width: 398, height: POPUP_HEIGHT,
          at: b ? { x: b.x, y: Math.max(0, b.y - (POPUP_HEIGHT + 6) * z) } : "pointer" });
      })
      .child(div().text_size(11).text_color(t.muted).child("今日"))
      .children(AGENTS.map(([id, name, color]) => {
        const row = reading(id), n = row.counts?.today;
        const value = n == null ? (row.status === "pending" ? "…" : "—")
          : (row.status === "stale" ? "≈" : "") + compact(n);
        return h_flex().flex_none().items_center().gap(4)
          .child(div().text_color(t.muted).child(this.narrow ? SHORT[id] : name))
          .child(div().font_semibold().text_color(n == null ? t.dim : n === 0 ? t.muted : t[color])
            .child(value));
      }));
  }

  details() {
    const t = palette();
    const rows = AGENTS.map(([id, name, color]) => {
      const row = reading(id);
      return { id, name, color: t[color], n: row.counts?.[this.period], status: row.status };
    });
    const total = rows.reduce((sum, r) => sum + (r.n ?? 0), 0);
    const cursorOn = Boolean(shared(key("cursor-enabled")));
    const exact = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return v_flex().id("token-detail").size_full().p(12).gap(8).bg(t.popover).text_color(t.foreground)
      .child(h_flex().w_full().items_center().justify_between()
        .child(div().font_semibold().text_size(15).child("Token 用量"))
        .child(div().text_color(t.muted).text_size(12)
          .child(rows.some(r => r.n != null) ? "可用合计  " + exact(total) : "—")))
      .child(h_flex().w_full().gap(2).children(PERIODS.map(([period, label]) => {
        const active = this.period === period;
        return h_flex().id("period-" + period).role("button").flex_1().h(28).justify_center().items_center()
          .cursor_pointer().text_size(12).bg(active ? t.selected : t.chrome)
          .text_color(active ? t.foreground : t.muted).border_b(active ? 2 : 1)
          .border_color(active ? t.accent : t.border).hover(el => el.bg(t.hover))
          .on_click((_e, cx) => { this.period = period; cx.notify(); }).child(label);
      })))
      .children(rows.map(r => v_flex().w_full().gap(4)
        .child(h_flex().w_full().justify_between().items_center().text_size(13)
          .child(h_flex().gap(7).items_center().child(div().size(6).bg(r.color)).child(r.name))
          .child(div().text_color(r.n == null ? t.dim : t.foreground)
            .child(r.n == null ? (STATUS[r.status] ?? "—") : (r.status === "stale" ? "上次  " : "") + exact(r.n))))
        .child(div().w_full().h(2).bg(t.border)
          .child(div().h_full().bg(r.color).w(`${total ? 100 * (r.n || 0) / total : 0}%`)))))
      .child(div().id("cursor-access").role("button").cursor_pointer().text_size(12)
        .text_color(t.accent).hover(el => el.text_color(t.foreground))
        .on_click((_e, cx) => {
          setShared(key("cursor"), null);
          setShared(key("cursor-enabled"), !cursorOn);
          if (!cursorOn) this.refresh("cursor", cx);
          cx.notify();
        }).child(cursorOn ? "关闭 Cursor 账户用量" : "启用 Cursor 账户用量"));
  }
}
