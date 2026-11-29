const MODULE_ID = "arknights-combat-tracker";
const VIDEO_EXT = /\.(webm|mp4|m4v)$/i;
const PORTRAIT_FLAG = "portrait";
const COLOR_FLAG = "barColor";
const LOGO_FLAG = "logo";
const VERSION = "1.9.0";
const SOCKET = `module.${MODULE_ID}`;
const INIT_BOX = 32; // px: height of the initiative container and size of the class box

let rootEl = null;
let lastTurnKey = null;

const localize = (key) => game.i18n.localize(`AKCT.${key}`);
const setting = (key) => game.settings.get(MODULE_ID, key);

/* -------------------------------------------- */
/*  Health colors window                         */
/* -------------------------------------------- */

const { ApplicationV2 } = foundry.applications.api;

class HpColorsMenu extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "akct-hp-colors",
    tag: "form",
    classes: ["akct-hp-menu"],
    window: { title: "AKCT.HpMenu.Title", icon: "fa-solid fa-heart-pulse", resizable: false },
    position: { width: 540 },
    form: { handler: HpColorsMenu.onSubmit, closeOnSubmit: true },
    actions: {
      addTier: HpColorsMenu.addTier,
      removeTier: HpColorsMenu.removeTier,
      resetTiers: HpColorsMenu.resetTiers
    }
  };

  constructor(options = {}) {
    super(options);
    const config = readHpConfig();
    this.tiers = config.tiers;
    this.includeEnemies = config.includeEnemies;
  }

  /** Read the rows as they are on screen right now. */
  syncFromForm() {
    const rows = [...(this.element?.querySelectorAll(".akct-tier") ?? [])];
    if (!rows.length) return;
    this.tiers = rows.map((row) => ({
      min: row.querySelector("[name=min]").valueAsNumber,
      color: row.querySelector("[name=color]").value
    }));
    this.includeEnemies = this.element.querySelector("[name=includeEnemies]")?.checked ?? false;
  }

  async _renderHTML() {
    const body = document.createElement("div");
    body.className = "akct-hp-menu-body";

    const intro = document.createElement("p");
    intro.className = "hint";
    intro.textContent = localize("HpMenu.Intro");
    body.append(intro);

    const preview = document.createElement("div");
    preview.className = "akct-hp-preview";
    body.append(preview);

    const list = document.createElement("div");
    list.className = "akct-tiers";
    this.tiers.forEach((tier, index) => {
      const row = document.createElement("div");
      row.className = "akct-tier";
      row.innerHTML = `
        <input type="color" name="color" value="${asHex(tier.color, "#ffffff")}">
        <label>${localize("HpMenu.From")}</label>
        <input type="number" name="min" min="0" max="100" step="1" value="${Number.isFinite(tier.min) ? tier.min : 0}">
        <span class="unit">%</span>
        <span class="range"></span>
        <button type="button" class="icon fa-solid fa-trash" data-action="removeTier" data-index="${index}"
          data-tooltip="${escapeAttr(localize("HpMenu.Remove"))}" ${this.tiers.length <= 1 ? "disabled" : ""}></button>`;
      list.append(row);
    });
    body.append(list);

    const add = document.createElement("button");
    add.type = "button";
    add.dataset.action = "addTier";
    add.innerHTML = `<i class="fa-solid fa-plus"></i> ${localize("HpMenu.Add")}`;
    body.append(add);

    const enemies = document.createElement("label");
    enemies.className = "akct-tier-enemies";
    enemies.innerHTML = `<input type="checkbox" name="includeEnemies" ${this.includeEnemies ? "checked" : ""}> ${localize("HpMenu.Enemies")}`;
    body.append(enemies);

    const footer = document.createElement("footer");
    footer.className = "form-footer";
    footer.innerHTML = `
      <button type="button" data-action="resetTiers"><i class="fa-solid fa-rotate-left"></i> ${localize("HpMenu.Reset")}</button>
      <button type="submit"><i class="fa-solid fa-floppy-disk"></i> ${localize("HpMenu.Save")}</button>`;
    body.append(footer);
    return body;
  }

  _replaceHTML(result, content) {
    content.replaceChildren(result);
  }

  _onRender() {
    this.refreshRanges();
    if (this._listening) return;
    this._listening = true;
    this.element.addEventListener("input", () => this.refreshRanges());
  }

  /** Update the "80% – 99%" labels and the preview strip from the current values. */
  refreshRanges() {
    const rows = [...this.element.querySelectorAll(".akct-tier")];
    const entries = rows.map((row) => ({
      row,
      min: Math.min(100, Math.max(0, row.querySelector("[name=min]").valueAsNumber || 0)),
      color: row.querySelector("[name=color]").value
    }));
    const sorted = [...entries].sort((a, b) => b.min - a.min);

    const segments = [];
    sorted.forEach((entry, index) => {
      const upper = index === 0 ? 100 : sorted[index - 1].min - 1;
      const lower = index === sorted.length - 1 ? 0 : entry.min;
      const same = upper <= lower;
      entry.row.querySelector(".range").textContent = same ? `${lower}%` : `${lower}% – ${upper}%`;
      segments.push({ color: entry.color, from: lower, to: Math.max(upper, lower) });
    });

    const preview = this.element.querySelector(".akct-hp-preview");
    preview.replaceChildren(...segments.reverse().map((segment) => {
      const part = document.createElement("div");
      part.style.background = segment.color;
      part.style.flexGrow = String(Math.max(1, segment.to - segment.from + 1));
      return part;
    }));
  }

  static addTier() {
    this.syncFromForm();
    const lowest = Math.min(...this.tiers.map((tier) => tier.min).filter(Number.isFinite), 100);
    this.tiers.push({ min: Math.max(0, lowest - 10), color: "#ffffff" });
    this.render();
  }

  static removeTier(event, target) {
    this.syncFromForm();
    if (this.tiers.length <= 1) return;
    this.tiers.splice(Number(target.dataset.index), 1);
    this.render();
  }

  static resetTiers() {
    this.tiers = DEFAULT_HP_TIERS.map((tier) => ({ ...tier }));
    this.includeEnemies = false;
    this.render();
  }

  static async onSubmit() {
    this.syncFromForm();
    const seen = new Set();
    const tiers = this.tiers
      .map((tier) => ({ min: Math.min(100, Math.max(0, Math.round(Number(tier.min) || 0))), color: asHex(tier.color, "#ffffff") }))
      .filter((tier) => !seen.has(tier.min) && seen.add(tier.min))
      .sort((a, b) => b.min - a.min);
    await game.settings.set(MODULE_ID, "hpTiers", { tiers, includeEnemies: this.includeEnemies });
  }
}

/* -------------------------------------------- */
/*  Settings (all world settings: the GM sets    */
/*  them and every player sees the result)       */
/* -------------------------------------------- */

