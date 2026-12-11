import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

/* ------------------------------------------------------------------ */
/* Setup                                                               */
/* ------------------------------------------------------------------ */
const cfg = window.FT_CONFIG;
const sb = createClient(cfg.supabaseUrl, cfg.supabaseKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

const $ = (id) => document.getElementById(id);
const els = {
  auth: $("auth"), app: $("app"), loading: $("loading"),
  authForm: $("auth-form"), authEmail: $("auth-email"), authPassword: $("auth-password"),
  authSubmit: $("auth-submit"), authSwitch: $("auth-switch"), authSwitchText: $("auth-switch-text"), authMsg: $("auth-msg"),
  canvas: $("graph"), search: $("search"),
  toolAdd: $("tool-add"), toolConnect: $("tool-connect"), toolFit: $("tool-fit"), toolExport: $("tool-export"), toolImport: $("tool-import"), importFile: $("import-file"), signOut: $("sign-out"),
  patterns: $("patterns"), patternList: $("pattern-list"), patternsToggle: $("patterns-toggle"),
  hint: $("hint"), zoomIn: $("zoom-in"), zoomOut: $("zoom-out"), zoomLevel: $("zoom-level"),
  panel: $("panel"), panelClose: $("panel-close"),
  pName: $("p-name"), pRelation: $("p-relation"), pAge: $("p-age"), pSide: $("p-side"), pNotes: $("p-notes"),
  pConditions: $("p-conditions"), pConditionInput: $("p-condition-input"),
  pTraits: $("p-traits"), pTraitInput: $("p-trait-input"),
  pLinks: $("p-links"), cKind: $("c-kind"), cTarget: $("c-target"), cAdd: $("c-add"),
  pDelete: $("p-delete"), saveState: $("save-state"),
  pop: $("connect-pop"), popText: $("connect-pop-text"),
  condOptions: $("condition-options"), traitOptions: $("trait-options"), toast: $("toast"),
};

const COLORS = {
  node: "#9aa0a6", nodeHover: "#7f6df2", me: "#7f6df2",
  condition: "#e03131", trait: "#f08c00", search: "#1971c2",
  line: "#868e96", listCondition: "#e03131", listTrait: "#d9480f", label: "#343a40", labelMuted: "#868e96",
};
const FONT = '"Virgil", "Segoe Print", cursive';

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */
const state = {
  user: null,
  nodes: [],            // person objects
  byId: new Map(),
  links: [],            // { id, kind, source: node, target: node }
  selectedId: null,
  hoverId: null,
  highlight: null,      // { type: 'condition'|'trait', key, label }
  connectMode: false,
  connectFrom: null,
  query: "",
  t: { x: 0, y: 0, k: 1 },
  entered: false,
};

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */
const norm = (s) => (s || "").trim().toLowerCase();
const debounce = (fn, ms) => { let h; return (...a) => { clearTimeout(h); h = setTimeout(() => fn(...a), ms); }; };

let toastTimer;
function toast(text, isError = false) {
  els.toast.textContent = text;
  els.toast.classList.toggle("error", isError);
  els.toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove("show"), isError ? 4500 : 2200);
}
let hintTimer;
function hint(text, sticky = false) {
  els.hint.textContent = text;
  els.hint.classList.toggle("show", !!text);
  clearTimeout(hintTimer);
  if (text && !sticky) hintTimer = setTimeout(() => els.hint.classList.remove("show"), 2600);
}
function fail(err, what) {
  console.error(what, err);
  toast(`Could not ${what}: ${err?.message || err}`, true);
}

/* ------------------------------------------------------------------ */
/* Auth                                                                */
/* ------------------------------------------------------------------ */
let signUpMode = false;
function setAuthMode(up) {
  signUpMode = up;
  els.authSubmit.textContent = up ? "Create account" : "Sign in";
  els.authSwitchText.textContent = up ? "Have an account?" : "No account yet?";
  els.authSwitch.textContent = up ? "Sign in" : "Create one";
  els.authPassword.autocomplete = up ? "new-password" : "current-password";
  authMsg("");
}
function authMsg(text, kind = "") {
  els.authMsg.textContent = text;
  els.authMsg.className = `msg ${kind}`;
}
function showAuth() {
  els.loading.classList.add("hidden");
  els.app.classList.add("hidden");
  els.auth.classList.remove("hidden");
}

els.authSwitch.addEventListener("click", () => setAuthMode(!signUpMode));
els.authForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = els.authEmail.value.trim();
  const password = els.authPassword.value;
  els.authSubmit.disabled = true;
  authMsg(signUpMode ? "Creating your account…" : "Signing in…");
  try {
    if (signUpMode) {
      const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin } });
      if (error) throw error;
      if (!data.session) {
        authMsg("Check your email and click the confirmation link. Then come back here and sign in.", "ok");
        setTimeout(() => { setAuthMode(false); authMsg("Check your email and click the confirmation link. Then come back here and sign in.", "ok"); }, 50);
      }
    } else {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
    }
  } catch (err) {
    authMsg(err.message || String(err), "error");
  } finally {
    els.authSubmit.disabled = false;
  }
});

els.signOut.addEventListener("click", async () => {
  await sb.auth.signOut();
});

sb.auth.onAuthStateChange((event, session) => {
  if (session?.user) {
    // Run outside the auth callback; awaiting Supabase calls inside it can lock up.
    if (!state.entered) { state.entered = true; setTimeout(() => enterApp(session.user), 0); }
  } else if (event === "SIGNED_OUT" || event === "INITIAL_SESSION") {
    state.entered = false;
    state.user = null;
    closePanel();
    if (state.connectMode) setConnectMode(false);
    showAuth();
  }
});

/* ------------------------------------------------------------------ */
/* Data                                                                */
/* ------------------------------------------------------------------ */
async function enterApp(user) {
  state.user = user;
  els.auth.classList.add("hidden");
  els.loading.classList.remove("hidden");
  try {
    // Gives the owner account the family sheets on first sign-in. Does nothing for anyone else.
    await sb.rpc("ft_claim_seed");
  } catch (_) { /* not fatal */ }
  try {
    await loadData();
  } catch (err) {
    fail(err, "load your family");
  }
  els.loading.classList.add("hidden");
  els.app.classList.remove("hidden");
  resizeCanvas();
  relayout(false);
  fitView(false);
}

async function loadData() {
  const [{ data: people, error: e1 }, { data: links, error: e2 }] = await Promise.all([
    sb.from("ft_people").select("*").order("created_at"),
    sb.from("ft_links").select("*"),
  ]);
  if (e1) throw e1;
  if (e2) throw e2;
  state.nodes = [];
  state.byId = new Map();
  people.forEach((p) => addLocalPerson(p));
  state.links = [];
  links.forEach(addLocalLink);
  refreshPatterns();
}

