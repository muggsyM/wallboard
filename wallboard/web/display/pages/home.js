// Home: Home Assistant overview and controls. Look: mockups/portrait-v1.html screen 4.
//
// - Header: title "home" + a subtitle summarising what needs attention (open doors and
//   windows, running appliances among status_entities; "all good" when nothing does).
// - Room cards (3 columns, wrapping): name, temperature, humidity and "N lights on" from
//   light_entities; "–" for missing or unavailable sensors.
// - Vacuum card (config.vacuum, vacuum.js): state, battery, room buttons, whole home / dock.
// - "Lights" and "Devices" tile groups: config.tiles by group, in config order, drawn by
//   tile.js (tap to control).
// - Low tariff card (config.tariff_entity, an HDO binary_sensor: on = low tariff now): the
//   current tariff with the next change, then the low-tariff slots for weekdays and for
//   the weekend (lib/tariff.js picks the samples from the hub topic `tariff`); today's row
//   is at full strength (the other dimmed) and the running slot lit.
// - Status rows: one per status entity (icon, name, value from describe()). Open doors,
//   windows and garage doors and unlocked locks use the warning colour, locked locks the
//   calm green, running appliances an amber icon (lib/home-state.js statusTone).
// Empty sections are hidden; with nothing configured a calm "set up HA" hint shows.
//
// The sections are rebuilt only when rooms/tiles/status_entities (or the language) change,
// keyed on their JSON content: a reconnect snapshot brings a new config object and must
// not destroy a pending tile. HA deltas only update text and the tiles via update().
import { renderHeader } from "../header.js";
import { t, getLanguage, fmtTime } from "../../shared/i18n.js";
import { describe } from "../../shared/ha-format.js";
import { renderTile } from "../tile.js";
import { renderVacuum } from "../vacuum.js";
import { attentionSummary, roomView, statusTone, tileGroups } from "../lib/home-state.js";
import { tariffView } from "../lib/tariff.js";
import { localDate } from "../lib/layout.js";

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function roomCard(room) {
  const card = el("div", "wb-room");
  const name = el("div", "wb-room-nm");
  const temp = el("div", "wb-room-t");
  const value = el("span");
  const unit = el("span", "wb-room-u");
  temp.append(value, unit);
  const meta = el("div", "wb-room-meta");
  card.append(name, temp, meta);
  return {
    node: card,
    update(ha) {
      const v = roomView(room, ha);
      setText(name, v.name);
      setText(value, v.temp);
      setText(unit, v.unit);
      setText(meta, v.meta);
      meta.hidden = !v.meta;
    },
  };
}

function statusRow(entityId) {
  const row = el("div", "wb-srow");
  const icon = el("i");
  const name = el("span", "wb-srow-nm");
  const value = el("span", "wb-srow-v");
  row.append(icon, name, value);
  let tone = "";
  return {
    node: row,
    update(ha) {
      const s = ha?.[entityId];
      const d = describe(entityId, s);
      const cls = `mdi ${d.icon}`;
      if (icon.className !== cls) icon.className = cls;
      setText(name, d.name);
      setText(value, d.unit ? `${d.value} ${d.unit}` : d.value);
      const next = statusTone(entityId, s);
      if (next !== tone) {
        if (tone) row.classList.remove(tone);
        if (next) row.classList.add(next);
        tone = next;
      }
    },
  };
}

function tariffCard(entityId) {
  const card = el("div", "wb-tariff");
  const now = el("div", "wb-tariff-now");
  const icon = el("i", "mdi mdi-transmission-tower");
  const nowText = el("span");
  now.append(icon, nowText);
  const rows = {};
  for (const kind of ["weekday", "weekend"]) {
    const row = el("div", "wb-tariff-row");
    const label = el("span", "wb-tariff-k", t(`tariff_${kind}`));
    const slots = el("span", "wb-tariff-slots");
    row.append(label, slots);
    rows[kind] = { row, slots, key: null };
    card.append(row);
  }
  card.prepend(now);
  return {
    node: card,
    update(state) {
      const s = state.ha?.[entityId];
      const next = s?.attributes?.next_change ? new Date(s.attributes.next_change) : null;
      const at = next && !Number.isNaN(next.getTime()) ? fmtTime(next) : null;
      let text = "";
      if (s?.state === "on") text = at ? t("tariff_now_nt_until", { time: at }) : t("tariff_now_nt");
      else if (s?.state === "off") text = at ? t("tariff_now_vt_from", { time: at }) : t("tariff_now_vt");
      setText(nowText, text);
      now.hidden = !text;
      now.classList.toggle("nt", s?.state === "on");
      const tz = state.config?.timezone || "Europe/Prague";
      const view = tariffView(state.tariff?.days, localDate(Date.now(), tz), fmtTime(new Date()));
      for (const [kind, r] of Object.entries(rows)) {
        const v = view[kind];
        r.row.classList.toggle("today", Boolean(v?.today));
        const key = JSON.stringify(v?.slots ?? null);
        if (key === r.key) continue;
        r.key = key;
        if (!v || v.slots.length === 0) {
          r.slots.replaceChildren(el("span", "wb-tariff-none", "–"));
          continue;
        }
        r.slots.replaceChildren(
          ...v.slots.map((x) => el("span", x.active ? "wb-tariff-slot active" : "wb-tariff-slot", `${x.from}–${x.to}`)),
        );
      }
    },
  };
}