Hooks.once("init", () => {
  const register = (key, data) => game.settings.register(MODULE_ID, key, {
    name: `AKCT.Settings.${key[0].toUpperCase()}${key.slice(1)}.Name`,
    hint: `AKCT.Settings.${key[0].toUpperCase()}${key.slice(1)}.Hint`,
    scope: "world",
    config: true,
    ...data
  });
  const layout = { onChange: () => applyLayout() };
  const redraw = { onChange: () => render() };
  const range = (min, max, step) => ({ type: Number, range: { min, max, step } });
  const color = (initial) => ({
    type: new foundry.data.fields.ColorField({ required: true, nullable: false, initial }),
    default: initial,
    ...layout
  });

  // Registered in the order they appear in the settings window, grouped by their name prefix.

  // General + layout
  register("enabled", { type: Boolean, default: true, ...redraw });
  register("topOffset", { ...range(0, 200, 2), default: 8, ...layout });
  register("scale", { ...range(60, 140, 5), default: 100, ...layout });
  register("rotateOrder", { type: Boolean, default: true, ...redraw });

  // Cards
  register("art", {
    type: String,
    choices: { token: "AKCT.Settings.Art.Token", actor: "AKCT.Settings.Art.Actor" },
    default: "token",
    ...redraw
  });
  register("portraitX", { ...range(0, 100, 5), default: 50, ...layout });
  register("portraitY", { ...range(0, 100, 5), default: 50, ...layout });
  register("portraitZoom", { ...range(100, 250, 5), default: 100, ...layout });
  register("autoClassLogo", { type: Boolean, default: true, ...redraw });
  register("manualClassLogo", { type: Boolean, default: false, ...redraw });
  register("classPath", { type: String, default: "", ...redraw });
  register("groupEnemies", { type: Boolean, default: true, ...redraw });

  // Colors
  register("colorPlayer", color("#36c5f4"));
  register("colorFriendly", color("#6fdc8c"));
  register("colorNeutral", color("#fae100"));
  register("colorHostile", color("#ff4a3d"));
  register("controlHover", color("#faf9f6"));

  // Health
  register("hpVisibility", {
    name: "AKCT.Settings.Hp.Name",
    hint: "AKCT.Settings.Hp.Hint",
    type: String,
    choices: {
      friendly: "AKCT.Settings.Hp.Friendly",
      all: "AKCT.Settings.Hp.All",
      none: "AKCT.Settings.Hp.None"
    },
    default: "friendly",
    ...redraw
  });
  // The health color tiers are edited in their own window (see HpColorsMenu), not in the settings list.
  game.settings.register(MODULE_ID, "hpTiers", {
    scope: "world",
    config: false,
    type: Object,
    default: { tiers: DEFAULT_HP_TIERS.map((tier) => ({ ...tier })), includeEnemies: false },
    onChange: () => render()
  });
  game.settings.registerMenu(MODULE_ID, "hpColors", {
    name: "AKCT.HpMenu.Name",
    label: "AKCT.HpMenu.Label",
    hint: "AKCT.HpMenu.Hint",
    icon: "fa-solid fa-heart-pulse",
    type: HpColorsMenu,
    restricted: true
  });

  // Turns
  register("turnControl", {
    type: String,
    choices: {
      all: "AKCT.Settings.TurnControl.All",
      own: "AKCT.Settings.TurnControl.Own",
      gm: "AKCT.Settings.TurnControl.Gm"
    },
    default: "all",
    ...redraw
  });
  register("timerEnabled", { type: Boolean, default: false, ...redraw });
  register("timerSeconds", { ...range(10, 600, 5), default: 60 });
  register("timerAutoSkip", { type: Boolean, default: true });
});

Hooks.once("ready", () => {
  console.log(`${MODULE_ID} | v${VERSION} loaded`);
  // Load a version-stamped copy of the stylesheet too, so a stale cached copy can't override the new rules.
  const sheet = document.createElement("link");
  sheet.rel = "stylesheet";
  sheet.href = foundry.utils.getRoute(`modules/${MODULE_ID}/styles/arknights-tracker.css`) + `?v=${VERSION}`;
  document.head.append(sheet);
  rootEl = document.createElement("div");
  rootEl.id = "akct-root";
  rootEl.className = "akct-root";
  rootEl.hidden = true;
  document.body.append(rootEl);

  rootEl.addEventListener("click", onClick);
  rootEl.addEventListener("dblclick", onDoubleClick);
  rootEl.addEventListener("keydown", onKeyDown);
  rootEl.addEventListener("pointerover", (ev) => onHover(ev, true));
  rootEl.addEventListener("pointerout", (ev) => onHover(ev, false));

  setupDragScroll();

  game.socket.on(SOCKET, onSocket);
  setupContextMenu();
  applyLayout();
  render();
  setInterval(tickTimer, 250);
});

const debouncedRender = foundry.utils.debounce(() => render(), 100);

for (const hook of [
  "createCombat", "updateCombat", "deleteCombat",
  "createCombatant", "updateCombatant", "deleteCombatant",
  "combatStart", "combatTurn", "combatRound",
  "canvasReady"
]) {
  Hooks.on(hook, debouncedRender);
}

// Actor and token updates happen constantly (every token move, every HP change anywhere), so only
// rebuild the tracker when the change is to someone in the current combat and could change what it shows.
const inCombat = (test) => game.combat?.combatants.some(test) ?? false;
const MOVEMENT_ONLY = new Set(["x", "y", "elevation", "rotation", "_id", "sort", "_stats"]);

Hooks.on("updateActor", (actor) => {
  if (inCombat((c) => c.actorId === actor.id)) debouncedRender();
});

for (const hook of ["createItem", "updateItem", "deleteItem"]) {
  Hooks.on(hook, (item) => {
    const actorId = item.parent?.id;
    if (actorId && inCombat((c) => c.actorId === actorId)) debouncedRender();
  });
}

Hooks.on("updateToken", (token, changes) => {
  if (Object.keys(changes).every((key) => MOVEMENT_ONLY.has(key))) return;
  if (inCombat((c) => c.tokenId === token.id)) debouncedRender();
});

// Turn timer: the active GM stamps the start of every turn on the combat.
for (const hook of ["combatStart", "combatTurn", "combatRound"]) {
  Hooks.on(hook, (combat) => setTurnTimer(combat));
}

function applyLayout() {
  if (!rootEl) return;
  const set = (key, value) => rootEl.style.setProperty(key, value);

  set("--akct-top", `${setting("topOffset")}px`);
  set("--akct-scale", String(setting("scale") / 100));
  set("--akct-art-x", `${setting("portraitX")}%`);
  set("--akct-art-y", `${setting("portraitY")}%`);
  set("--akct-art-zoom", String(setting("portraitZoom") / 100));

  set("--akct-tone-player", String(setting("colorPlayer")));
  set("--akct-tone-friendly", String(setting("colorFriendly")));
  set("--akct-tone-neutral", String(setting("colorNeutral")));
  set("--akct-tone-hostile", String(setting("colorHostile")));
  set("--akct-btn-hover", String(setting("controlHover")));
}

/* -------------------------------------------- */
/*  Helpers                                     */
/* -------------------------------------------- */

function el(tag, className, attrs = {}) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

function toneOf(combatant) {
  if (combatant.actor?.hasPlayerOwner) return "player";
  const disposition = combatant.token?.disposition;
  if (disposition === CONST.TOKEN_DISPOSITIONS.FRIENDLY) return "friendly";
  if (disposition === CONST.TOKEN_DISPOSITIONS.HOSTILE) return "hostile";
  return "neutral";
}