function addLocalPerson(p) {
  const node = { ...p, conditions: p.conditions || [], traits: p.traits || [] };
  state.nodes.push(node);
  state.byId.set(node.id, node);
  return node;
}
function addLocalLink(l) {
  const s = state.byId.get(l.source?.id || l.source);
  const t = state.byId.get(l.target?.id || l.target);
  if (!s || !t) return null;
  const link = { id: l.id, kind: l.kind, source: s, target: t };
  state.links.push(link);
  return link;
}

async function savePerson(node, fields) {
  Object.assign(node, fields);
  els.saveState.textContent = "Saving…";
  const { error } = await sb.from("ft_people").update(fields).eq("id", node.id);
  if (error) { els.saveState.textContent = ""; return fail(error, "save"); }
  els.saveState.textContent = "Saved";
  refreshPatterns();
  if (["conditions", "traits", "side"].some((f) => f in fields)) relayout(true); else draw();
}

async function createPerson() {
  const { data, error } = await sb.from("ft_people")
    .insert({ name: "New person", conditions: [], traits: [] })
    .select().single();
  if (error) return fail(error, "add a person");
  const node = addLocalPerson(data);
  relayout(true);
  select(node.id);
  setTimeout(() => { els.pName.focus(); els.pName.select(); }, 30);
  toast("Person added");
  return node;
}

async function deletePerson(node) {
  if (!confirm(`Delete ${node.name}? Their connections are deleted too.`)) return;
  if (pending?.node === node) pending = null;
  const { error } = await sb.from("ft_people").delete().eq("id", node.id);
  if (error) return fail(error, "delete");
  state.links = state.links.filter((l) => l.source !== node && l.target !== node);
  state.nodes = state.nodes.filter((n) => n !== node);
  state.byId.delete(node.id);
  closePanel();
  refreshPatterns();
  relayout(true);
  toast(`${node.name} deleted`);
}

function linkExists(a, b, kind) {
  return state.links.some((l) =>
    l.kind === kind && ((l.source === a && l.target === b) || (kind !== "parent" && l.source === b && l.target === a)));
}

// mode: parent-of | child-of | spouse | sibling  (a relative to b)
async function connect(a, b, mode) {
  if (!a || !b || a === b) return;
  let source = a, target = b, kind = mode;
  if (mode === "parent-of") kind = "parent";
  if (mode === "child-of") { kind = "parent"; source = b; target = a; }
  if (linkExists(source, target, kind)) { toast("They are already connected that way"); return; }
  const { data, error } = await sb.from("ft_links")
    .insert({ source: source.id, target: target.id, kind })
    .select().single();
  if (error) return fail(error, "connect");
  addLocalLink(data);
  relayout(true);
  if (state.selectedId) renderPanel();
  toast("Connected");
}

async function disconnect(link) {
  const { error } = await sb.from("ft_links").delete().eq("id", link.id);
  if (error) return fail(error, "remove the connection");
  state.links = state.links.filter((l) => l !== link);
  relayout(true);
  renderPanel();
  toast("Connection removed");
}

/* ------------------------------------------------------------------ */
/* Canvas, view transform                                              */
/* ------------------------------------------------------------------ */
const ctx = els.canvas.getContext("2d");
let dpr = 1;
function resizeCanvas() {
  dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const w = window.innerWidth, h = window.innerHeight;
  els.canvas.width = Math.round(w * dpr);
  els.canvas.height = Math.round(h * dpr);
  if (!state._centered) { state.t.x = w / 2; state.t.y = h / 2; state._centered = true; }
  draw();
}
window.addEventListener("resize", resizeCanvas);

function screenToWorld(x, y) { return { x: (x - state.t.x) / state.t.k, y: (y - state.t.y) / state.t.k }; }
function zoomAt(sx, sy, factor) {
  const k = Math.min(4, Math.max(0.12, state.t.k * factor));
  const w = screenToWorld(sx, sy);
  state.t.k = k;
  state.t.x = sx - w.x * k;
  state.t.y = sy - w.y * k;
  els.zoomLevel.textContent = `${Math.round(k * 100)}%`;
  draw();
}

/* ------------------------------------------------------------------ */
/* Tree layout: rigid, top-down                                        */
/* ------------------------------------------------------------------ */
const L = {
  r: 13,            // node radius
  nodeW: 176,       // room for one person's text block
  spouse: 232,      // distance between spouses
  gap: 26,          // space between neighbours in a row
  rowGap: 86,       // space under the longest condition list of a row
  name: 15, rel: 12, list: 12.5, line: 17, listMax: 160,
};
const SIDE_STYLE = {
  paternal: { fill: "#a5d8ff", stroke: "#1971c2", label: "Paternal family" },
  maternal: { fill: "#b2f2bb", stroke: "#2f9e44", label: "Maternal family" },
};
let tree = { groups: [], siblingLinks: [], spouseLinks: [] };

function generations() {
  const gen = new Map(state.nodes.map((n) => [n.id, 0]));
  for (let iter = 0; iter < 60; iter++) {
    let changed = false;
    for (const l of state.links) {
      const s = l.source.id, t = l.target.id;
      const gs = gen.get(s), gt = gen.get(t);
      if (l.kind === "parent") {
        if (gt < gs + 1) { gen.set(t, gs + 1); changed = true; }
        if (gs < gt - 1) { gen.set(s, gt - 1); changed = true; }
      } else if (gs !== gt) {
        const m = Math.max(gs, gt); gen.set(s, m); gen.set(t, m); changed = true;
      }
    }
    if (!changed) break;
  }
  let min = Infinity;
  for (const v of gen.values()) min = Math.min(min, v);
  for (const [k, v] of gen) gen.set(k, v - min);
  return gen;
}