export default {
  type: "home",
  titleKey: "home",
  settings: [],
  mount(root, ctx) {
    root.innerHTML = `<div class="wb-page-header"></div>
      <div class="wb-rooms" hidden></div>
      <div class="wb-home-group wb-vac-box" hidden><div class="wb-lbl"></div><div></div></div>
      <div class="wb-home-group" data-group="lights" hidden><div class="wb-lbl"></div><div class="wb-tiles"></div></div>
      <div class="wb-home-group" data-group="devices" hidden><div class="wb-lbl"></div><div class="wb-tiles"></div></div>
      <div class="wb-home-group wb-tariff-box" hidden><div class="wb-lbl"></div><div></div></div>
      <div class="wb-status" hidden></div>
      <div class="wb-panel wb-home-empty" hidden><i class="mdi mdi-home-assistant"></i><span></span></div>`;
    const header = root.querySelector(".wb-page-header");
    const roomsEl = root.querySelector(".wb-rooms");
    const groupEls = {
      lights: root.querySelector('[data-group="lights"]'),
      devices: root.querySelector('[data-group="devices"]'),
    };
    const vacBox = root.querySelector(".wb-vac-box");
    let vac = null;
    const tariffBox = root.querySelector(".wb-tariff-box");
    let tariff = null;
    const statusEl = root.querySelector(".wb-status");
    const emptyEl = root.querySelector(".wb-home-empty");
    let key = null;
    let rooms = []; // [{node, update(ha)}]
    let rows = [];
    let tiles = []; // [{entityId, handle}]

    function build(state) {
      const config = state.config;
      for (const x of tiles) x.handle.destroy();
      vac?.destroy();
      vac = null;
      const vcfg = config?.vacuum;
      if (vcfg) {
        vacBox.querySelector(".wb-lbl").textContent = t("vacuum");
        vac = renderVacuum(vacBox.lastElementChild, vcfg, state.ha, ctx);
      }
      vacBox.hidden = !vac;
      rooms = (config?.rooms || []).map(roomCard);
      roomsEl.replaceChildren(...rooms.map((r) => r.node));
      roomsEl.hidden = rooms.length === 0;

      tiles = [];
      const groups = tileGroups(config?.tiles);
      for (const [group, cfgs] of Object.entries(groups)) {
        const box = groupEls[group];
        box.querySelector(".wb-lbl").textContent = t(group);
        const made = cfgs.map((cfg) => {
          const node = el("div");
          const handle = renderTile(node, cfg, state.ha?.[cfg.entity_id], () => ctx.store.sendAction(cfg.entity_id), { holdRotation: ctx.holdRotation, canAct: ctx.canAct });
          return { entityId: cfg.entity_id, node, handle };
        });
        box.querySelector(".wb-tiles").replaceChildren(...made.map((x) => x.node));
        box.hidden = made.length === 0;
        tiles.push(...made);
      }

      tariff = config?.tariff_entity ? tariffCard(config.tariff_entity) : null;
      tariffBox.querySelector(".wb-lbl").textContent = t("tariff");
      tariffBox.lastElementChild.replaceWith(tariff ? tariff.node : el("div"));
      tariffBox.hidden = !tariff;

      rows = (config?.status_entities || []).map(statusRow);
      statusEl.replaceChildren(...rows.map((r) => r.node));
      statusEl.hidden = rows.length === 0;

      emptyEl.lastElementChild.textContent = t("home_empty");
      emptyEl.hidden = !(rooms.length === 0 && tiles.length === 0 && rows.length === 0 && !vac && !tariff);
    }

    function render(state) {
      const config = state.config;
      renderHeader(header, state, { titleKey: "home", subtitle: attentionSummary(config?.status_entities, state.ha) });
      const next = JSON.stringify([config?.rooms ?? [], config?.tiles ?? [], config?.status_entities ?? [], config?.vacuum ?? null, config?.tariff_entity ?? null, getLanguage()]);
      if (next !== key) {
        key = next;
        build(state); // tiles are drawn with the current state by renderTile
      } else {
        for (const x of tiles) x.handle.update(state.ha?.[x.entityId]);
      }
      for (const r of rooms) r.update(state.ha);
      for (const r of rows) r.update(state.ha);
      vac?.update(state.ha);
      tariff?.update(state);
    }

    render(ctx.store.get());
    return {
      update: (state) => render(state),
      destroy() {
        for (const x of tiles) x.handle.destroy();
        vac?.destroy();
        root.innerHTML = "";
      },
    };
  },
};
