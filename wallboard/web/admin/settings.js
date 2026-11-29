// Settings page (admin only). Plain ES module, no build step.
//
// Loads GET /api/admin/config, edits a local copy of the config and sends the whole config
// back with PUT /api/admin/config on Save (secrets go separately to PUT /api/admin/secrets
// and are never prefilled). All DOM is built with h() / textContent; no innerHTML with data.
// Every write carries X-Requested-With: wallboard (the server rejects admin writes without it).
//
// Stale-save protection: every GET/PUT of the config returns its `revision`; Save sends it back
// as If-Match and the server answers 409 stale_config when the config changed elsewhere since
// (another device, a Google sign-in, the photos shuffle switch). Then nothing is saved and a
// banner offers to reload. When the tab comes back into view the page re-fetches the config:
// silently without unsaved changes, otherwise it shows the same banner before Save is pressed.

import { PAGES, getPage } from "/static/display/pages/registry.js";
import { t, setLanguage, loadLanguage } from "/static/shared/i18n.js";
import * as M from "/static/admin/settings-model.js";
import { h, field, textInput, numberInput, checkbox, select, button, badge, setEditHandler } from "/static/admin/dom.js";
import { makeReorderable } from "/static/admin/reorder.js";
import { api } from "/static/admin/api.js";

const MEMBER_COLORS = ["#4f8cff", "#ff6b9d", "#ffb547", "#4cd4a0", "#b18cff", "#ff7a59"];
const SECRET_FIELDS = ["ha_token", "google_client_id", "google_client_secret"];

const S = {
  view: null, // last GET/PUT response: {config, revision, secrets_set, status, controllable_domains}
  revision: null, // revision S.config is based on; sent as If-Match on Save
  stale: false, // the server's config moved on since `revision`; Save is refused until reload
  saving: false,
  saves: 0, // count of config saves started; a refresh that overlapped one is dropped
  config: null, // the working copy being edited
  draft: { ha_token: "", google_client_id: "", google_client_secret: "", current_password: "", admin_password: "", admin_password2: "" },
  entities: null, // [{entity_id, name, domain}] or null when HA is not connected
  calendars: {}, // account_id -> {state: "loading"|"ok"|"error", items, expired}
  haTest: null, // {ok, text}
  googleNote: null, // {ok, text}
  connecting: false, // a Google sign-in tab was opened; refresh accounts when we get focus back
  dirty: false,
};

const $ = (sel) => document.querySelector(sel);

function markDirty() {
  S.dirty = true;
  if (S.stale) return; // keep the banner's message; Save stays off until reload
  $("#save").disabled = false;
  setStatus(t("admin_unsaved"));
}

setEditHandler(markDirty);

function setStatus(text, kind = "") {
  const el = $("#save-status");
  el.textContent = text || "";
  el.className = `save-status ${kind}`;
}

// Write-only secret: a password input bound to the draft, never filled from the server.
function secretInput(key, autocomplete = "off") {
  return h("input", {
    type: "password",
    value: S.draft[key],
    autocomplete,
    oninput: (e) => {
      S.draft[key] = e.target.value;
      markDirty();
    },
  });
}

const setBadge = (isSet) => badge(isSet ? t("admin_set") : t("admin_not_set"), isSet ? "ok" : "");

function section(id, titleKey, ...children) {
  return h("section", { id, class: "panel" }, h("h2", { text: t(titleKey) }), ...children);
}

// A list of entity ids edited as removable chips plus an input with suggestions.
function entityList(list, loc, datalist) {
  const wrap = h("div", { class: "chips", dataset: { loc } });
  const draw = () => {
    const input = h("input", { type: "text", list: datalist, placeholder: "entity_id", autocomplete: "off", autocapitalize: "none", spellcheck: "false" });
    const add = () => {
      const v = input.value.trim();
      if (v && !list.includes(v)) {
        list.push(v);
        markDirty();
      }
      draw();
      wrap.querySelector("input").focus();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        add();
      }
    });
    wrap.replaceChildren(
      ...list.map((eid, i) =>
        h("span", { class: "chip" }, eid, h("button", { type: "button", class: "chip-x", "aria-label": t("admin_remove"), onclick: () => { list.splice(i, 1); markDirty(); draw(); } }, "×")),
      ),
      h("div", { class: "row" }, input, button(t("admin_add"), add)),
    );
  };
  draw();
  return wrap;
}

// ---- sections -----------------------------------------------------------------------------------