function artSrc(combatant) {
  const tokenImg = combatant.token?.texture?.src ?? combatant.img;
  const actorImg = combatant.actor?.img;
  const src = setting("art") === "actor" ? (actorImg || tokenImg) : (tokenImg || actorImg);
  return src || "icons/svg/mystery-man.svg";
}

function getHp(actor) {
  const system = actor?.system;
  const hp = system?.attributes?.hp ?? system?.hp ?? system?.health ?? system?.resources?.hp;
  if (!hp) return null;
  const value = Number(hp.value);
  const max = Number(hp.effectiveMax ?? hp.max);
  if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) return null;
  return { value, max, pct: Math.min(1, Math.max(0, value / max)) };
}

/* Health bar colors: a list of tiers (each "from X% up", with a color), edited in the Health colors window.
   Read once per render, not once per card. */

const DEFAULT_HP_TIERS = [
  { min: 100, color: "#ffffff" },
  { min: 80, color: "#6fdc8c" },
  { min: 50, color: "#fae100" },
  { min: 0, color: "#ff4a3d" }
];

let hpPalette = null;

const hexToTriplet = (hex, fallback = "255, 255, 255") => {
  const match = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(String(hex));
  return match ? match.slice(1, 4).map((part) => parseInt(part, 16)).join(", ") : fallback;
};

function readHpConfig() {
  const config = setting("hpTiers");
  const tiers = Array.isArray(config?.tiers) && config.tiers.length ? config.tiers : DEFAULT_HP_TIERS;
  return {
    tiers: tiers
      .map((tier) => ({ min: Math.min(100, Math.max(0, Number(tier.min) || 0)), color: asHex(tier.color, "#ffffff") }))
      .sort((a, b) => b.min - a.min),
    includeEnemies: Boolean(config?.includeEnemies)
  };
}

function readHpPalette() {
  const config = readHpConfig();
  return {
    tiers: config.tiers.map((tier) => ({ min: tier.min, rgb: hexToTriplet(tier.color) })),
    enemies: config.includeEnemies
  };
}

/** The first tier (highest "from" percentage first) that the health percentage reaches. */
function hpColorFor(pct) {
  const palette = hpPalette ?? readHpPalette();
  const percent = pct * 100;
  const tier = palette.tiers.find((entry) => percent >= entry.min) ?? palette.tiers[palette.tiers.length - 1];
  return tier.rgb;
}

function canSeeHp(combatant, tone) {
  if (game.user.isGM || combatant.isOwner) return true;
  const mode = setting("hpVisibility");
  if (mode === "all") return true;
  if (mode === "none") return false;
  return tone === "player" || tone === "friendly";
}

function formatInitiative(value) {
  if (value === null || value === undefined) return "–";
  return String(Math.round(value * 100) / 100);
}

/** Player characters can have their own portrait placement; everyone else uses the defaults. */
/* Class logo: picked automatically from the actor's class using the images in images/class */

const CLASS_NAMES = ["Caster", "Defender", "Guard", "Marksman", "Medic", "Specialist", "Supporter", "Vanguard"];
const CLASS_WORDS = new RegExp(`\\b(${CLASS_NAMES.join("|")})\\b`, "i");
const CLASS_KEYS = /class|profession|role|archetype/i;
const CLASS_SPOTS = [
  "system.details.class", "system.class", "system.details.operatorClass", "system.operatorClass",
  "system.profession", "system.details.profession", "system.attributes.class", "system.details.role", "system.role"
];

let classCache = new Map();

/** "guard", "Guard (Lord)", {value: "Guard"} ... -> "Guard". "Vanguard" never matches "Guard". */
function matchClass(value, depth = 0) {
  if (value == null || depth > 2) return null;
  if (typeof value === "string") {
    const found = CLASS_WORDS.exec(value)?.[1]?.toLowerCase();
    return CLASS_NAMES.find((name) => name.toLowerCase() === found) ?? null;
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      const match = matchClass(entry, depth + 1);
      if (match) return match;
    }
    return null;
  }
  if (typeof value === "object") {
    for (const key of ["value", "name", "label", "id", "key"]) {
      const match = matchClass(value[key], depth + 1);
      if (match) return match;
    }
  }
  return null;
}

function scanForClass(object, depth = 0, budget = { left: 250 }) {
  if (!object || typeof object !== "object" || depth > 3) return null;
  for (const [key, value] of Object.entries(object)) {
    if (budget.left-- <= 0) return null;
    if (CLASS_KEYS.test(key)) {
      const match = matchClass(value);
      if (match) return match;
    }
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const match = scanForClass(value, depth + 1, budget);
      if (match) return match;
    }
  }
  return null;
}

function detectClass(actor) {
  if (!actor) return null;

  // 1. The path chosen in the settings, if any.
  const path = String(setting("classPath") ?? "").trim();
  if (path) {
    const match = matchClass(foundry.utils.getProperty(actor, path));
    if (match) return match;
  }

  // 2. Common places systems keep a class.
  for (const spot of CLASS_SPOTS) {
    const match = matchClass(foundry.utils.getProperty(actor, spot));
    if (match) return match;
  }

  // 3. A class-type item on the actor.
  for (const item of actor.items ?? []) {
    if (/class|profession|archetype/i.test(item.type)) {
      const match = matchClass(item.name);
      if (match) return match;
    }
  }

  // 4. Any field on the actor whose name mentions class / profession / role.
  const fromData = scanForClass(actor._source?.system);
  if (fromData) return fromData;

  // 5. An item that is named exactly after a class.
  for (const item of actor.items ?? []) {
    const name = item.name?.trim().toLowerCase();
    const match = CLASS_NAMES.find((entry) => entry.toLowerCase() === name);
    if (match) return match;
  }
  return null;
}

function classLogoFor(actor) {
  if (!actor || !setting("autoClassLogo")) return null;
  if (!classCache.has(actor.id)) {
    const name = detectClass(actor);
    classCache.set(actor.id, name ? foundry.utils.getRoute(`modules/${MODULE_ID}/images/class/${name}.png`) : null);
  }
  return classCache.get(actor.id);
}

function isPlayerPortrait(actor) {
  return actor?.type === "character" || Boolean(actor?.hasPlayerOwner);
}

function portraitValues(actor) {
  const flag = actor?.getFlag(MODULE_ID, PORTRAIT_FLAG);
  return {
    x: flag?.x ?? setting("portraitX"),
    y: flag?.y ?? setting("portraitY"),
    zoom: flag?.zoom ?? setting("portraitZoom")
  };
}

function applyPortrait(slot, { x, y, zoom }) {
  slot.style.setProperty("--akct-art-x", `${x}%`);
  slot.style.setProperty("--akct-art-y", `${y}%`);
  slot.style.setProperty("--akct-art-zoom", String(zoom / 100));
}

/* -------------------------------------------- */
/*  Combat helpers                              */
/* -------------------------------------------- */

function isActiveGM() {
  return game.users.activeGM?.isSelf ?? false;
}

async function setDefeated(combatant, defeated) {
  await combatant.update({ defeated });
  const statusId = CONFIG.specialStatusEffects?.DEFEATED;
  if (statusId) await combatant.actor?.toggleStatusEffect(statusId, { overlay: true, active: defeated });
}