function fitText(text, size, max) {
  ctx.font = `${size}px ${FONT}`;
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

// Conditions (red) then traits (amber), as a top-down list, wrapped to fit.
function wrapList(n) {
  ctx.font = `${L.list}px ${FONT}`;
  const out = [];
  const add = (text, kind, value) => {
    const words = String(text).split(/\s+/).filter(Boolean);
    let line = "• ";
    let first = true;
    for (const w of words) {
      const next = line + (line.endsWith(" ") ? "" : " ") + w;
      if (ctx.measureText(next).width > L.listMax && line.trim() !== "•" && line.trim() !== "") {
        out.push({ text: line, kind, value, first });
        first = false;
        line = `   ${w}`;
      } else {
        line = next;
      }
    }
    out.push({ text: line, kind, value, first });
  };
  n.conditions.forEach((c) => add(c, "condition", c));
  n.traits.forEach((c) => add(c, "trait", c));
  return out;
}

// Height of the text under a node, from its centre.
function blockBottom(n) {
  const lines = n._lines?.length || 0;
  return L.r + 42 + (lines ? 6 + lines * L.line : 0);
}

function sideRank(n) {
  if (!state.links.some((l) => l.source === n || l.target === n)) return 3;
  return n.side === "paternal" ? 0 : n.side === "maternal" ? 2 : 1;
}

function relayout(animate = true) {
  const nodes = state.nodes;
  for (const n of nodes) n._lines = wrapList(n);
  if (!nodes.length) { tree = { groups: [], siblingLinks: [], spouseLinks: [] }; draw(); return; }

  const gen = generations();
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const parents = new Map(nodes.map((n) => [n.id, []]));
  const kids = new Map(nodes.map((n) => [n.id, []]));
  const spouses = new Map(nodes.map((n) => [n.id, []]));
  for (const l of state.links) {
    if (l.kind === "parent") { parents.get(l.target.id).push(l.source); kids.get(l.source.id).push(l.target); }
    if (l.kind === "spouse") { spouses.get(l.source.id).push(l.target); spouses.get(l.target.id).push(l.source); }
  }

  // Units: one person, or a couple side by side.
  const unitOf = new Map();
  const units = [];
  const byRank = (a, b) => sideRank(a) - sideRank(b) || index.get(a.id) - index.get(b.id);
  for (const n of [...nodes].sort((a, b) => index.get(a.id) - index.get(b.id))) {
    if (unitOf.has(n.id)) continue;
    const partner = spouses.get(n.id).find((s) => !unitOf.has(s.id) && gen.get(s.id) === gen.get(n.id));
    const members = partner ? [n, partner].sort(byRank) : [n];
    const u = { members, gen: gen.get(n.id), x: 0, w: members.length === 2 ? L.spouse + L.nodeW : L.nodeW };
    u.rank = members.reduce((s, m) => s + sideRank(m), 0) / members.length;
    u.order = Math.min(...members.map((m) => index.get(m.id)));
    members.forEach((m, i) => unitOf.set(m.id, { u, off: members.length === 2 ? (i ? L.spouse / 2 : -L.spouse / 2) : 0 }));
    units.push(u);
  }
  const maxGen = Math.max(...units.map((u) => u.gen));
  const rows = Array.from({ length: maxGen + 1 }, () => []);
  units.forEach((u) => rows[u.gen].push(u));
  rows.forEach((row) => row.sort((a, b) => a.rank - b.rank || a.order - b.order));

  const px = (n) => { const m = unitOf.get(n.id); return m.u.x + m.off; };
  const offsets = (row) => {
    const off = [];
    let acc = 0;
    row.forEach((u, i) => { if (i) acc += (row[i - 1].w + u.w) / 2 + L.gap; off.push(acc); });
    return off;
  };
  // Keep order, stay as close as possible to the wished positions (isotonic regression).
  const place = (row, wish) => {
    const off = offsets(row);
    const blocks = [];
    row.forEach((u, i) => {
      blocks.push({ sum: (wish[i] ?? u.x) - off[i], cnt: 1 });
      while (blocks.length > 1) {
        const a = blocks[blocks.length - 2], b = blocks[blocks.length - 1];
        if (a.sum / a.cnt <= b.sum / b.cnt) break;
        a.sum += b.sum; a.cnt += b.cnt; blocks.pop();
      }
    });
    let i = 0;
    for (const b of blocks) for (let j = 0; j < b.cnt; j++, i++) row[i].x = b.sum / b.cnt + off[i];
  };
  const fromParents = (u) => {
    const wishes = [];
    for (const m of u.members) {
      const ps = parents.get(m.id);
      if (!ps.length) continue;
      wishes.push(ps.reduce((s, p) => s + px(p), 0) / ps.length - unitOf.get(m.id).off);
    }
    return wishes.length ? wishes.reduce((a, b) => a + b, 0) / wishes.length : null;
  };
  const fromKids = (u) => {
    const ks = new Set();
    u.members.forEach((m) => kids.get(m.id).forEach((k) => ks.add(k)));
    if (!ks.size) return null;
    return [...ks].reduce((s, k) => s + px(k), 0) / ks.size;
  };

  rows.forEach((row) => { const off = offsets(row); const mid = off[off.length - 1] / 2; row.forEach((u, i) => { u.x = off[i] - mid; }); });
  for (let g = 1; g <= maxGen; g++) {
    rows[g].sort((a, b) => a.rank - b.rank || (fromParents(a) ?? 0) - (fromParents(b) ?? 0) || a.order - b.order);
    place(rows[g], rows[g].map(fromParents));
  }
  for (let it = 0; it < 8; it++) {
    for (let g = maxGen - 1; g >= 0; g--) place(rows[g], rows[g].map(fromKids));
    for (let g = 1; g <= maxGen; g++) place(rows[g], rows[g].map((u) => fromParents(u)));
  }
  for (let g = maxGen - 1; g >= 0; g--) place(rows[g], rows[g].map(fromKids));

  // Row heights follow the longest list in each row.
  let y = 0;
  rows.forEach((row) => {
    let deepest = 0;
    for (const u of row) for (const m of u.members) {
      m.tx = px(m); m.ty = y + L.r;
      deepest = Math.max(deepest, blockBottom(m));
    }
    y += L.r + deepest + L.rowGap;
  });

  // Parent → children groups (children who share the same parents).
  const groupMap = new Map();
  for (const n of nodes) {
    const ps = parents.get(n.id);
    if (!ps.length) continue;
    const key = ps.map((p) => p.id).sort().join("|");
    if (!groupMap.has(key)) groupMap.set(key, { parents: ps, kids: [] });
    groupMap.get(key).kids.push(n);
  }
  const groups = [...groupMap.values()];
  // Stagger bars that would overlap on the same row.
  const spans = groups.map((g) => {
    const xs = [...g.kids.map((k) => k.tx), g.parents.reduce((s, p) => s + p.tx, 0) / g.parents.length];
    return { row: Math.min(...g.kids.map((k) => k.ty)), lo: Math.min(...xs), hi: Math.max(...xs) };
  });
  groups.forEach((g, i) => {
    const taken = new Set();
    for (let j = 0; j < i; j++) {
      if (spans[j].row === spans[i].row && spans[j].lo <= spans[i].hi + 8 && spans[i].lo <= spans[j].hi + 8) taken.add(groups[j].level);
    }
    let level = 0;
    while (taken.has(level)) level++;
    g.level = level;
  });
  const sharesParent = (a, b) => parents.get(a.id).some((p) => parents.get(b.id).includes(p));
  tree = {
    groups,
    spouseLinks: state.links.filter((l) => l.kind === "spouse"),
    siblingLinks: state.links.filter((l) => l.kind === "sibling" && !sharesParent(l.source, l.target)),
  };

  // Move nodes to their places.
  const moving = nodes.filter((n) => n.x != null && (Math.abs(n.x - n.tx) > 0.5 || Math.abs(n.y - n.ty) > 0.5));
  for (const n of nodes) if (n.x == null || !animate) { n.x = n.tx; n.y = n.ty; }
  if (!animate || !moving.length) { draw(); return; }
  const from = moving.map((n) => [n, n.x, n.y]);
  const t0 = performance.now();
  const step = (now) => {
    const p = Math.min(1, (now - t0) / 380), e = 1 - Math.pow(1 - p, 3);
    for (const [n, fx, fy] of from) { n.x = fx + (n.tx - fx) * e; n.y = fy + (n.ty - fy) * e; }
    render();
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function sideBoxes(useTarget = false) {
  const boxes = [];
  for (const side of ["paternal", "maternal"]) {
    const members = state.nodes.filter((n) => n.side === side);
    if (!members.length) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of members) {
      const x = useTarget ? n.tx : n.x, y = useTarget ? n.ty : n.y;
      x0 = Math.min(x0, x - L.nodeW / 2); x1 = Math.max(x1, x + L.nodeW / 2);
      y0 = Math.min(y0, y - L.r); y1 = Math.max(y1, y + blockBottom(n));
    }
    boxes.push({ side, x: x0 - 10, y: y0 - 46, w: x1 - x0 + 20, h: y1 - y0 + 46 + 14 });
  }
  return boxes;
}

function fitView(animate = true) {
  if (!state.nodes.length) return;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of state.nodes) {
    const x = n.tx ?? n.x, y = n.ty ?? n.y;
    minX = Math.min(minX, x - L.nodeW / 2); maxX = Math.max(maxX, x + L.nodeW / 2);
    minY = Math.min(minY, y - L.r - 50); maxY = Math.max(maxY, y + blockBottom(n));
  }
  const w = window.innerWidth, h = window.innerHeight;
  const narrow = w < 760;
  const panelW = !els.panel.classList.contains("hidden") && !narrow ? 360 : 0;
  const leftW = !narrow && !els.patterns.classList.contains("collapsed") ? 260 : 0;
  const availW = w - panelW - leftW - 60, availH = h - 140;
  const k = Math.min(1.6, Math.max(0.12, Math.min(availW / Math.max(1, maxX - minX + 40), availH / Math.max(1, maxY - minY + 40))));
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const target = { k, x: leftW + 30 + availW / 2 - cx * k, y: 70 + availH / 2 - cy * k };
  if (!animate) { state.t = target; els.zoomLevel.textContent = `${Math.round(k * 100)}%`; draw(); return; }
  const from = { ...state.t }, t0 = performance.now();
  const step = (now) => {
    const p = Math.min(1, (now - t0) / 350), e = 1 - Math.pow(1 - p, 3);
    state.t = { k: from.k + (target.k - from.k) * e, x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e };
    els.zoomLevel.textContent = `${Math.round(state.t.k * 100)}%`;
    draw();
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/* ------------------------------------------------------------------ */
/* Drawing                                                             */
/* ------------------------------------------------------------------ */
let drawQueued = false;
function draw() {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(() => { drawQueued = false; render(); });
}

function matchesHighlight(n) {
  if (!state.highlight) return false;
  const list = state.highlight.type === "condition" ? n.conditions : n.traits;
  return list.some((c) => norm(c) === state.highlight.key);
}
function matchesQuery(n) {
  if (!state.query) return false;
  return norm(n.name).includes(state.query) || norm(n.relation).includes(state.query);
}

// Small deterministic random, so the hand-drawn boxes do not wobble.
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function roughLine(x1, y1, x2, y2, rnd, j = 2.2) {
  const o = () => (rnd() - 0.5) * 2 * j;
  const mx = (x1 + x2) / 2 + o(), my = (y1 + y2) / 2 + o();
  ctx.moveTo(x1 + o(), y1 + o());
  ctx.quadraticCurveTo(mx, my, x2 + o(), y2 + o());
}

function drawSideBox(b) {
  const style = SIDE_STYLE[b.side];
  const rnd = seeded(b.side === "paternal" ? 7 : 19);
  ctx.save();
  // Soft fill
  ctx.beginPath();
  ctx.rect(b.x, b.y, b.w, b.h);
  ctx.globalAlpha = 0.16;
  ctx.fillStyle = style.fill;
  ctx.fill();
  // Hachure, like Excalidraw
  ctx.clip();
  ctx.globalAlpha = 0.55;
  ctx.strokeStyle = style.fill;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  const step = 11;
  for (let d = -b.h; d < b.w; d += step) {
    roughLine(b.x + d, b.y + b.h, b.x + d + b.h, b.y, rnd, 0.9);
  }
  ctx.stroke();
  ctx.restore();
  // Sketchy border, drawn twice
  ctx.save();
  ctx.strokeStyle = style.stroke;
  ctx.lineWidth = 1.5;
  ctx.globalAlpha = 0.85;
  for (let pass = 0; pass < 2; pass++) {
    ctx.beginPath();
    roughLine(b.x, b.y, b.x + b.w, b.y, rnd);
    roughLine(b.x + b.w, b.y, b.x + b.w, b.y + b.h, rnd);
    roughLine(b.x + b.w, b.y + b.h, b.x, b.y + b.h, rnd);
    roughLine(b.x, b.y + b.h, b.x, b.y, rnd);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = style.stroke;
  ctx.font = `18px ${FONT}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(style.label, b.x + 14, b.y + 10);
  ctx.restore();
}

function render() {
  const { k, x, y } = state.t;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, els.canvas.width, els.canvas.height);
  ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * x, dpr * y);

  const filtering = !!state.highlight || !!state.query;
  const dimmed = (n) => filtering && !(matchesHighlight(n) || matchesQuery(n)) && n.id !== state.selectedId;

  // 1. Family boxes
  for (const b of sideBoxes()) drawSideBox(b);

  // 2. Lines: straight and rigid
  ctx.lineCap = "square";
  ctx.lineJoin = "miter";
  ctx.strokeStyle = COLORS.line;
  ctx.lineWidth = 1.6;
  ctx.globalAlpha = filtering ? 0.45 : 1;
  ctx.setLineDash([]);
  ctx.beginPath();
  for (const l of tree.spouseLinks) {
    const a = l.source.x < l.target.x ? l.source : l.target;
    const b = a === l.source ? l.target : l.source;
    if (Math.abs(a.y - b.y) < 1) { ctx.moveTo(a.x + L.r, a.y); ctx.lineTo(b.x - L.r, b.y); }
    else { ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
  }
  for (const g of tree.groups) {
    const ps = g.parents;
    const ox = ps.reduce((s, p) => s + p.x, 0) / ps.length;
    const coupled = ps.length === 2 && Math.abs(ps[0].y - ps[1].y) < 1 &&
      tree.spouseLinks.some((l) => (l.source === ps[0] && l.target === ps[1]) || (l.source === ps[1] && l.target === ps[0]));
    const oy = coupled ? ps[0].y : Math.max(...ps.map((p) => p.y + blockBottom(p) + 4));
    const top = Math.min(...g.kids.map((c) => c.y - L.r));
    const barY = top - 30 - g.level * 12;
    const xs = [ox, ...g.kids.map((c) => c.x)];
    ctx.moveTo(ox, oy);
    ctx.lineTo(ox, barY);
    ctx.moveTo(Math.min(...xs), barY);
    ctx.lineTo(Math.max(...xs), barY);
    for (const c of g.kids) { ctx.moveTo(c.x, barY); ctx.lineTo(c.x, c.y - L.r); }
  }
  ctx.stroke();
  // Siblings without shared parents: dotted bracket above them
  if (tree.siblingLinks.length) {
    ctx.setLineDash([2, 5]);
    ctx.beginPath();
    for (const l of tree.siblingLinks) {
      const a = l.source, b = l.target;
      const yTop = Math.min(a.y, b.y) - L.r - 22;
      ctx.moveTo(a.x, a.y - L.r); ctx.lineTo(a.x, yTop); ctx.lineTo(b.x, yTop); ctx.lineTo(b.x, b.y - L.r);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // 3. Nodes and their text
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  for (const n of state.nodes) {
    const hot = matchesHighlight(n);
    const found = matchesQuery(n);
    const a = dimmed(n) ? 0.22 : 1;
    let fill = n.is_me ? COLORS.me : COLORS.node;
    if (n.id === state.hoverId) fill = COLORS.nodeHover;
    if (hot) fill = state.highlight.type === "condition" ? COLORS.condition : COLORS.trait;
    else if (found) fill = COLORS.search;
    ctx.globalAlpha = a;
    ctx.beginPath();
    ctx.arc(n.x, n.y, L.r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    if (n.id === state.selectedId || n === state.connectFrom) {
      ctx.beginPath();
      ctx.arc(n.x, n.y, L.r + 5, 0, Math.PI * 2);
      ctx.strokeStyle = COLORS.me;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.fillStyle = COLORS.label;
    ctx.font = `${L.name}px ${FONT}`;
    ctx.fillText(fitText(n.name || "", L.name, L.nodeW - 6), n.x, n.y + L.r + 6);
    if (n.relation) {
      ctx.fillStyle = COLORS.labelMuted;
      ctx.font = `${L.rel}px ${FONT}`;
      ctx.fillText(fitText(n.relation, L.rel, L.nodeW - 6), n.x, n.y + L.r + 25);
    }
    const lines = n._lines || [];
    if (lines.length) {
      ctx.textAlign = "left";
      ctx.font = `${L.list}px ${FONT}`;
      const left = n.x - L.listMax / 2;
      let ly = n.y + L.r + 48;
      for (const line of lines) {
        const isHot = state.highlight && line.kind === state.highlight.type && norm(line.value) === state.highlight.key;
        ctx.globalAlpha = a * (state.highlight && !isHot ? 0.55 : 1);
        ctx.fillStyle = line.kind === "condition" ? (isHot ? "#c92a2a" : COLORS.listCondition) : (isHot ? "#946800" : COLORS.listTrait);
        ctx.fillText(line.text, left, ly);
        ly += L.line;
      }
      ctx.textAlign = "center";
    }
  }
  ctx.globalAlpha = 1;
}

/* ------------------------------------------------------------------ */
/* Pointer input: pan, pinch, zoom, tap                                */
/* ------------------------------------------------------------------ */
function hitTest(sx, sy) {
  const p = screenToWorld(sx, sy);
  let best = null, bestD = Infinity;
  for (const n of state.nodes) {
    const inBlock = Math.abs(p.x - n.x) <= L.nodeW / 2 - 4 && p.y >= n.y - L.r - 4 && p.y <= n.y + blockBottom(n);
    if (!inBlock) continue;
    const d = Math.hypot(n.x - p.x, n.y - p.y);
    if (d < bestD) { best = n; bestD = d; }
  }
  return best;
}

const pointers = new Map();
let drag = null; // { kind: 'pan'|'pinch', ... }

els.canvas.addEventListener("pointerdown", (e) => {
  els.canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
  hidePop();
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    drag = { kind: "pinch", dist: Math.hypot(a.x - b.x, a.y - b.y) };
    return;
  }
  drag = { kind: "pan", node: hitTest(e.offsetX, e.offsetY), sx: e.offsetX, sy: e.offsetY, tx: state.t.x, ty: state.t.y, moved: false };
});

els.canvas.addEventListener("pointermove", (e) => {
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
  if (!drag) {
    const n = hitTest(e.offsetX, e.offsetY);
    const id = n?.id || null;
    if (id !== state.hoverId) { state.hoverId = id; draw(); }
    els.canvas.classList.toggle("on-node", !!n && !state.connectMode);
    return;
  }
  if (drag.kind === "pinch" && pointers.size >= 2) {
    const [a, b] = [...pointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, dist / (drag.dist || dist));
    drag.dist = dist;
    return;
  }
  const dx = e.offsetX - drag.sx, dy = e.offsetY - drag.sy;
  if (!drag.moved && Math.hypot(dx, dy) > 4) { drag.moved = true; els.canvas.classList.add("dragging"); }
  if (drag.moved) {
    state.t.x = drag.tx + dx; state.t.y = drag.ty + dy;
    draw();
  }
});

function endPointer(e) {
  pointers.delete(e.pointerId);
  els.canvas.classList.remove("dragging");
  if (!drag) return;
  if (drag.kind === "pinch") { if (pointers.size === 0) drag = null; return; }
  if (!drag.moved && e.type === "pointerup") {
    if (drag.node) onNodeClick(drag.node, e);
    else onBackgroundClick();
  }
  drag = null;
}
els.canvas.addEventListener("pointerup", endPointer);
els.canvas.addEventListener("pointercancel", endPointer);
els.canvas.addEventListener("pointerleave", () => { if (!drag && state.hoverId) { state.hoverId = null; draw(); } });

els.canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) {
    zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * 0.01));
  } else if (Math.abs(e.deltaX) > 0 || e.shiftKey) {
    state.t.x -= e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
    state.t.y -= e.shiftKey && !e.deltaX ? 0 : e.deltaY;
    draw();
  } else {
    zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * 0.0015));
  }
}, { passive: false });

els.canvas.addEventListener("dblclick", (e) => {
  if (hitTest(e.offsetX, e.offsetY)) return;
  createPerson();
});

function onNodeClick(node, e) {
  if (state.connectMode) {
    if (!state.connectFrom) {
      state.connectFrom = node;
      hint(`Now tap the person to connect with ${node.name}`, true);
      draw();
    } else if (state.connectFrom !== node) {
      showPop(state.connectFrom, node, e.clientX, e.clientY);
    }
    return;
  }
  select(node.id);
}
function onBackgroundClick() {
  if (state.connectMode && state.connectFrom) {
    state.connectFrom = null;
    hint("Tap the first person", true);
    draw();
    return;
  }
  if (state.selectedId) closePanel();
}

/* ------------------------------------------------------------------ */
/* Connect mode                                                        */
/* ------------------------------------------------------------------ */
function setConnectMode(on) {
  state.connectMode = on;
  state.connectFrom = null;
  els.toolConnect.classList.toggle("active", on);
  els.canvas.classList.toggle("connecting", on);
  hint(on ? "Tap the first person" : "", on);
  hidePop();
  draw();
}

let popPair = null;
function showPop(a, b, x, y) {
  popPair = [a, b];
  els.popText.textContent = `How is ${a.name} related to ${b.name}?`;
  const btns = els.pop.querySelectorAll("button");
  btns.forEach((btn) => {
    if (btn.dataset.kind === "parent-of") btn.textContent = `${a.name} is parent of ${b.name}`;
    if (btn.dataset.kind === "child-of") btn.textContent = `${a.name} is child of ${b.name}`;
  });
  els.pop.classList.remove("hidden");
  const w = els.pop.offsetWidth, h = els.pop.offsetHeight;
  els.pop.style.left = `${Math.max(12, Math.min(window.innerWidth - w - 12, x + 12))}px`;
  els.pop.style.top = `${Math.max(12, Math.min(window.innerHeight - h - 12, y + 12))}px`;
}
function hidePop() { els.pop.classList.add("hidden"); popPair = null; }
els.pop.addEventListener("click", async (e) => {
  const kind = e.target?.dataset?.kind;
  if (!kind || !popPair) return;
  const [a, b] = popPair;
  hidePop();
  if (kind !== "cancel") await connect(a, b, kind);
  state.connectFrom = null;
  if (state.connectMode) hint("Tap the first person", true);
  draw();
});

/* ------------------------------------------------------------------ */
/* Person panel                                                        */
/* ------------------------------------------------------------------ */
function select(id) {
  state.selectedId = id;
  els.panel.classList.remove("hidden");
  renderPanel();
  draw();
}
function closePanel() {
  flushPending();
  state.selectedId = null;
  els.panel.classList.add("hidden");
  els.saveState.textContent = "";
  draw();
}
const current = () => state.byId.get(state.selectedId);

function renderPanel() {
  const n = current();
  if (!n) return closePanel();
  if (document.activeElement !== els.pName) els.pName.value = n.name || "";
  if (document.activeElement !== els.pRelation) els.pRelation.value = n.relation || "";
  if (document.activeElement !== els.pAge) els.pAge.value = n.age ?? "";
  els.pSide.value = n.side || "";
  if (document.activeElement !== els.pNotes) els.pNotes.value = n.notes || "";
  renderChips(els.pConditions, n.conditions, "conditions", "condition");
  renderChips(els.pTraits, n.traits, "traits", "trait");

  // Connections
  els.pLinks.replaceChildren();
  const mine = state.links.filter((l) => l.source === n || l.target === n);
  const describe = (l) => {
    const other = l.source === n ? l.target : l.source;
    if (l.kind === "parent") return [other, l.source === n ? "child" : "parent"];
    return [other, l.kind];
  };
  mine.sort((a, b) => describe(a)[1].localeCompare(describe(b)[1]));
  for (const l of mine) {
    const [other, label] = describe(l);
    const li = document.createElement("li");
    const left = document.createElement("span");
    const who = document.createElement("span");
    who.className = "who";
    who.textContent = other.name;
    who.addEventListener("click", () => select(other.id));
    const kind = document.createElement("span");
    kind.className = "kind";
    kind.textContent = ` · ${label}`;
    left.append(who, kind);
    const rm = document.createElement("button");
    rm.className = "icon-btn";
    rm.style.fontSize = "18px";
    rm.title = "Remove connection";
    rm.textContent = "×";
    rm.addEventListener("click", () => disconnect(l));
    li.append(left, rm);
    els.pLinks.append(li);
  }

  // Target picker
  els.cTarget.replaceChildren();
  const others = state.nodes.filter((o) => o !== n).sort((a, b) => a.name.localeCompare(b.name));
  for (const o of others) {
    const opt = document.createElement("option");
    opt.value = o.id;
    opt.textContent = o.relation ? `${o.name} (${o.relation})` : o.name;
    els.cTarget.append(opt);
  }
  els.cAdd.disabled = others.length === 0;
}

function renderChips(container, list, field, type) {
  container.replaceChildren();
  list.forEach((value, i) => {
    const chip = document.createElement("span");
    chip.className = "chip";
    const label = document.createElement("span");
    label.className = "chip-label";
    label.textContent = value;
    label.title = "Show everyone with this";
    label.addEventListener("click", () => toggleHighlight(type, value));
    const x = document.createElement("button");
    x.textContent = "×";
    x.title = "Remove";
    x.addEventListener("click", () => {
      const n = current();
      const next = n[field].filter((_, j) => j !== i);
      savePerson(n, { [field]: next }).then(renderPanel);
    });
    chip.append(label, x);
    container.append(chip);
  });
}

function addChip(input, field) {
  const n = current();
  const v = input.value.trim().replace(/\s+/g, " ");
  if (!n || !v) return;
  if (n[field].some((c) => norm(c) === norm(v))) { input.value = ""; return; }
  input.value = "";
  savePerson(n, { [field]: [...n[field], v] }).then(renderPanel);
}
els.pConditionInput.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addChip(els.pConditionInput, "conditions"); } });
els.pTraitInput.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addChip(els.pTraitInput, "traits"); } });
els.pConditionInput.addEventListener("change", () => addChip(els.pConditionInput, "conditions"));
els.pTraitInput.addEventListener("change", () => addChip(els.pTraitInput, "traits"));

// Text fields autosave
let pending = null;
const flushSoon = debounce(() => flushPending(), 600);
function queueSave(field, value) {
  const n = current();
  if (!n) return;
  pending = pending && pending.node === n ? pending : { node: n, fields: {} };
  pending.fields[field] = value;
  els.saveState.textContent = "Editing…";
  if (field === "name" || field === "relation") { n[field] = value; draw(); }
  flushSoon();
}
function flushPending() {
  if (!pending) return;
  const { node, fields } = pending;
  pending = null;
  savePerson(node, fields);
}
els.pName.addEventListener("input", () => queueSave("name", els.pName.value.trim() || "Unnamed"));
els.pRelation.addEventListener("input", () => queueSave("relation", els.pRelation.value.trim() || null));
els.pNotes.addEventListener("input", () => queueSave("notes", els.pNotes.value || null));
els.pAge.addEventListener("input", () => {
  const v = els.pAge.value === "" ? null : Math.max(0, Math.min(149, parseInt(els.pAge.value, 10)));
  queueSave("age", Number.isNaN(v) ? null : v);
});
els.pSide.addEventListener("change", () => { const n = current(); if (n) savePerson(n, { side: els.pSide.value || null }); });
[els.pName, els.pRelation, els.pNotes, els.pAge].forEach((el) => el.addEventListener("blur", flushPending));

els.panelClose.addEventListener("click", closePanel);
els.pDelete.addEventListener("click", () => { const n = current(); if (n) deletePerson(n); });
els.cAdd.addEventListener("click", () => {
  const n = current();
  const other = state.byId.get(els.cTarget.value);
  if (n && other) connect(n, other, els.cKind.value);
});

/* ------------------------------------------------------------------ */
/* Patterns list (conditions and traits)                               */
/* ------------------------------------------------------------------ */
function collect(field) {
  const map = new Map();
  for (const n of state.nodes) {
    for (const c of n[field]) {
      const key = norm(c);
      if (!key) continue;
      const cur = map.get(key) || { key, label: c, count: 0 };
      cur.count++;
      map.set(key, cur);
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

function refreshPatterns() {
  const conds = collect("conditions");
  const traits = collect("traits");
  els.patternList.replaceChildren();
  const group = (title, items, type) => {
    if (!items.length) return;
    const h = document.createElement("li");
    h.className = "group";
    h.textContent = title;
    els.patternList.append(h);
    for (const it of items) {
      const li = document.createElement("li");
      const b = document.createElement("button");
      if (type === "trait") b.classList.add("trait");
      if (state.highlight && state.highlight.type === type && state.highlight.key === it.key) b.classList.add("on");
      const name = document.createElement("span");
      name.textContent = it.label;
      const count = document.createElement("span");
      count.className = "count";
      count.textContent = it.count;
      b.append(name, count);
      b.addEventListener("click", () => toggleHighlight(type, it.label));
      li.append(b);
      els.patternList.append(li);
    }
  };
  group("Conditions", conds, "condition");
  group("Traits", traits, "trait");
  if (!conds.length && !traits.length) {
    const li = document.createElement("li");
    li.className = "muted small";
    li.textContent = "Add conditions to a person to see them here.";
    els.patternList.append(li);
  }
  const fill = (dl, items) => {
    dl.replaceChildren(...items.map((it) => { const o = document.createElement("option"); o.value = it.label; return o; }));
  };
  fill(els.condOptions, conds);
  fill(els.traitOptions, traits);
}

function toggleHighlight(type, label) {
  const key = norm(label);
  if (state.highlight && state.highlight.type === type && state.highlight.key === key) {
    state.highlight = null;
    hint("");
  } else {
    state.highlight = { type, key, label };
    const who = state.nodes.filter(matchesHighlight).map((n) => n.name);
    hint(`${label}: ${who.join(", ")}`, true);
  }
  refreshPatterns();
  draw();
}

els.patternsToggle.addEventListener("click", () => {
  const c = els.patterns.classList.toggle("collapsed");
  els.patternsToggle.textContent = c ? "show" : "hide";
});

/* ------------------------------------------------------------------ */
/* Export and import (CSV)                                             */
/* ------------------------------------------------------------------ */
const CSV_COLUMNS = [
  "id", "name", "relation", "side", "age", "is_me", "conditions", "traits", "notes",
  "parent_names", "child_names", "spouse_names", "sibling_names",
  "parent_ids", "spouse_ids", "sibling_ids",
];

function csvCell(v) {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function relativesOf(n) {
  const r = { parents: [], children: [], spouses: [], siblings: [] };
  for (const l of state.links) {
    if (l.kind === "parent") {
      if (l.target === n) r.parents.push(l.source);
      if (l.source === n) r.children.push(l.target);
    } else if (l.source === n || l.target === n) {
      const other = l.source === n ? l.target : l.source;
      (l.kind === "spouse" ? r.spouses : r.siblings).push(other);
    }
  }
  return r;
}

function exportCsv() {
  flushPending();
  const names = (list) => list.map((p) => p.name).join("; ");
  const ids = (list) => list.map((p) => p.id).join("; ");
  const rows = [CSV_COLUMNS.join(",")];
  for (const n of [...state.nodes].sort((a, b) => (a.ty ?? 0) - (b.ty ?? 0) || (a.tx ?? 0) - (b.tx ?? 0))) {
    const r = relativesOf(n);
    const values = {
      id: n.id, name: n.name, relation: n.relation, side: n.side, age: n.age, is_me: n.is_me ? "yes" : "",
      conditions: n.conditions.join("; "), traits: n.traits.join("; "), notes: n.notes,
      parent_names: names(r.parents), child_names: names(r.children), spouse_names: names(r.spouses), sibling_names: names(r.siblings),
      parent_ids: ids(r.parents), spouse_ids: ids(r.spouses), sibling_ids: ids(r.siblings),
    };
    rows.push(CSV_COLUMNS.map((c) => csvCell(values[c])).join(","));
  }
  const blob = new Blob(["\uFEFF" + rows.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `family-tree-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  toast(`Exported ${state.nodes.length} people`);
}

function parseCsv(text) {
  text = text.replace(/^\uFEFF/, "");
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((v) => v.trim() !== "")) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((v) => v.trim() !== "")) rows.push(row);
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? "").trim()])));
}