function renderGeneral() {
  const c = S.config;
  return section(
    "general",
    "admin_general",
    field(t("admin_language"), select(c, "language", [["cs", "Čeština"], ["en", "English"]]), { loc: "language" }),
    field(t("admin_timezone"), textInput(c, "timezone", { list: "dl-timezones" }), { loc: "timezone" }),
    h(
      "div",
      { class: "grid2" },
      field(t("admin_rotation"), numberInput(c, "rotation_seconds", { min: 5 }), { loc: "rotation_seconds" }),
      field(t("admin_touch_pause"), numberInput(c, "touch_pause_seconds", { min: 15 }), { loc: "touch_pause_seconds" }),
    ),
    field(t("admin_public_view"), checkbox(c, "public_view"), { loc: "public_view", inline: true }),
    ...renderNight(c.night),
  );
}

// Night mode: weekday times, optional weekend times (Friday and Saturday nights), monitor power.
function renderNight(n) {
  const weekend = n.weekend_start != null || n.weekend_end != null;
  const toggleWeekend = (e) => {
    n.weekend_start = e.target.checked ? n.start : null;
    n.weekend_end = e.target.checked ? n.end : null;
    markDirty();
    rerender("general");
  };
  return [
    h("h3", { text: t("admin_night") }),
    field(t("admin_night_enabled"), checkbox(n, "enabled"), { loc: "night.enabled", inline: true }),
    field(t("admin_night_screen_off"), checkbox(n, "screen_off"), { loc: "night.screen_off", inline: true }),
    h(
      "div",
      { class: "grid2" },
      field(t(weekend ? "admin_night_weekdays_start" : "admin_night_start"), textInput(n, "start", { type: "time" }), { loc: "night.start" }),
      field(t(weekend ? "admin_night_weekdays_end" : "admin_night_end"), textInput(n, "end", { type: "time" }), { loc: "night.end" }),
    ),
    field(t("admin_night_weekend"), h("input", { type: "checkbox", checked: weekend, onchange: toggleWeekend }), { inline: true }),
    weekend
      ? h(
          "div",
          { class: "grid2" },
          field(t("admin_night_weekend_start"), textInput(n, "weekend_start", { type: "time", nullable: true }), { loc: "night.weekend_start" }),
          field(t("admin_night_weekend_end"), textInput(n, "weekend_end", { type: "time", nullable: true }), { loc: "night.weekend_end" }),
        )
      : null,
  ];
}

function renderFamily() {
  const c = S.config;
  const cards = c.members.map((m, i) =>
    h(
      "div",
      { class: "card-row", dataset: { loc: `members.${i}` } },
      h(
        "div",
        { class: "grid-member" },
        field(t("admin_member_name"), textInput(m, "name", { onchange: () => { rerender("google"); rerender("tasks"); } }), { loc: `members.${i}.name` }),
        field(t("admin_member_initial"), textInput(m, "initial", { maxLength: 2 }), { loc: `members.${i}.initial` }),
        field(t("admin_member_color"), textInput(m, "color", { type: "color" }), { loc: `members.${i}.color` }),
      ),
      field(t("admin_member_person"), textInput(m, "person_entity", { list: "dl-person", nullable: true, placeholder: "person.…" }), { loc: `members.${i}.person_entity` }),
      h("div", { class: "row end" }, button(t("admin_remove"), () => removeMember(i), "danger")),
    ),
  );
  return section(
    "family",
    "admin_family",
    h("div", { class: "stack", dataset: { loc: "members" } }, cards),
    button(t("admin_add_member"), () => {
      c.members.push({ id: M.newId("m"), name: "", initial: "", color: MEMBER_COLORS[c.members.length % MEMBER_COLORS.length], person_entity: null });
      markDirty();
      rerender("family");
      rerender("tasks");
      rerender("google");
      document.querySelector("#family .card-row:last-child input")?.focus();
    }),
  );
}

// Tasks page lists: per member, rows of text, due date, done and remove (config.todos).
function renderTasks() {
  const c = S.config;
  c.todos ||= [];
  const today = new Date().toLocaleDateString("sv"); // local YYYY-MM-DD
  const groups = c.members.map((m) => {
    const rows = c.todos
      .map((x, i) => [x, i])
      .filter(([x]) => x.member_id === m.id)
      .map(([x, i]) =>
        h(
          "div",
          { class: "task-row", dataset: { loc: `todos.${i}` } },
          h("input", { type: "checkbox", title: t("admin_task_done"), "aria-label": t("admin_task_done"), checked: !!x.done, onchange: (e) => { x.done = e.target.checked ? today : null; markDirty(); } }),
          textInput(x, "text", { maxLength: 200, placeholder: t("admin_task_text") }),
          textInput(x, "due", { type: "date", nullable: true }),
          h("button", { type: "button", class: "chip-x", "aria-label": t("admin_remove"), onclick: () => { c.todos.splice(i, 1); markDirty(); rerender("tasks"); } }, "×"),
        ),
      );
    return h(
      "div",
      { class: "card-row" },
      h("strong", { text: m.name || t("admin_unnamed") }),
      h("div", { class: "stack" }, rows),
      h("div", { class: "row" }, button(t("admin_add_task"), () => {
        c.todos.push({ id: M.newId("t"), member_id: m.id, text: "", due: null, done: null });
        markDirty();
        rerender("tasks");
        const inputs = document.querySelectorAll("#tasks .task-row input[type=text]");
        [...inputs].find((n) => !n.value)?.focus();
      }, "small")),
    );
  });
  return section("tasks", "admin_tasks", h("p", { class: "hint", text: t("admin_tasks_hint") }), h("div", { class: "stack", dataset: { loc: "todos" } }, groups));
}