async function pingCombatant(combatant) {
  const token = combatant?.token?.object;
  if (!canvas.ready || !token || combatant.token.parent?.id !== canvas.scene?.id) return;
  if (!token.visible) {
    ui.notifications.warn(localize("Tool.PingInvisible"));
    return;
  }
  await canvas.ping(token.center);
}

async function applyTempHp(actor, amount) {
  if (!Number.isFinite(amount) || amount <= 0) return;
  if (typeof actor.applyTempHP === "function") return actor.applyTempHP(amount);
  const path = "system.attributes.hp.temp";
  if (foundry.utils.hasProperty(actor, path)) {
    const current = Number(foundry.utils.getProperty(actor, path)) || 0;
    return actor.update({ [path]: Math.max(current, amount) });
  }
}

function hasTempHp(actor) {
  return Boolean(actor) && foundry.utils.hasProperty(actor, "system.attributes.hp.temp");
}

/* Turn timer */

let pendingTimerKey = null;
let expiredKey = null;

const turnId = (combat) => `${combat.round}:${combat.turn}`;

async function setTurnTimer(combat) {
  if (!combat?.started || !setting("timerEnabled") || !isActiveGM()) return;
  const key = turnId(combat);
  if (pendingTimerKey === `${combat.id}:${key}`) return;
  pendingTimerKey = `${combat.id}:${key}`;
  try {
    await combat.setFlag(MODULE_ID, "turn", { start: game.time.serverTime, key });
  } finally {
    pendingTimerKey = null;
  }
}

function timerState(combat) {
  if (!setting("timerEnabled") || !combat?.started) return null;
  const flag = combat.getFlag(MODULE_ID, "turn");
  if (!flag || flag.key !== turnId(combat)) return null;
  const total = setting("timerSeconds");
  const remaining = Math.max(0, total - (game.time.serverTime - flag.start) / 1000);
  return { total, remaining };
}

function formatTime(seconds) {
  const whole = Math.ceil(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function updateTimerEls({ total, remaining }) {
  const text = formatTime(remaining);
  const width = `${Math.round((remaining / total) * 1000) / 10}%`;
  for (const timer of rootEl?.querySelectorAll(".akct-timer") ?? []) {
    const label = timer.querySelector("span");
    const fill = timer.querySelector("i");
    if (label.textContent !== text) label.textContent = text;
    if (fill.style.width !== width) fill.style.width = width;
    timer.classList.toggle("is-low", remaining <= 10);
  }
}

async function tickTimer() {
  const combat = game.combat;
  if (!combat?.started || !setting("timerEnabled")) return;

  const state = timerState(combat);
  if (!state) {
    await setTurnTimer(combat);
    return;
  }
  updateTimerEls(state);

  if (state.remaining > 0 || !setting("timerAutoSkip") || !isActiveGM()) return;
  const key = `${combat.id}:${turnId(combat)}`;
  if (expiredKey === key) return;
  expiredKey = key;
  await combat.nextTurn();
}

/* -------------------------------------------- */
/*  Rendering                                   */
/* -------------------------------------------- */

function render() {
  if (!rootEl) return;
  hpPalette = readHpPalette();
  classCache = new Map();

  const combat = game.combat;
  const turns = combat ? combat.turns.filter((c) => game.user.isGM || !c.hidden) : [];

  if (!setting("enabled") || !combat || !turns.length) {
    rootEl.hidden = true;
    rootEl.replaceChildren();
    lastTurnKey = null;
    return;
  }

  const previousScroll = rootEl.querySelector(".akct-track")?.scrollLeft ?? 0;
  const activeId = combat.started ? combat.combatant?.id : null;

  const bar = el("div", "akct-bar");
  bar.append(buildRoundPanel(combat));

  // One tile per combatant, or one per group of identical enemies.
  const tiles = setting("groupEnemies") ? groupTurns(turns) : turns.map((combatant) => ({ members: [combatant] }));
  const rotate = setting("rotateOrder");
  const activeTile = tiles.findIndex((tile) => tile.members.some((member) => member.id === activeId));

  let ordered;
  if (rotate && activeTile >= 0) {
    // The active turn stays on the far right. The tile that just finished moves to the far left,
    // and the rest follow in turn order from right to left.
    ordered = tiles.map((_, index) => tiles[(activeTile + tiles.length - 1 - index) % tiles.length]);
  } else {
    // Ascending display order: lowest initiative on the left, highest on the right.
    ordered = [...tiles].reverse();
  }

  const track = el("div", "akct-track");
  const rotating = rotate && activeTile >= 0;
  if (rotating) track.classList.add("is-rotate");

  // Round divider: a golden line where one round ends and the next begins. Turns run from the right
  // end of the tracker toward the left, so when the last tile of the round and the first tile of the
  // next round are side by side, the line sits between them. Otherwise (the usual ascending order, or
  // when the first tile is the active one at the right end) it sits on the far-left edge, where the round
  // wraps around.
  const showDivider = combat.started && tiles.length > 1;
  const firstTile = tiles[0];
  const lastTile = tiles[tiles.length - 1];
  const seamIndex = ordered.findIndex((tile, index) => tile === firstTile && ordered[index + 1] === lastTile);

  ordered.forEach((tile, index) => {
    const slot = buildCard(tile.members, activeId);
    if (showDivider) {
      if (seamIndex >= 0 && index === seamIndex) slot.classList.add("round-break");
      else if (seamIndex < 0 && index === 0) slot.classList.add("round-break-left");
    }
    track.append(slot);
  });
  bar.append(track);

  const controls = buildControls(combat);
  if (controls) bar.append(controls);

  rootEl.replaceChildren(bar);
  rootEl.hidden = false;

  track.scrollLeft = previousScroll;

  // A "new turn" is when a different tile becomes active (turns inside one group don't count).
  const activeSlot = track.querySelector(".akct-slot.is-active");
  const turnKey = activeSlot
    ? `${combat.id}:${combat.round}:${activeSlot.dataset.groupIds ?? activeSlot.dataset.combatantId}`
    : null;
  const isNewTurn = turnKey !== lastTurnKey;
  lastTurnKey = turnKey;

  if (activeSlot && isNewTurn) {
    activeSlot.classList.add("is-new");
    requestAnimationFrame(() => {
      // With the active turn kept on the right, "following" it means scrolling to the right end.
      if (rotate) track.scrollTo({ left: track.scrollWidth, behavior: "smooth" });
      else followActive(track, activeSlot);
    });
  }
}

/** Click and drag the tracker sideways to scroll it when there are too many cards. */
let suppressClick = false;

function setupDragScroll() {
  let drag = null;

  rootEl.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0 || !ev.target.closest(".akct-track")) return;
    if (ev.target.closest("[data-slot-action]")) return;
    const track = ev.target.closest(".akct-track");
    drag = { x: ev.clientX, left: track.scrollLeft, moved: false };
  });

  window.addEventListener("pointermove", (ev) => {
    if (!drag) return;
    const track = rootEl.querySelector(".akct-track");
    if (!track) return;
    const dx = ev.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) < 5) return;
    drag.moved = true;
    track.classList.add("is-dragging");
    track.scrollLeft = drag.left - dx;
  });

  const finish = () => {
    if (!drag) return;
    if (drag.moved) {
      // The click that ends a drag shouldn't select a token or open a sheet.
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
    }
    rootEl.querySelector(".akct-track")?.classList.remove("is-dragging");
    drag = null;
  };
  window.addEventListener("pointerup", finish);
  window.addEventListener("pointercancel", finish);
}