const splitList = (s) => (s || "").split(";").map((v) => v.trim()).filter(Boolean);
const sameList = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

async function importCsv(file) {
  let rows;
  try { rows = parseCsv(await file.text()); } catch (err) { return fail(err, "read the file"); }
  if (!rows.length || !("name" in rows[0])) { toast("This file has no 'name' column, so I can't import it.", true); return; }

  const sides = new Set(["maternal", "paternal", "self", "other"]);
  const plan = { create: [], update: [], links: [] };
  const rowNode = new Map(); // row index -> existing node or placeholder
  rows.forEach((r, i) => {
    if (!r.name) return;
    const ageNum = parseInt(r.age, 10);
    const fields = {
      name: r.name,
      relation: r.relation || null,
      side: sides.has((r.side || "").toLowerCase()) ? r.side.toLowerCase() : null,
      age: Number.isNaN(ageNum) ? null : Math.max(0, Math.min(149, ageNum)),
      conditions: splitList(r.conditions),
      traits: splitList(r.traits),
      notes: r.notes || null,
    };
    const existing = (r.id && state.byId.get(r.id)) || null;
    if (existing) {
      rowNode.set(i, existing);
      const changed = {};
      for (const [k, v] of Object.entries(fields)) {
        const cur = existing[k] ?? null;
        const same = Array.isArray(v) ? sameList(cur || [], v) : (cur ?? null) === v;
        if (!same) changed[k] = v;
      }
      if (Object.keys(changed).length) plan.update.push({ node: existing, fields: changed });
    } else {
      const ph = { placeholder: true, csvId: r.id, fields };
      rowNode.set(i, ph);
      plan.create.push(ph);
    }
  });

  // Resolve relatives by id first, then by a unique name.
  const all = [...state.nodes, ...plan.create];
  const nameOf = (x) => norm(x.placeholder ? x.fields.name : x.name);
  const findRel = (id, name) => {
    if (id) {
      const hit = state.byId.get(id) || plan.create.find((p) => p.csvId === id);
      if (hit) return hit;
    }
    if (name) {
      const hits = all.filter((x) => nameOf(x) === norm(name));
      if (hits.length === 1) return hits[0];
    }
    return null;
  };
  const relList = (ids, names) => {
    const a = splitList(ids), b = splitList(names);
    const out = [];
    for (let j = 0; j < Math.max(a.length, b.length); j++) {
      const hit = findRel(a[j], b[j]);
      if (hit) out.push(hit);
    }
    return out;
  };
  const hasLink = (s, t, kind) => !s.placeholder && !t.placeholder && linkExists(s, t, kind);
  const planned = (s, t, kind) => plan.links.some((l) => l.kind === kind &&
    ((l.s === s && l.t === t) || (kind !== "parent" && l.s === t && l.t === s)));
  const addLink = (s, t, kind) => { if (s && t && s !== t && !hasLink(s, t, kind) && !planned(s, t, kind)) plan.links.push({ s, t, kind }); };
  rows.forEach((r, i) => {
    const me = rowNode.get(i);
    if (!me) return;
    relList(r.parent_ids, r.parent_names).forEach((p) => addLink(p, me, "parent"));
    relList("", r.child_names).forEach((c) => addLink(me, c, "parent"));
    relList(r.spouse_ids, r.spouse_names).forEach((p) => addLink(me, p, "spouse"));
    relList(r.sibling_ids, r.sibling_names).forEach((p) => addLink(me, p, "sibling"));
  });

  if (!plan.create.length && !plan.update.length && !plan.links.length) { toast("Nothing new in this file. Your tree already matches it."); return; }
  const list = (arr, f) => arr.slice(0, 6).map(f).join(", ") + (arr.length > 6 ? `, +${arr.length - 6} more` : "");
  const lines = [`Import "${file.name}"?`, ""];
  if (plan.create.length) lines.push(`• Add ${plan.create.length} new ${plan.create.length === 1 ? "person" : "people"}: ${list(plan.create, (p) => p.fields.name)}`);
  if (plan.update.length) lines.push(`• Change ${plan.update.length} ${plan.update.length === 1 ? "person" : "people"}: ${list(plan.update, (u) => `${u.node.name} (${Object.keys(u.fields).join(", ")})`)}`);
  if (plan.links.length) lines.push(`• Add ${plan.links.length} new connection${plan.links.length === 1 ? "" : "s"}`);
  lines.push("", "Changed fields are overwritten with the file's values. Nothing is deleted.");
  if (!confirm(lines.join("\n"))) { toast("Import cancelled"); return; }

  try {
    if (plan.create.length) {
      const { data, error } = await sb.from("ft_people").insert(plan.create.map((p) => p.fields)).select();
      if (error) throw error;
      data.forEach((d, i) => { plan.create[i].real = d; });
    }
    for (const u of plan.update) {
      const { error } = await sb.from("ft_people").update(u.fields).eq("id", u.node.id);
      if (error) throw error;
    }
    const realId = (x) => (x.placeholder ? x.real.id : x.id);
    if (plan.links.length) {
      const { error } = await sb.from("ft_links").insert(plan.links.map((l) => ({ source: realId(l.s), target: realId(l.t), kind: l.kind })));
      if (error) throw error;
    }
    closePanel();
    await loadData();
    relayout(true);
    setTimeout(() => fitView(true), 420);
    toast("Import done");
  } catch (err) {
    fail(err, "finish the import");
    try { await loadData(); relayout(false); } catch (_) { /* ignore */ }
  }
}