function removeMember(i) {
  const c = S.config;
  const m = c.members[i];
  const name = m.name || t("admin_unnamed");
  if (M.memberAccounts(c, m.id).length) {
    alert(t("admin_member_has_google", { name }));
    return;
  }
  if (!confirm(t("admin_confirm_remove_member", { name }))) return;
  c.members.splice(i, 1);
  c.calendars = c.calendars.filter((cal) => cal.member_id !== m.id); // the server cascades the same way
  c.todos = (c.todos || []).filter((x) => x.member_id !== m.id);
  markDirty();
  rerender("family");
  rerender("tasks");
  rerender("google");
}

function renderGoogle() {
  const c = S.config;
  const set = S.view.secrets_set;
  const savedMembers = new Set(S.view.config.members.map((m) => m.id));
  const local = M.isLocalHost(location.hostname);

  const note = S.googleNote ? h("p", { class: S.googleNote.ok ? "note ok" : "note error", role: "status", text: S.googleNote.text }) : null;

  const members = c.members.map((m) => {
    const accounts = M.memberAccounts(c, m.id);
    let connectHint = null;
    if (!set.google_client) connectHint = t("admin_google_need_client");
    else if (!savedMembers.has(m.id)) connectHint = t("admin_google_need_save");
    return h(
      "div",
      { class: "card-row" },
      h("h3", { class: "member-title" }, h("span", { class: "dot", style: `background:${safeColor(m.color)}` }), m.name || t("admin_unnamed")),
      accounts.map(renderAccount),
      h(
        "div",
        { class: "row" },
        button(t("admin_google_connect"), () => connectGoogle(m.id), "secondary", { disabled: !!connectHint }),
        connectHint ? h("small", { class: "hint", text: connectHint }) : null,
      ),
    );
  });

  // Safety net: an account whose member is gone can still be disconnected.
  const memberIds = new Set(c.members.map((m) => m.id));
  const orphanAccounts = c.google_accounts.filter((a) => !memberIds.has(a.member_id));
  const orphans = orphanAccounts.length
    ? h("div", { class: "card-row" }, h("h3", { class: "member-title", text: t("admin_orphan_accounts") }), orphanAccounts.map(renderAccount))
    : null;

  const paste = local
    ? null
    : (() => {
        const input = h("input", { type: "url", placeholder: "http://localhost:8080/api/google/callback?…", autocomplete: "off" });
        return h(
          "div",
          { class: "card-row" },
          field(t("admin_paste_label"), input, { hint: t("admin_paste_hint") }),
          button(t("admin_paste_submit"), () => pasteGoogle(input)),
        );
      })();

  return section(
    "google",
    "admin_google",
    h("p", { class: "hint", text: t("admin_google_setup") }),
    field(t("admin_google_client_id"), h("div", { class: "row" }, secretInput("google_client_id"), setBadge(set.google_client)), { loc: "google_client_id" }),
    field(t("admin_google_client_secret"), secretInput("google_client_secret"), { loc: "google_client_secret", hint: t("admin_secret_hint") }),
    note,
    c.google_accounts.length ? null : h("p", { class: "muted", text: t("admin_no_accounts") }),
    h("div", { class: "stack" }, members, orphans),
    paste,
  );
}

function safeColor(c) {
  return /^#[0-9a-fA-F]{3,8}$/.test(c || "") ? c : "#888888";
}