/**
 * Keep the active card in view: scroll the tracker so it is centered. Measured from on-screen positions
 * (not offsetLeft), so the round panel beside the track and the tracker size setting don't throw it off.
 */
function followActive(track, slot, behavior = "smooth") {
  const trackBox = track.getBoundingClientRect();
  const slotBox = slot.getBoundingClientRect();
  const scale = trackBox.width / (track.offsetWidth || 1) || 1;
  const slotLeft = (slotBox.left - trackBox.left) / scale + track.scrollLeft;
  const left = slotLeft - track.clientWidth / 2 + slot.offsetWidth / 2;
  track.scrollTo({ left: Math.max(0, left), behavior });
}

/** Plain icon controls (no native <button>, so no Foundry button styling gets in the way). */
function iconControl(className, action, icon, label, attrs = {}) {
  const node = el("div", className, {
    role: "button",
    tabindex: "0",
    "data-tooltip": label,
    "data-tooltip-direction": "DOWN",
    "aria-label": label,
    ...attrs
  });
  node.append(el("i", `fa-solid ${icon}`));
  return node;
}

function roundButton(action, icon, label, disabled = false) {
  const node = iconControl("akct-round-btn", action, icon, label, { "data-action": action });
  if (disabled) {
    node.classList.add("is-disabled");
    node.setAttribute("aria-disabled", "true");
    node.tabIndex = -1;
  }
  return node;
}

function buildRoundPanel(combat) {
  const round = combat.started ? String(combat.round) : "–";
  const panel = el("div", "akct-round");

  // Top part: round icon, the round number, and (GM only) round skip buttons.
  const main = el("div", "akct-round-main");

  const icon = el("div", "akct-round-icon");
  icon.append(el("i", "fa-solid fa-rotate"));
  main.append(icon);

  const number = el("div", "akct-round-num");
  number.textContent = round;
  main.append(number);

  if (game.user.isGM && combat.started) {
    const nav = el("div", "akct-round-nav");
    nav.append(roundButton("prevRound", "fa-angles-left", localize("PrevRound"), combat.round <= 1));
    nav.append(roundButton("nextRound", "fa-angles-right", localize("NextRound")));
    main.append(nav);
  }
  panel.append(main);

  // Bottom bar: the turn timer.
  const state = timerState(combat);
  if (state) {
    const timer = el("div", "akct-timer");
    const label = el("b");
    label.textContent = localize("TimerLabel");
    const bar = el("div", "akct-timer-bar");
    bar.append(document.createElement("i"));
    timer.append(label, el("span"), bar);
    panel.append(timer);
    queueMicrotask(() => updateTimerEls(state));
  }

  panel.dataset.tooltip = `${localize("Round")} ${round}`;
  panel.dataset.tooltipDirection = "DOWN";
  return panel;
}

/**
 * Group identical enemies into one tile: same actor, same initiative, same hostility (and the same
 * defeated / hidden state). Player characters and combatants without an initiative are never grouped.
 * Each tile sits where its first member sits in the turn order.
 */
function groupTurns(turns) {
  const groups = new Map();
  const tiles = [];
  for (const combatant of turns) {
    const actor = combatant.actor;
    const canGroup = actor && combatant.actorId && !isPlayerPortrait(actor) && Number.isFinite(combatant.initiative);
    if (!canGroup) {
      tiles.push({ members: [combatant] });
      continue;
    }
    const key = [combatant.actorId, combatant.initiative, toneOf(combatant), combatant.isDefeated, combatant.hidden].join("|");
    let tile = groups.get(key);
    if (!tile) {
      tile = { members: [] };
      groups.set(key, tile);
      tiles.push(tile);
    }
    tile.members.push(combatant);
  }
  return tiles;
}