els.toolExport.addEventListener("click", exportCsv);
els.toolImport.addEventListener("click", () => els.importFile.click());
els.importFile.addEventListener("change", () => {
  const f = els.importFile.files?.[0];
  els.importFile.value = "";
  if (f) importCsv(f);
});

/* ------------------------------------------------------------------ */
/* Toolbar & keyboard                                                  */
/* ------------------------------------------------------------------ */
els.toolAdd.addEventListener("click", () => createPerson());
els.toolConnect.addEventListener("click", () => setConnectMode(!state.connectMode));
els.toolFit.addEventListener("click", () => fitView(true));
els.zoomIn.addEventListener("click", () => zoomAt(window.innerWidth / 2, window.innerHeight / 2, 1.2));
els.zoomOut.addEventListener("click", () => zoomAt(window.innerWidth / 2, window.innerHeight / 2, 1 / 1.2));
els.search.addEventListener("input", () => { state.query = norm(els.search.value); draw(); });

document.addEventListener("keydown", (e) => {
  const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName);
  if (e.key === "Escape") {
    if (!els.pop.classList.contains("hidden")) { hidePop(); state.connectFrom = null; draw(); return; }
    if (state.connectMode) return setConnectMode(false);
    if (state.highlight) { state.highlight = null; hint(""); refreshPatterns(); draw(); return; }
    if (typing) { document.activeElement.blur(); return; }
    if (state.selectedId) closePanel();
    return;
  }
  if (typing || e.metaKey || e.ctrlKey || e.altKey || els.app.classList.contains("hidden")) return;
  if (e.key === "a") { e.preventDefault(); createPerson(); }
  if (e.key === "c") { e.preventDefault(); setConnectMode(!state.connectMode); }
  if (e.key === "f") { e.preventDefault(); fitView(true); }
  if (e.key === "/") { e.preventDefault(); els.search.focus(); }
});

window.addEventListener("beforeunload", flushPending);

// Redraw once the hand-drawn font is ready so labels use it.
document.fonts?.load(`14px ${FONT}`).then(() => { relayout(false); }).catch(() => {});