function renderAccount(acct) {
  const c = S.config;
  const cal = S.calendars[acct.id];
  const state = M.googleBadge(S.view.status?.google?.[acct.id], cal);
  if (!cal) loadCalendars(acct.id);

  // Calendars from Google, plus any configured ones Google did not return (e.g. sign-in expired).
  const items = cal?.items ? [...cal.items] : [];
  for (const ref of c.calendars.filter((r) => r.account_id === acct.id)) {
    if (!items.some((x) => x.id === ref.calendar_id)) items.push({ id: ref.calendar_id, name: ref.name });
  }

  const rows = items.map((calendar) => {
    const ref = M.calendarRef(c, acct.id, calendar.id);
    const known = c.members.some((m) => m.id === acct.member_id);
    let memberId = ref?.member_id || (known ? acct.member_id : c.members[0]?.id);
    const box = h("input", {
      type: "checkbox",
      checked: !!ref,
      onchange: (e) => {
        M.setCalendar(c, acct, calendar, e.target.checked ? memberId : null);
        markDirty();
      },
    });
    const who = h(
      "select",
      {
        "aria-label": t("admin_calendar_member"),
        onchange: (e) => {
          memberId = e.target.value;
          if (box.checked) {
            M.setCalendar(c, acct, calendar, memberId);
            markDirty();
          }
        },
      },
      c.members.map((m) => h("option", { value: m.id, selected: m.id === memberId, text: m.name || t("admin_unnamed") })),
    );
    return h("div", { class: "cal-row" }, h("label", { class: "inline" }, box, h("span", { text: calendar.name || calendar.id })), who);
  });

  return h(
    "div",
    { class: "account" },
    h(
      "div",
      { class: "row" },
      h("strong", { class: "email", text: acct.email }),
      state === "expired"
        ? badge(t("admin_google_expired"), "error")
        : state === "unreachable"
          ? badge(t("admin_google_unreachable"), "muted")
          : state === "ok"
            ? badge(t("admin_google_ok"), "ok")
            : null,
      button(t("admin_google_disconnect"), () => disconnectGoogle(acct), "danger small"),
    ),
    cal?.state === "loading" ? h("p", { class: "muted", text: t("admin_calendars_loading") }) : null,
    cal?.state === "error" && !cal.expired ? h("p", { class: "note error", text: t("admin_error", { msg: cal.error }) }) : null,
    rows.length ? h("div", { class: "cals" }, rows) : null,
  );
}

async function loadCalendars(accountId) {
  S.calendars[accountId] = { state: "loading" };
  try {
    const items = await api("GET", `/api/admin/google/${encodeURIComponent(accountId)}/calendars`);
    S.calendars[accountId] = { state: "ok", items };
  } catch (e) {
    S.calendars[accountId] = { state: "error", items: null, expired: e.status === 409, error: e.message };
  }
  rerender("google");
}

async function connectGoogle(memberId) {
  // Open the tab inside the click (popup blockers), then point it at Google once we have the URL.
  const win = window.open("about:blank", "_blank");
  try {
    const { url } = await api("POST", "/api/admin/google/start", { member_id: memberId });
    S.connecting = true;
    if (win) {
      win.opener = null;
      win.location.href = url;
    } else location.assign(url);
  } catch (e) {
    win?.close();
    S.googleNote = { ok: false, text: t("admin_error", { msg: e.message }) };
    rerender("google");
  }
}

// After the Google routes change accounts, take the server's accounts (and calendars for a
// removed account) without discarding other unsaved edits.
// The page's revision moves on with it only when nothing but server-owned fields changed
// (a config save never writes those); anything else changed elsewhere makes the page stale.
async function refreshGoogle() {
  const view = await api("GET", "/api/admin/config");
  if (isClean()) await takeServerView(view);
  else mergeServerOwned(view);
}

// No unsaved edits, no typed secrets, no stale banner: the page may be replaced from the server.
const isClean = () => !S.dirty && !S.stale && Object.values(S.draft).every((v) => !v);

function mergeServerOwned(view) {
  const base = S.view.config;
  S.view = { ...S.view, secrets_set: view.secrets_set, status: view.status, config: view.config };
  S.config.google_accounts = view.config.google_accounts;
  S.config.photos_shuffle = view.config.photos_shuffle;
  const ids = new Set(view.config.google_accounts.map((a) => a.id));
  S.config.calendars = S.config.calendars.filter((c) => ids.has(c.account_id));
  for (const id of Object.keys(S.calendars)) if (!ids.has(id)) delete S.calendars[id];
  if (view.revision === S.revision) return;
  if (!S.stale && M.onlyServerOwnedChanged(base, view.config)) S.revision = view.revision;
  else showStale();
}

async function pasteGoogle(input) {
  try {
    await api("POST", "/api/admin/google/paste", { url: input.value.trim() });
    await refreshGoogle();
    S.googleNote = { ok: true, text: t("admin_google_connected") };
  } catch (e) {
    S.googleNote = { ok: false, text: t("admin_error", { msg: e.message }) };
  }
  rerender("google");
}

async function disconnectGoogle(acct) {
  if (!confirm(t("admin_confirm_disconnect", { email: acct.email }))) return;
  try {
    await api("DELETE", `/api/admin/google/${encodeURIComponent(acct.id)}`);
    delete S.calendars[acct.id];
    await refreshGoogle();
    S.googleNote = null;
  } catch (e) {
    S.googleNote = { ok: false, text: t("admin_error", { msg: e.message }) };
  }
  rerender("google");
}