function buildCard(members, activeId) {
  const activeMember = members.find((member) => member.id === activeId);
  const combatant = activeMember ?? members[0];
  const count = members.length;

  const tone = toneOf(combatant);
  const slot = el("div", `akct-slot tone-${tone}`, {
    role: "button",
    tabindex: "0",
    "data-combatant-id": combatant.id
  });
  if (activeMember) slot.classList.add("is-active");
  if (count > 1) {
    slot.classList.add("is-group");
    slot.dataset.groupIds = members.map((member) => member.id).join(",");
  }
  if (combatant.isDefeated) slot.classList.add("is-defeated");
  if (combatant.hidden) slot.classList.add("is-hidden");

  const actor = combatant.actor;
  if (isPlayerPortrait(actor) && actor.getFlag(MODULE_ID, PORTRAIT_FLAG)) {
    applyPortrait(slot, portraitValues(actor));
  }

  // Player-chosen top bar color (stored on the actor, so everyone sees it).
  const barColor = isPlayerPortrait(actor) ? actor.getFlag(MODULE_ID, COLOR_FLAG) : null;
  if (barColor) slot.style.setProperty("--tone", barColor);

  const card = el("div", "akct-card");

  const src = artSrc(combatant);
  let art;
  if (VIDEO_EXT.test(src)) {
    art = el("video", "akct-art", { preload: "metadata", muted: "", playsinline: "" });
    art.muted = true;
  } else {
    art = el("img", "akct-art", { alt: "", draggable: "false", decoding: "async" });
  }
  art.src = src;
  card.append(art);

  // Initiative: one horizontal container centered along the top of the card. The class box and the
  // number box sit side by side inside it, connected. Sizes are also set inline so the container (not the logo image)
  // decides how big everything is, whatever the stylesheet says.
  const init = el("div", "akct-init");
  init.style.cssText = `position:absolute;top:0;left:50%;transform:translateX(-50%);height:${INIT_BOX}px;display:flex;flex-direction:row;align-items:stretch;overflow:hidden;`;

  // A logo picked by hand wins; otherwise the class is detected from the actor. Enemies only show a
  // detected class to the GM, so players don't learn it.
  const manualLogo = setting("manualClassLogo") ? actor?.getFlag(MODULE_ID, LOGO_FLAG) : null;
  const detectedLogo = manualLogo ? null : classLogoFor(actor);
  const logo = manualLogo || detectedLogo;
  const showLogo = isPlayerPortrait(actor) || Boolean(logo && (game.user.isGM || tone !== "hostile"));
  if (showLogo) {
    const logoBox = el("div", "akct-init-logo");
    logoBox.style.cssText = `width:${INIT_BOX}px;height:${INIT_BOX}px;flex:none;overflow:hidden;`;
    if (logo) {
      const img = el("img", "", { src: logo, alt: "", draggable: "false" });
      const inner = INIT_BOX - 7;
      img.style.cssText = `display:block;width:${inner}px;height:${inner}px;max-width:${inner}px;max-height:${inner}px;object-fit:contain;`;
      logoBox.append(img);
    } else {
      logoBox.classList.add("is-placeholder");
      logoBox.dataset.tooltip = localize(setting("manualClassLogo") ? "LogoPlaceholder" : "LogoPlaceholderAuto");
      logoBox.dataset.tooltipDirection = "DOWN";
      logoBox.append(el("i", "fa-regular fa-image"));
    }
    init.append(logoBox);
  }

  const number = el("div", "akct-init-num");
  number.style.cssText = `height:${INIT_BOX}px;min-width:${INIT_BOX}px;flex:none;`;
  if (!Number.isFinite(combatant.initiative) && combatant.isOwner) {
    // No initiative yet: a dice button takes the number's place.
    number.append(iconControl("akct-init-roll", "rollInitiative", "fa-dice-d20", localize("Tool.Roll"), {
      "data-slot-action": "rollInitiative"
    }));
  } else {
    number.textContent = formatInitiative(combatant.initiative);
  }
  init.append(number);

  // Players don't get to see the names of enemies (the GM and the enemy's owner still do).
  const nameHidden = tone === "hostile" && !game.user.isGM && !combatant.isOwner;
  if (!nameHidden) {
    const name = el("div", "akct-name");
    name.textContent = count > 1 ? (combatant.actor?.name ?? combatant.name) : combatant.name;
    card.append(name);
  }

  let tooltip = "";

  // Bottom bar: health fill with a glow cast up over the portrait.
  const canSee = canSeeHp(combatant, tone);
  let hp = null;
  if (canSee) {
    // For a group, the bar is the whole group's health pooled together.
    const readings = members.map((member) => getHp(member.actor)).filter(Boolean);
    if (readings.length) {
      const value = readings.reduce((sum, reading) => sum + reading.value, 0);
      const max = readings.reduce((sum, reading) => sum + reading.max, 0);
      hp = { value, max, pct: Math.min(1, Math.max(0, value / max)) };
    }
  }
  const bar = el("div", "akct-hp");
  if (tone === "hostile") bar.classList.add("is-enemy");
  const fill = document.createElement("i");
  if (hp) {
    // Enemies keep their red bar unless the Health colors window says to color them too.
    if (tone !== "hostile" || (hpPalette ?? readHpPalette()).enemies) bar.style.setProperty("--glow-c", hpColorFor(hp.pct));
    fill.style.width = `${hp.pct * 100}%`;
    tooltip = `HP ${hp.value}/${hp.max}${count > 1 ? ` (×${count})` : ""}`;
  } else {
    // No health data: dim white. Health hidden from this player: full red bar that says nothing about real HP.
    bar.classList.add(canSee ? "is-plain" : "is-masked");
    fill.style.width = "100%";
  }
  bar.append(fill);
  card.append(bar);

  card.append(el("div", "akct-flash"));
  slot.append(card);
  slot.append(init);
  if (count > 1) {
    const badge = el("div", "akct-count");
    badge.textContent = `×${count}`;
    slot.append(badge);
  }

  // Hover tools sit on the slot, above the card.
  slot.append(buildTools(combatant));

  if (tooltip) {
    slot.dataset.tooltip = tooltip;
    slot.dataset.tooltipDirection = "DOWN";
  }
  const label = nameHidden ? localize("Enemy") : (count > 1 ? (combatant.actor?.name ?? combatant.name) : combatant.name);
  slot.setAttribute("aria-label", count > 1 ? `${label} ×${count}` : label);
  return slot;
}

/** Icon-only controls that appear while hovering a card: hide, mark defeated, ping. */
function buildTools(combatant) {
  const tools = el("div", "akct-tools");
  const add = (action, icon, label, on = false) => {
    const tool = iconControl("akct-tool", action, icon, label, { "data-slot-action": action });
    if (on) tool.classList.add("is-on");
    tools.append(tool);
  };

  if (game.user.isGM) {
    add("toggleHidden", combatant.hidden ? "fa-eye" : "fa-eye-slash", localize(combatant.hidden ? "Tool.Show" : "Tool.Hide"));
    add("toggleDefeated", "fa-skull", localize(combatant.isDefeated ? "Tool.MarkAlive" : "Tool.MarkDefeated"), combatant.isDefeated);
  }
  if (combatant.token) add("ping", "fa-bullseye", localize("Tool.Ping"));
  return tools;
}

function buildControls(combat) {
  const isGM = game.user.isGM;
  const myTurn = Boolean(combat.started && combat.combatant?.isOwner);
  const mode = setting("turnControl");
  const wrap = el("div", "akct-controls");
  const add = (action, icon, label, extra, disabled = false) => {
    const btn = el("button", "akct-btn", {
      type: "button",
      "data-action": action,
      "data-tooltip": label,
      "data-tooltip-direction": "DOWN",
      "aria-label": label
    });
    btn.append(el("i", `fa-solid ${icon}`));
    if (extra) btn.classList.add(extra);
    if (disabled) {
      btn.classList.add("is-disabled");
      btn.setAttribute("aria-disabled", "true");
    }
    wrap.append(btn);
  };

  if (!combat.started) {
    if (isGM) add("start", "fa-play", localize("Begin"), "is-primary");
  } else if (isGM) {
    add("prev", "fa-backward-step", localize("Previous"));
    add("next", "fa-forward-step", localize("Next"));
    add("end", "fa-flag-checkered", localize("EndCombat"));
  } else if (mode === "all") {
    add("prev", "fa-backward-step", localize("Previous"));
    add("next", "fa-forward-step", localize("Next"));
  } else if (mode === "own") {
    // Visible to everyone, but only usable on your own turn.
    add("prev", "fa-backward-step", localize("Previous"), null, !myTurn);
    add("next", "fa-forward-step", myTurn ? localize("EndTurn") : localize("Next"), null, !myTurn);
  } else if (myTurn) {
    add("next", "fa-forward-step", localize("EndTurn"));
  }

  if (isGM) {
    add("rollAll", "fa-users", localize("RollAll"));
    add("rollNpcs", "fa-users-gear", localize("RollNpcs"));
  }
  return wrap.childElementCount ? wrap : null;
}

/* -------------------------------------------- */
/*  Interaction                                 */
/* -------------------------------------------- */

async function handleAction(action) {
  const combat = game.combat;
  if (!combat) return;
  switch (action) {
    case "start": return combat.startCombat();
    case "prev": return changeTurn("prev", combat);
    case "next": return changeTurn("next", combat);
    case "end": return combat.endCombat();
    case "prevRound": return combat.previousRound();
    case "nextRound": return combat.nextRound();
    case "rollAll": return combat.rollAll();
    case "rollNpcs": return combat.rollNPC();
  }
}

/**
 * Previous / next turn. The GM (and the owner of the current combatant, for "next") can change the turn
 * directly; anyone else asks the active GM's client to do it through a socket message, because Foundry
 * only lets those users update the combat.
 */
async function changeTurn(action, combat) {
  if (game.user.isGM) return action === "next" ? combat.nextTurn() : combat.previousTurn();
  if (action === "next" && combat.combatant?.isOwner) return combat.nextTurn();
  if (!game.users.activeGM) return ui.notifications.warn(localize("NoGM"));
  game.socket.emit(SOCKET, { type: "turn", action, combatId: combat.id, round: combat.round, turn: combat.turn, userId: game.user.id });
}

async function onSocket(message, senderId) {
  if (message?.type !== "turn") return;
  if (game.users.activeGM?.id !== game.user.id) return; // only one GM client acts

  const combat = game.combats.get(message.combatId);
  // Foundry passes the real sender as the second argument when it can; fall back to the claimed id.
  const sender = game.users.get(typeof senderId === "string" ? senderId : message.userId);
  if (!combat?.started || !sender) return;
  // Ignore stale or repeated requests (the turn already moved on).
  if (combat.round !== message.round || combat.turn !== message.turn) return;

  const mode = setting("turnControl");
  const allowed = mode === "all" || (mode === "own" && combat.combatant?.testUserPermission(sender, "OWNER"));
  if (!allowed) return;

  if (message.action === "next") await combat.nextTurn();
  else if (message.action === "prev") await combat.previousTurn();
}

async function runSlotAction(action, combatant, members = [combatant]) {
  if (!combatant) return;
  switch (action) {
    case "toggleHidden": {
      const hidden = !combatant.hidden;
      return Promise.all(members.map((member) => member.update({ hidden })));
    }
    case "toggleDefeated": {
      const defeated = !combatant.isDefeated;
      return Promise.all(members.map((member) => setDefeated(member, defeated)));
    }
    case "ping": return pingCombatant(combatant);
    case "rollInitiative": return rollInitiativeNative(combatant);
  }
}

function getCombatant(slot) {
  return game.combat?.combatants.get(slot?.dataset.combatantId);
}

/** Every combatant behind a tile: the whole group, or just the one. */
function getMembers(slot) {
  const ids = slot?.dataset.groupIds?.split(",") ?? [slot?.dataset.combatantId];
  return ids.map((id) => game.combat?.combatants.get(id)).filter(Boolean);
}

function focusCombatant(combatant, members = [combatant]) {
  const token = combatant?.token?.object;
  if (!token) return;
  if (game.user.isGM || token.isVisible) {
    canvas.animatePan({ x: token.center.x, y: token.center.y, duration: 400 });
  }
  // Select the token, or every token you own in the group.
  const owned = members.map((member) => member.token?.object).filter((object) => object?.isOwner);
  owned.forEach((object, index) => object.control({ releaseOthers: index === 0 }));
}

function onClick(ev) {
  if (suppressClick) return;
  const slotAction = ev.target.closest("[data-slot-action]");
  if (slotAction) {
    const tile = slotAction.closest(".akct-slot");
    runSlotAction(slotAction.dataset.slotAction, getCombatant(tile), getMembers(tile));
    return;
  }
  const actionEl = ev.target.closest("[data-action]");
  if (actionEl) {
    if (actionEl.getAttribute("aria-disabled") === "true") return;
    if (actionEl instanceof HTMLButtonElement) actionEl.blur();
    handleAction(actionEl.dataset.action);
    return;
  }
  const slot = ev.target.closest(".akct-slot");
  if (slot) focusCombatant(getCombatant(slot), getMembers(slot));
}

function onDoubleClick(ev) {
  if (suppressClick) return;
  if (ev.target.closest("[data-action], [data-slot-action]")) return;
  const slot = ev.target.closest(".akct-slot");
  const actor = getCombatant(slot)?.actor;
  if (actor?.testUserPermission(game.user, "OBSERVER")) actor.sheet?.render(true);
}

function onKeyDown(ev) {
  if (ev.key !== "Enter" && ev.key !== " ") return;
  const control = ev.target.closest?.("[data-action], [data-slot-action]");
  if (control) {
    ev.preventDefault();
    control.click();
    return;
  }
  const slot = ev.target.closest?.(".akct-slot");
  if (!slot) return;
  ev.preventDefault();
  focusCombatant(getCombatant(slot), getMembers(slot));
}

function onHover(ev, state) {
  const slot = ev.target.closest?.(".akct-slot");
  if (!slot || slot.contains(ev.relatedTarget)) return;
  try {
    const token = getCombatant(slot)?.token?.object;
    if (token?.isVisible) token.hover = state;
  } catch (err) {
    // Hover highlighting is cosmetic; ignore API differences.
  }
}

/* -------------------------------------------- */
/*  Right-click menu: Foundry's own context menu */
/* -------------------------------------------- */

function setupContextMenu() {
  const ContextMenuClass = foundry.applications?.ux?.ContextMenu ?? globalThis.ContextMenu;
  if (!ContextMenuClass) return;

  const toElement = (target) => (target instanceof HTMLElement ? target : target?.[0]);
  const combatantOf = (target) => game.combat?.combatants.get(toElement(target)?.dataset.combatantId);
  const membersOf = (target) => getMembers(toElement(target));
  const icon = (name) => `<i class="fa-solid ${name}"></i>`;

  const isMine = (target) => {
    const actor = combatantOf(target)?.actor;
    return Boolean(actor && isPlayerPortrait(actor) && actor.isOwner);
  };

  const items = [
    {
      name: "AKCT.Menu.EditPortrait",
      icon: icon("fa-crop-simple"),
      condition: isMine,
      callback: (target) => {
        const combatant = combatantOf(target);
        if (combatant) openPortraitDialog(combatant.actor, combatant.id);
      }
    },
    {
      name: "AKCT.Menu.BarColor",
      icon: icon("fa-palette"),
      condition: isMine,
      callback: (target) => {
        const combatant = combatantOf(target);
        if (combatant) openColorDialog(combatant.actor, combatant.id);
      }
    },
    {
      name: "AKCT.Menu.SetLogo",
      icon: icon("fa-image"),
      condition: (target) => setting("manualClassLogo") && isMine(target),
      callback: (target) => {
        const actor = combatantOf(target)?.actor;
        if (actor) openLogoPicker(actor);
      }
    },
    {
      name: "AKCT.Menu.RemoveLogo",
      icon: icon("fa-circle-xmark"),
      condition: (target) => setting("manualClassLogo") && isMine(target) && Boolean(combatantOf(target).actor.getFlag(MODULE_ID, LOGO_FLAG)),
      callback: (target) => combatantOf(target)?.actor.unsetFlag(MODULE_ID, LOGO_FLAG)
    },
    {
      name: "AKCT.Menu.Update",
      icon: icon("fa-pen-to-square"),
      condition: () => game.user.isGM,
      callback: (target) => {
        const combatant = combatantOf(target);
        if (combatant) openCombatantConfig(combatant);
      }
    },
    {
      name: "AKCT.Menu.ClearInitiative",
      icon: icon("fa-rotate-left"),
      condition: (target) => game.user.isGM && Number.isFinite(combatantOf(target)?.initiative),
      callback: (target) => Promise.all(membersOf(target).map((member) => member.update({ initiative: null })))
    },
    {
      name: "AKCT.Menu.Reroll",
      icon: icon("fa-dice-d20"),
      condition: () => game.user.isGM,
      callback: (target) => {
        const combatant = combatantOf(target);
        if (combatant) rollInitiativeNative(combatant, { reroll: true });
      }
    },
    {
      name: "AKCT.Menu.TempHp",
      icon: icon("fa-heart-circle-plus"),
      condition: (target) => {
        const actor = combatantOf(target)?.actor;
        return Boolean(actor?.isOwner && hasTempHp(actor));
      },
      callback: (target) => {
        const actor = combatantOf(target)?.actor;
        if (actor) openTempHpDialog(actor);
      }
    },
    {
      name: "AKCT.Menu.Remove",
      icon: icon("fa-trash"),
      condition: () => game.user.isGM,
      callback: (target) => Promise.all(membersOf(target).map((member) => member.delete()))
    }
  ];

  new ContextMenuClass(rootEl, ".akct-slot", items, { jQuery: false, fixed: true });
}