function renderHA() {
  const c = S.config;
  const domains = S.view.controllable_domains;
  const connected = !!S.view.status?.ha;

  const testLine = S.haTest ? h("p", { class: S.haTest.ok ? "note ok" : "note error", role: "status", text: S.haTest.text }) : null;

  const rooms = c.rooms.map((r, i) =>
    h(
      "div",
      { class: "card-row", dataset: { loc: `rooms.${i}` } },
      field(t("admin_room_name"), textInput(r, "name"), { loc: `rooms.${i}.name` }),
      field(t("admin_room_temperature"), textInput(r, "temperature_entity", { list: "dl-sensor" }), { loc: `rooms.${i}.temperature_entity` }),
      field(t("admin_room_humidity"), textInput(r, "humidity_entity", { list: "dl-sensor", nullable: true }), { loc: `rooms.${i}.humidity_entity` }),
      h("div", { class: "field" }, h("span", { class: "label", text: t("admin_room_lights") }), entityList(r.light_entities, `rooms.${i}.light_entities`, "dl-light")),
      h("div", { class: "row end" }, button(t("admin_remove"), () => { c.rooms.splice(i, 1); markDirty(); rerender("ha"); }, "danger")),
    ),
  );

  const quickFull = c.quick_tiles.length >= M.MAX_QUICK_TILES;
  const tiles = c.tiles.map((tile, i) => {
    const canControl = M.isControllable(tile.entity_id, domains);
    const isQuick = c.quick_tiles.includes(tile.entity_id);
    const quick = h("input", {
      type: "checkbox",
      checked: isQuick,
      disabled: !isQuick && quickFull,
      onchange: (e) => {
        if (!M.setQuick(c, tile.entity_id, e.target.checked)) e.target.checked = false;
        markDirty();
        rerender("ha");
      },
    });
    return h(
      "div",
      { class: "card-row", dataset: { loc: `tiles.${i}` } },
      field(
        t("admin_tile_entity"),
        h("input", {
          type: "text", list: "dl-all", value: tile.entity_id, autocomplete: "off", autocapitalize: "none", spellcheck: "false",
          onchange: (e) => { M.renameTile(c, i, e.target.value.trim(), domains); markDirty(); rerender("ha"); },
        }),
        { loc: `tiles.${i}.entity_id` },
      ),
      h(
        "div",
        { class: "grid2" },
        field(t("admin_tile_label"), textInput(tile, "label", { nullable: true, placeholder: entityName(tile.entity_id) }), { loc: `tiles.${i}.label` }),
        field(t("admin_tile_icon"), textInput(tile, "icon", { nullable: true, placeholder: "mdi-…" }), { loc: `tiles.${i}.icon` }),
      ),
      field(t("admin_tile_group"), select(tile, "group", [["lights", t("lights")], ["devices", t("devices")]]), { loc: `tiles.${i}.group` }),
      field(t("admin_tile_controllable"), checkbox(tile, "controllable", { disabled: !canControl }), {
        loc: `tiles.${i}.controllable`,
        inline: true,
        hint: canControl ? null : t("admin_tile_not_controllable"),
      }),
      field(t("admin_tile_quick"), quick, { inline: true }),
      h("div", { class: "row end" }, button(t("admin_remove"), () => { M.removeTile(c, i); markDirty(); rerender("ha"); }, "danger")),
    );
  });

  const newTile = h("input", { type: "text", list: "dl-all", placeholder: "light.…", autocomplete: "off", autocapitalize: "none", spellcheck: "false" });
  const addTile = () => {
    const eid = newTile.value.trim();
    if (!eid) return;
    c.tiles.push(M.newTile(eid, domains));
    markDirty();
    rerender("ha");
  };
  newTile.addEventListener("keydown", (e) => e.key === "Enter" && (e.preventDefault(), addTile()));

  return section(
    "ha",
    "admin_ha",
    h("div", { class: "row" }, connected ? badge(t("admin_ha_connected"), "ok") : badge(t("admin_ha_disconnected"), "error")),
    field(t("admin_ha_url"), textInput(c, "ha_url", { type: "url", nullable: true, placeholder: "http://homeassistant.local:8123" }), {
      loc: "ha_url",
      hint: t("admin_ha_url_hint"),
    }),
    field(t("admin_ha_token"), h("div", { class: "row" }, secretInput("ha_token"), setBadge(S.view.secrets_set.ha_token)), {
      loc: "ha_token",
      hint: !S.view.secrets_set.ha_token && S.view.config.ha_url ? t("admin_ha_token_reenter") : t("admin_secret_hint"),
    }),
    h("div", { class: "row" }, button(t("admin_ha_test"), testHA, "secondary", { id: "ha-test" })),
    testLine,
    S.entities ? null : h("p", { class: "hint", text: t("admin_ha_no_entities") }),
    field(t("admin_weather_entity"), textInput(c, "weather_entity", { list: "dl-weather", nullable: true, placeholder: "weather.…" }), { loc: "weather_entity" }),
    field(t("admin_tariff_entity"), textInput(c, "tariff_entity", { list: "dl-binary", nullable: true, placeholder: "binary_sensor.…_hdo_status" }), {
      loc: "tariff_entity",
      hint: t("admin_tariff_hint"),
    }),
    h("h3", { text: t("admin_rooms") }),
    h("div", { class: "stack", dataset: { loc: "rooms" } }, rooms),
    button(t("admin_add_room"), () => {
      c.rooms.push({ name: "", temperature_entity: "", humidity_entity: null, light_entities: [] });
      markDirty();
      rerender("ha");
    }),
    h("h3", { text: t("admin_tiles") }),
    h("p", { class: "hint", dataset: { loc: "quick_tiles" }, text: t("admin_quick_hint") }),
    h("div", { class: "stack", dataset: { loc: "tiles" } }, tiles),
    h("div", { class: "row" }, newTile, button(t("admin_add_tile"), addTile)),
    h("h3", { text: t("admin_status_entities") }),
    entityList(c.status_entities, "status_entities", "dl-all"),
  );
}

function entityName(eid) {
  return S.entities?.find((e) => e.entity_id === eid)?.name || "";
}

async function testHA() {
  const btn = $("#ha-test");
  btn.disabled = true;
  S.haTest = { ok: true, text: t("admin_ha_testing") };
  rerender("ha");
  try {
    const r = await api("POST", "/api/admin/ha/test", { url: S.config.ha_url || "", token: S.draft.ha_token });
    S.haTest = r.ok ? { ok: true, text: t("admin_ha_test_ok", { version: r.version || "?" }) } : { ok: false, text: t("admin_ha_test_failed", { msg: r.error }) };
  } catch (e) {
    S.haTest = { ok: false, text: t("admin_ha_test_failed", { msg: e.message }) };
  }
  rerender("ha");
}

function renderPages() {
  const c = S.config;
  const list = h("div", { class: "stack pages", dataset: { loc: "pages" } });
  c.pages.forEach((page, i) => list.append(pageRow(page, i)));
  makeReorderable(list, (from, to) => {
    if (from === to) return;
    c.pages = M.moveItem(c.pages, from, to);
    markDirty();
    rerender("pages");
  });

  const types = Object.keys(PAGES);
  const pick = h("select", {}, types.map((type) => h("option", { value: type, text: t(PAGES[type].titleKey) })));
  return section(
    "pages",
    "admin_pages",
    h("p", { class: "hint", text: t("admin_drag_hint") }),
    list,
    h(
      "div",
      { class: "row" },
      pick,
      button(t("admin_add_page"), () => {
        c.pages.push({ type: pick.value, enabled: true, seconds: null, options: {} });
        markDirty();
        rerender("pages");
      }),
    ),
  );
}

function pageRow(page, i) {
  const mod = getPage(page.type);
  page.options ||= {};
  const title = mod ? t(mod.titleKey) : t("admin_unknown_page", { type: page.type });
  const settings = (mod?.settings || []).map((s) => pageSetting(page, s, i));
  return h(
    "div",
    { class: "card-row page-row", dataset: { loc: `pages.${i}`, index: String(i) } },
    h("div", { class: "drag", title: t("admin_drag_hint") }, h("span", { class: "grip", "aria-hidden": "true", text: "⠿" }), h("strong", { text: title })),
    h(
      "div",
      { class: "grid2" },
      field(t("admin_page_enabled"), checkbox(page, "enabled"), { loc: `pages.${i}.enabled`, inline: true }),
      field(
        t("admin_page_seconds"),
        numberInput(page, "seconds", { min: 5, nullable: true, placeholder: t("admin_page_seconds_default", { n: S.config.rotation_seconds }) }),
        { loc: `pages.${i}.seconds` },
      ),
    ),
    settings,
    h("div", { class: "row end" }, button(t("admin_remove"), () => { S.config.pages.splice(i, 1); markDirty(); rerender("pages"); }, "danger small")),
  );
}

// Generic control for one entry of a page module's `settings` schema.
function pageSetting(page, s, i) {
  const loc = `pages.${i}.options.${s.key}`;
  const label = t(s.labelKey || s.key);
  const current = page.options[s.key] ?? s.default;
  const store = (v) => {
    if (v === undefined) delete page.options[s.key];
    else page.options[s.key] = v;
    markDirty();
  };
  if (s.type === "boolean") {
    return field(label, h("input", { type: "checkbox", checked: !!current, onchange: (e) => store(e.target.checked) }), { loc, inline: true });
  }
  if (Array.isArray(s.options)) {
    return field(
      label,
      h("select", { onchange: (e) => store(e.target.value) }, s.options.map((o) => h("option", { value: o, selected: o === current, text: t(String(o)) }))),
      { loc },
    );
  }
  if (s.type === "number") {
    return field(label, h("input", { type: "number", min: s.min, max: s.max, value: current ?? "", oninput: (e) => store(e.target.value === "" ? undefined : Number(e.target.value)) }), { loc });
  }
  return field(label, h("input", { type: "text", value: current ?? "", oninput: (e) => store(e.target.value === "" ? undefined : e.target.value) }), { loc });
}