function openCombatantConfig(combatant) {
  const Config = foundry.applications?.sheets?.CombatantConfig;
  if (Config) return new Config({ document: combatant }).render({ force: true });
  return combatant.sheet?.render(true);
}

const escapeAttr = (text) => String(text).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/**
 * Roll initiative the way Foundry and the game system do it, with no dialog of our own.
 * If the system has its own initiative prompt (for example D&D 5e's roll dialog) that is used;
 * otherwise this is Foundry's standard initiative roll, the same one the combat tracker's dice button makes.
 */
async function rollInitiativeNative(combatant, { reroll = false } = {}) {
  const combat = combatant?.combat;
  if (!combat) return;

  const actor = combatant.actor;
  if (typeof actor?.rollInitiativeDialog === "function") {
    try {
      return await actor.rollInitiativeDialog(reroll ? { rerollInitiative: true } : {});
    } catch (err) {
      console.warn(`${MODULE_ID} | The system's initiative prompt failed, using Foundry's roll instead.`, err);
    }
  }
  return combat.rollInitiative([combatant.id]);
}

async function openTempHpDialog(actor) {
  const amount = await foundry.applications.api.DialogV2.prompt({
    window: { title: game.i18n.format("AKCT.TempHp.Title", { name: actor.name }) },
    content: `<div class="form-group"><label>${localize("TempHp.Label")}</label><div class="form-fields"><input type="number" name="amount" min="1" step="1" autofocus></div></div>`,
    ok: {
      label: localize("TempHp.Apply"),
      callback: (event, button) => button.form?.elements.amount?.valueAsNumber
    },
    rejectClose: false
  }).catch(() => null);
  if (amount) await applyTempHp(actor, amount);
}

const TONE_SETTING = {
  player: "colorPlayer",
  friendly: "colorFriendly",
  neutral: "colorNeutral",
  hostile: "colorHostile"
};

const asHex = (value, fallback) => (/^#[0-9a-f]{6}$/i.test(String(value)) ? String(value).toLowerCase() : fallback);

async function openColorDialog(actor, combatantId) {
  const findSlot = () => rootEl?.querySelector(`.akct-slot[data-combatant-id="${combatantId}"]`);
  const combatant = game.combat?.combatants.get(combatantId);
  const defaultColor = asHex(setting(TONE_SETTING[combatant ? toneOf(combatant) : "player"]), "#36c5f4");
  const current = asHex(actor.getFlag(MODULE_ID, COLOR_FLAG), defaultColor);
  let latest = current;

  const content = `
    <div class="akct-color-form">
      <div class="form-group">
        <label>${localize("Color.Label")}</label>
        <div class="form-fields"><input type="color" name="color" value="${current}"></div>
      </div>
    </div>`;

  // Live preview on the card while picking.
  const onInput = (ev) => {
    if (!ev.target.closest?.(".akct-color-form")) return;
    latest = ev.target.value;
    findSlot()?.style.setProperty("--tone", latest);
  };
  document.addEventListener("input", onInput);

  let result = null;
  try {
    result = await foundry.applications.api.DialogV2.wait({
      window: { title: game.i18n.format("AKCT.Color.Title", { name: actor.name }) },
      content,
      rejectClose: false,
      buttons: [
        { action: "save", label: localize("Portrait.Save"), default: true, callback: () => latest },
        { action: "reset", label: localize("Portrait.Reset"), callback: () => "reset" },
        { action: "cancel", label: localize("Portrait.Cancel"), callback: () => "cancel" }
      ]
    });
  } catch (err) {
    result = null;
  } finally {
    document.removeEventListener("input", onInput);
  }

  // Stored on the actor, so every connected player sees it.
  if (result === "reset") await actor.unsetFlag(MODULE_ID, COLOR_FLAG);
  else if (typeof result === "string" && result.startsWith("#")) await actor.setFlag(MODULE_ID, COLOR_FLAG, result);

  render();
}

function openLogoPicker(actor) {
  const Picker = foundry.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
  if (!Picker) return;
  new Picker({
    type: "image",
    current: actor.getFlag(MODULE_ID, LOGO_FLAG) ?? "",
    callback: (path) => actor.setFlag(MODULE_ID, LOGO_FLAG, path)
  }).render({ force: true });
}

async function openPortraitDialog(actor, combatantId) {
  const findSlot = () => rootEl?.querySelector(`.akct-slot[data-combatant-id="${combatantId}"]`);
  const current = portraitValues(actor);
  let latest = { ...current };

  const row = (key, min, max, label) => `
    <div class="form-group">
      <label>${label}</label>
      <div class="form-fields">
        <input type="range" name="${key}" min="${min}" max="${max}" step="5" value="${current[key]}">
        <output>${current[key]}</output>
      </div>
    </div>`;

  const content = `
    <div class="akct-portrait-form">
      ${row("x", 0, 100, localize("Portrait.X"))}
      ${row("y", 0, 100, localize("Portrait.Y"))}
      ${row("zoom", 100, 250, localize("Portrait.Zoom"))}
    </div>`;

  // Live preview on the card while the sliders move.
  const onInput = (ev) => {
    const form = ev.target.closest?.(".akct-portrait-form");
    if (!form) return;
    const output = ev.target.nextElementSibling;
    if (output) output.textContent = ev.target.value;
    const read = (name) => Number(form.querySelector(`[name="${name}"]`).value);
    latest = { x: read("x"), y: read("y"), zoom: read("zoom") };
    const target = findSlot();
    if (target) applyPortrait(target, latest);
  };
  document.addEventListener("input", onInput);

  let result = null;
  try {
    result = await foundry.applications.api.DialogV2.wait({
      window: { title: game.i18n.format("AKCT.Portrait.Title", { name: actor.name }) },
      content,
      rejectClose: false,
      buttons: [
        { action: "save", label: localize("Portrait.Save"), default: true, callback: () => ({ ...latest }) },
        { action: "reset", label: localize("Portrait.Reset"), callback: () => "reset" },
        { action: "cancel", label: localize("Portrait.Cancel"), callback: () => "cancel" }
      ]
    });
  } catch (err) {
    result = null;
  } finally {
    document.removeEventListener("input", onInput);
  }

  // Stored on the actor, so every connected player sees the new framing.
  if (result === "reset") await actor.unsetFlag(MODULE_ID, PORTRAIT_FLAG);
  else if (result && typeof result === "object") await actor.setFlag(MODULE_ID, PORTRAIT_FLAG, result);

  // Rebuild from stored values (also undoes the preview if the dialog was cancelled).
  render();
}