function renderPassword() {
  return section(
    "password",
    "admin_password",
    field(t("admin_current_password"), secretInput("current_password", "current-password"), { loc: "current_password" }),
    field(t("admin_new_password"), secretInput("admin_password", "new-password"), { loc: "admin_password" }),
    field(t("admin_repeat_password"), secretInput("admin_password2", "new-password"), { loc: "admin_password2" }),
  );
}

// ---- rendering + errors -------------------------------------------------------------------------

const SECTIONS = { general: renderGeneral, family: renderFamily, tasks: renderTasks, google: renderGoogle, ha: renderHA, pages: renderPages, password: renderPassword };

function rerender(id) {
  const old = document.getElementById(id);
  if (old) old.replaceWith(SECTIONS[id]());
}

function renderAll() {
  document.documentElement.lang = S.config.language;
  document.title = `Wallboard – ${t("admin_title")}`;
  $("#title").textContent = t("admin_title");
  $("#photos-link").textContent = t("admin_photos");
  $("#logout").textContent = t("admin_logout");
  $("#save").textContent = t("admin_save");
  $("#app").replaceChildren(...Object.values(SECTIONS).map((render) => render()));
}

function fillDatalists() {
  const fill = (id, domain) =>
    $(`#${id}`).replaceChildren(...M.entitiesOfDomain(S.entities, domain).map((e) => h("option", { value: e.entity_id, text: e.name })));
  fill("dl-all", null);
  fill("dl-person", "person");
  fill("dl-weather", "weather");
  fill("dl-sensor", "sensor");
  fill("dl-light", "light");
  fill("dl-binary", "binary_sensor");
}

async function loadEntities(retries = 0) {
  try {
    S.entities = await api("GET", "/api/admin/ha/entities");
  } catch (e) {
    S.entities = null;
    if (retries > 0 && e.status === 409) {
      setTimeout(() => loadEntities(retries - 1), 1500); // HA client is (re)connecting
      return;
    }
  }
  fillDatalists();
  rerender("ha");
}

function clearErrors() {
  document.querySelectorAll(".field-error").forEach((el) => el.remove());
  document.querySelectorAll(".has-error").forEach((el) => el.classList.remove("has-error"));
}

const errorText = (err) => M.errorText(err, t);

function showErrors(errors) {
  let first = null;
  const global = [];
  for (const err of errors) {
    const key = M.errorTarget(err.loc, (k) => !!document.querySelector(`[data-loc="${CSS.escape(k)}"]`));
    if (!key) {
      global.push(errorText(err));
      continue;
    }
    const el = document.querySelector(`[data-loc="${CSS.escape(key)}"]`);
    el.classList.add("has-error");
    el.append(h("p", { class: "field-error", role: "alert", text: errorText(err) }));
    first ||= el;
  }
  first?.scrollIntoView({ behavior: "smooth", block: "center" });
  setStatus(global.length ? global.join(" · ") : t("admin_save_failed"), "error");
}

function saveFailed(e) {
  $("#save").disabled = false;
  if (e.errors) showErrors(e.errors);
  else setStatus(t("admin_error", { msg: e.message }), "error");
}

// Config first, then secrets: a config that moves ha_url to another server clears the stored
// token on the server (ruling R21), so a token typed together with the new address has to be
// saved after the config.
async function save() {
  clearErrors();
  const d = S.draft;
  const secrets = {};
  for (const k of SECRET_FIELDS) if (d[k].trim()) secrets[k] = d[k].trim();
  if (d.admin_password || d.admin_password2) {
    if (d.admin_password !== d.admin_password2) {
      showErrors([{ loc: ["admin_password2"], type: "password_mismatch", msg: t("admin_password_mismatch") }]);
      return;
    }
    secrets.admin_password = d.admin_password;
    secrets.current_password = d.current_password;
  }
  $("#save").disabled = true;
  setStatus(t("admin_saving"));
  const oldLang = S.view.config.language;
  S.saving = true;
  S.saves++;
  try {
    const view = await api("PUT", "/api/admin/config", M.cleanConfig(S.config), { headers: M.ifMatch(S.revision) });
    adopt(view);
    if (view.config.language !== oldLang) await useLanguage(view.config.language);
    renderAll(); // typed secrets live in S.draft, so they survive this re-render
  } catch (e) {
    if (M.isStaleError(e)) showStale(); // nothing saved; secrets are not sent either
    else saveFailed(e);
    return;
  } finally {
    S.saving = false;
  }
  let passwordChanged = false;
  if (Object.keys(secrets).length) {
    try {
      const r = await api("PUT", "/api/admin/secrets", secrets);
      S.view.secrets_set = r.secrets_set;
      passwordChanged = !!secrets.admin_password;
      for (const k of Object.keys(d)) d[k] = "";
      for (const id of ["google", "ha", "password"]) rerender(id); // clear inputs, update badges
    } catch (e) {
      S.dirty = true; // the config is saved; the secrets are still typed in and can be retried
      saveFailed(e);
      return;
    }
  }
  setStatus(passwordChanged ? t("admin_password_changed") : t("admin_saved"), "ok");
  loadEntities(4); // HA may have restarted with a new URL/token
}

// Take a GET/PUT response as the new saved state: the working copy restarts from it.
function adopt(view) {
  S.view = view;
  S.config = structuredClone(view.config);
  S.revision = view.revision;
  S.dirty = false;
}

// ---- stale config: banner, reload, refresh on return ------------------------------------------

function showStale() {
  S.stale = true;
  $("#save").disabled = true;
  setStatus(errorText({ type: "stale_config", msg: "Settings were changed elsewhere; reload." }), "error");
  renderBanner();
}

function renderBanner() {
  const el = $("#banner");
  if (!S.stale) {
    el.hidden = true;
    el.replaceChildren();
    return;
  }
  el.hidden = false;
  el.replaceChildren(
    h("p", { text: t("admin_stale_banner") }),
    button(t("admin_stale_reload"), reloadConfig, "", { title: t("admin_stale_reload_title") }),
  );
}

// Re-render everything from S, keeping the scroll position.
function renderKeepingScroll() {
  const y = window.scrollY;
  renderAll();
  window.scrollTo(0, y);
}

// The banner's button: drop the draft (edits and typed secrets) and start from the server's config.
async function reloadConfig() {
  let view;
  try {
    view = await api("GET", "/api/admin/config");
  } catch (e) {
    setStatus(t("admin_error", { msg: e.message }), "error");
    return;
  }
  const oldLang = S.view.config.language;
  adopt(view);
  for (const k of Object.keys(S.draft)) S.draft[k] = "";
  S.stale = false;
  S.haTest = null;
  if (view.config.language !== oldLang) await useLanguage(view.config.language);
  renderBanner();
  clearErrors();
  renderKeepingScroll();
  $("#save").disabled = true;
  setStatus("");
}

// On focus / tab visible again. Without unsaved changes, silently take a newer config; with
// them, warn before Save when the config changed elsewhere (server-owned fields only — e.g.
// this page's own Google sign-in in another tab — are merged without a warning).
let checking = null;
function checkForUpdates() {
  checking ||= doCheckForUpdates().finally(() => (checking = null));
  return checking;
}

async function doCheckForUpdates() {
  if (S.saving || !S.view) return;
  const connecting = S.connecting;
  const saves = S.saves;
  S.connecting = false;
  let view;
  try {
    view = await api("GET", "/api/admin/config");
  } catch {
    return; // keep the current view
  }
  // A save started meanwhile: this GET may predate it; the save reports its own result.
  if (S.saving || S.saves !== saves) return;
  if (isClean()) {
    if (view.revision !== S.revision || connecting) await takeServerView(view);
    return;
  }
  mergeServerOwned(view);
  rerender("google");
}

// Replace the (clean) page with a newer server config.
async function takeServerView(view) {
  const oldLang = S.view.config.language;
  adopt(view);
  for (const id of Object.keys(S.calendars)) if (!view.config.google_accounts.some((a) => a.id === id)) delete S.calendars[id];
  if (view.config.language !== oldLang) await useLanguage(view.config.language);
  renderKeepingScroll();
}

async function useLanguage(lang) {
  setLanguage(lang);
  try {
    await loadLanguage("en"); // fallback strings
    if (lang !== "en") await loadLanguage(lang);
  } catch (e) {
    console.warn("settings: language load failed", e);
  }
}

async function init() {
  try {
    S.view = await api("GET", "/api/admin/config");
  } catch (e) {
    $("#app").replaceChildren(h("p", { class: "note error", text: e.message }));
    return;
  }
  S.config = structuredClone(S.view.config);
  S.revision = S.view.revision;
  await useLanguage(S.config.language);

  const params = new URLSearchParams(location.search);
  if (params.get("google_error")) S.googleNote = { ok: false, text: t("admin_google_error", { msg: params.get("google_error") }) };

  const zones = Intl.supportedValuesOf?.("timeZone") || [];
  $("#dl-timezones").replaceChildren(...zones.map((z) => h("option", { value: z })));

  renderAll();
  $("#save").addEventListener("click", save);
  window.addEventListener("beforeunload", (e) => {
    if (S.dirty) {
      e.preventDefault();
      e.returnValue = t("admin_leave_unsaved");
    }
  });
  window.addEventListener("focus", () => checkForUpdates());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") checkForUpdates();
  });
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  loadEntities();
}

init();
