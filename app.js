const DB_NAME = "fotostock";
const STORE = "kv";
const DATA_KEY = "data";
const BACKUP_REMINDER_DAYS = 7;
const APP_VERSION = "6";
const FEEDBACK_EMAIL = "quiramastudio@gmail.com";

// Base categories ship with the app; users add their own (state.categories) and can
// delete any (base ones are hidden via state.hiddenCategories).
const baseCategories = [
  { id: "camaras", label: "Cámaras" },
  { id: "lentes", label: "Lentes" },
  { id: "flashes", label: "Flashes" },
  { id: "tripodes", label: "Trípodes" },
  { id: "filtros", label: "Filtros" },
  { id: "triggers", label: "Triggers" },
  { id: "memorias", label: "Memorias" },
  { id: "luces", label: "Luces continuas" },
  { id: "modificadores", label: "Modificadores" },
  { id: "microfonos", label: "Micrófonos" },
  { id: "estabilizadores", label: "Estabilizadores" },
  { id: "baterias", label: "Baterías" },
  { id: "gadgets", label: "Gadgets" },
];

// Where items land when their category is deleted. Never offered in the form.
const UNCATEGORIZED = { id: "sin-categoria", label: "Sin categoría" };

// Only these are stored; "paquete" and "prestado" are derived per unit.
const manualStatuses = ["disponible", "mantenimiento", "perdido"];
const conditions = ["Excelente", "Muy bueno", "Bueno", "Revision"];

const statusLabels = {
  disponible: "Disponible",
  paquete: "En producción",
  prestado: "Prestado",
  mantenimiento: "Mantenimiento",
  perdido: "Extraviado",
};

const statusClass = {
  disponible: "success",
  paquete: "blue",
  prestado: "loan",
  mantenimiento: "purple",
  perdido: "danger",
};

const icons = {
  dashboard: '<path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"/>',
  inventory: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  packages: '<path d="M10 6h10M10 12h10M10 18h10M3.5 6l1.5 1.5L7.5 5M3.5 12l1.5 1.5 2.5-2.5M3.5 18l1.5 1.5 2.5-2.5"/>',
  backup: '<path d="M12 3v12M8 11l4 4 4-4M4 17v3h16v-3"/>',
  feedback: '<path d="M4 4h16v12H8l-4 4V4z"/><path d="M8 8h8M8 12h5"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  back: '<path d="M9 14l-4-4 4-4M5 10h10a4 4 0 010 8h-3"/>',
};

const state = {
  inventory: [],
  packages: [],
  categories: [],
  hiddenCategories: [],
  meta: { lastBackupAt: "", changedAt: "" },
  persisted: false,
  ui: {
    view: "dashboard",
    category: "todos",
    packageId: null,
    checklistMode: "salida",
    loading: true,
    error: "",
    search: "",
    statusFilter: "todos",
    conditionFilter: "todos",
    packageBagFilter: "todos",
    feedbackFrom: "Panel",
    feedbackDraft: { type: "Error", name: "", message: "" },
  },
};

let modal = null;
let toastTimer = null;
let installPrompt = null;
const dbPromise = openDb();

init();

async function init() {
  render();
  try {
    Object.assign(state, normalizeData((await idb("readonly", (store) => store.get(DATA_KEY))) || {}));
  } catch (error) {
    state.ui.error = `No se pudo abrir el almacenamiento de este navegador (${error?.message || error}). Si estás en modo incógnito, abre la app en una ventana normal.`;
  }
  state.ui.loading = false;
  render();

  navigator.storage?.persist?.().then((granted) => (state.persisted = granted)).catch(() => {});
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
}

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
  if (state.ui.view === "backup") render();
});

// ---------- Local storage (IndexedDB) ----------

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function idb(mode, fn) {
  const db = await dbPromise;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

// shortcut: whole dataset saved as one record, last write wins across tabs; fine for a personal gear list.
async function commit(message, { touch = true } = {}) {
  if (touch) state.meta.changedAt = new Date().toISOString();
  try {
    await idb("readwrite", (store) =>
      store.put(
        {
          inventory: state.inventory,
          packages: state.packages,
          categories: state.categories,
          hiddenCategories: state.hiddenCategories,
          meta: state.meta,
        },
        DATA_KEY,
      ),
    );
  } catch (error) {
    render();
    showToast(`No se pudo guardar en el dispositivo: ${error?.message || error}`, "danger");
    return false;
  }
  render();
  if (message) showToast(message);
  return true;
}

// Used both for stored data and for imported backups (untrusted input).
function normalizeData(raw) {
  const now = new Date().toISOString();
  const str = (value, max = 300) => (value == null ? "" : String(value)).trim().slice(0, max);
  const isoDate = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "");
  const baseIds = baseCategories.map((category) => category.id);
  const hiddenCategories = baseIds.filter((id) => Array.isArray(raw.hiddenCategories) && raw.hiddenCategories.includes(id));
  const categoryIds = new Set(baseIds);
  const customCategories = (Array.isArray(raw.categories) ? raw.categories : [])
    .filter((category) => category && typeof category === "object" && str(category.label))
    .map((category) => {
      let id = str(category.id, 64);
      if (!id || categoryIds.has(id)) id = uid();
      categoryIds.add(id);
      return { id, label: str(category.label, 40) };
    });
  hiddenCategories.forEach((id) => categoryIds.delete(id));
  const seen = new Set();

  const unitIds = new Set();
  const inventory = (Array.isArray(raw.inventory) ? raw.inventory : [])
    .filter((item) => item && typeof item === "object" && str(item.name))
    .map((item) => {
      let id = str(item.id, 64);
      if (!id || seen.has(id)) id = uid();
      seen.add(id);
      const legacy = !Array.isArray(item.units) || !item.units.length;
      const source = legacy
        ? Array.from({ length: Math.min(Math.max(Math.trunc(Number(item.quantity)) || 1, 1), 9999) }, (_, i) => ({
            ...item, id: `${id}-u-${i + 1}`, serial: i === 0 ? item.serial : "", needs_review: i > 0,
          }))
        : item.units.slice(0, 9999);
      const accessories = normalizeAccessories(item.accessories);
      const units = source.map((value, i) => {
        const unit = value && typeof value === "object" ? value : {};
        let unitId = str(unit.id, 100);
        if (!unitId || unitIds.has(unitId)) unitId = uid();
        unitIds.add(unitId);
        return {
          id: unitId,
          label: str(unit.label, 80) || `Unidad ${i + 1}`,
          serial: str(unit.serial, 80),
          location: str(unit.location, 120),
          status: manualStatuses.includes(unit.status) ? unit.status : "disponible",
          condition: conditions.includes(unit.condition) ? unit.condition : "Bueno",
          loan_to: str(unit.loan_to, 120),
          loan_since: isoDate(unit.loan_since),
          notes: str(unit.notes, 2000),
          needs_review: unit.needs_review === true,
          accessoryChecks: Object.fromEntries(accessories.filter((accessory) => unit.accessoryChecks?.[accessory.id] === true).map((accessory) => [accessory.id, true])),
        };
      });
      return {
        id,
        name: str(item.name, 120),
        category: categoryIds.has(item.category) ? item.category : UNCATEGORIZED.id,
        description: str(item.description, 2000),
        accessories,
        quantity: units.length,
        units,
        notes: str(item.notes, 2000),
        created_at: str(item.created_at, 40) || now,
        updated_at: str(item.updated_at, 40) || now,
      };
    });

  const packages = (Array.isArray(raw.packages) ? raw.packages : [])
    .filter((pkg) => pkg && typeof pkg === "object" && str(pkg.name))
    .map((pkg) => {
      const oldItems = [...new Set((Array.isArray(pkg.items) ? pkg.items : []).map(String))].filter((id) =>
        seen.has(id),
      );
      const selectedUnits = [];
      const pendingUnits = {};
      const checklist = { salida: {}, regreso: {} };
      const current = Array.isArray(pkg.selectedUnits);
      if (current) selectedUnits.push(...new Set(pkg.selectedUnits.map(String).filter((id) => unitIds.has(id))));
      for (const id of oldItems) {
        const item = inventory.find((entry) => entry.id === id);
        const pending = current ? pkg.pendingUnits?.[id] : null;
        if (current && !pending) continue;
        if (!current && item.units.length === 1) {
          const unitId = item.units[0].id;
          selectedUnits.push(unitId);
          for (const mode of ["salida", "regreso"]) {
            if (pkg.checklist?.[mode]?.[id] === true) checklist[mode][unitId] = true;
          }
        } else {
          pendingUnits[id] = {
            quantity: Math.min(Math.max(Math.trunc(Number(pending?.quantity ?? pkg.units?.[id])) || item.quantity, 1), item.quantity),
            salida: (pending?.salida ?? pkg.checklist?.salida?.[id]) === true,
            regreso: (pending?.regreso ?? pkg.checklist?.regreso?.[id]) === true,
          };
        }
      }
      if (current) for (const unitId of selectedUnits) {
        for (const mode of ["salida", "regreso"]) {
          if (pkg.checklist?.[mode]?.[unitId] === true) checklist[mode][unitId] = true;
        }
      }
      for (const unitId of Object.keys(checklist.regreso)) {
        if (!checklist.salida[unitId]) delete checklist.regreso[unitId];
      }
      const items = inventory.filter((item) => pendingUnits[item.id] || item.units.some((unit) => selectedUnits.includes(unit.id))).map((item) => item.id);
      const bags = Object.fromEntries(selectedUnits.map((id) => {
        const unit = inventory.flatMap((item) => item.units).find((entry) => entry.id === id);
        return [id, bagName(pkg.bags?.[id] ?? unit.location)];
      }));
      const accessories = Object.fromEntries(selectedUnits.map((id) => [id, normalizeAccessories(pkg.accessories?.[id])]));
      const accessoryChecks = { salida: {}, regreso: {} };
      for (const id of selectedUnits) {
        for (const mode of ["salida", "regreso"]) {
          accessoryChecks[mode][id] = Object.fromEntries(accessories[id].filter((accessory) =>
            checklist.salida[id] && pkg.accessoryChecks?.[mode]?.[id]?.[accessory.id] === true &&
            (mode === "salida" || pkg.accessoryChecks?.salida?.[id]?.[accessory.id] === true)
          ).map((accessory) => [accessory.id, true]));
        }
      }
      return {
        id: str(pkg.id, 64) || uid(),
        name: str(pkg.name, 120),
        client: str(pkg.client, 120),
        date: isoDate(pkg.date || pkg.session_date),
        notes: str(pkg.notes, 2000),
        items,
        selectedUnits,
        pendingUnits,
        checklist,
        bags,
        accessories,
        accessoryChecks,
        closed_at: str(pkg.closed_at, 40) || null,
        created_at: str(pkg.created_at, 40) || now,
      };
    });

  return {
    inventory,
    packages,
    categories: customCategories,
    hiddenCategories,
    meta: { lastBackupAt: str(raw.meta?.lastBackupAt, 40), changedAt: str(raw.meta?.changedAt, 40) },
  };
}

// ---------- Derived data ----------

function normalizeAccessories(values) {
  const seen = new Set();
  const ids = new Set();
  return (Array.isArray(values) ? values : []).slice(0, 100).flatMap((value) => {
    const name = String(typeof value === "string" ? value : value?.name || "").trim().slice(0, 120);
    const key = name.toLowerCase();
    if (!name || seen.has(key)) return [];
    seen.add(key);
    let id = typeof value?.id === "string" && value.id.length > 0 && value.id.length <= 100 ? value.id : uid();
    if (ids.has(id)) id = uid();
    ids.add(id);
    return [{ id, name }];
  });
}

function bagName(value) {
  return String(value ?? "").trim().replace(/\s+/g, " ").slice(0, 120);
}

function bagKey(value) {
  return value ? `bag:${bagName(value).toLowerCase()}` : "sin-maleta";
}

function bagOptions(values, selected = "todos") {
  const names = new Map(values.filter(Boolean).map((value) => [bagKey(value), value]));
  return `<option value="todos">Todas las maletas</option><option value="sin-maleta" ${selected === "sin-maleta" ? "selected" : ""}>Sin maleta asignada</option>` +
    [...names].sort((a, b) => a[1].localeCompare(b[1], "es")).map(([key, name]) => `<option value="${esc(key)}" ${selected === key ? "selected" : ""}>${esc(name)}</option>`).join("");
}

function activeAssignment(unit) {
  return openPackages().find((pkg) => pkg.selectedUnits.includes(unit.id));
}

function currentLocation(unit) {
  const pkg = activeAssignment(unit);
  return pkg ? pkg.bags[unit.id] || "" : unit.location;
}

function unitStatusLabel(unit, item) {
  const status = unitStatus(unit, item);
  return status === "paquete" ? (activeAssignment(unit) ? currentLocation(unit) || "Sin maleta asignada" : "Pendiente de identificar") : statusLabels[status];
}

function missingAccessories(pkg) {
  return pkg.selectedUnits.flatMap((id) => (pkg.accessories[id] || []).filter((accessory) =>
    pkg.checklist.salida[id] && pkg.accessoryChecks.salida[id]?.[accessory.id] && !pkg.accessoryChecks.regreso[id]?.[accessory.id]
  ).map((accessory) => ({ unitId: id, name: accessory.name })));
}

function unitStatus(unit, item, exceptPackageId) {
  if (unit.loan_to) return "prestado";
  if (unit.status !== "disponible") return unit.status;
  // Two legacy lists may mention the same product without identifying units.
  // Resolve them one at a time, enforcing every assignment already identified.
  const resolving = exceptPackageId && state.packages.find((pkg) => pkg.id === exceptPackageId)?.pendingUnits[item.id];
  return openPackages().some((pkg) => pkg.id !== exceptPackageId &&
    (pkg.selectedUnits.includes(unit.id) || (!resolving && pkg.pendingUnits[item.id]))) ? "paquete" : "disponible";
}

function unitById(id) {
  for (const item of state.inventory) {
    const unit = item.units.find((entry) => entry.id === id);
    if (unit) return { item, unit };
  }
  return null;
}

function unitName(unit) {
  return unit.serial || unit.label;
}

function syncPackageItems(pkg) {
  pkg.items = state.inventory.filter((item) => pkg.pendingUnits[item.id] ||
    item.units.some((unit) => pkg.selectedUnits.includes(unit.id))).map((item) => item.id);
}

function packageSize(pkg) {
  return pkg.selectedUnits.length + Object.values(pkg.pendingUnits).reduce((sum, pending) => sum + pending.quantity, 0);
}

function openPackages() {
  return state.packages.filter((pkg) => !pkg.closed_at);
}

function getPackage() {
  return (
    state.packages.find((pkg) => pkg.id === state.ui.packageId) || openPackages()[0] || state.packages[0] || null
  );
}

// Return checklist only covers what actually left at salida.
function checklistItems(pkg, mode) {
  return mode === "salida" ? pkg.selectedUnits : pkg.selectedUnits.filter((id) => pkg.checklist.salida[id]);
}

function packageProgress(pkg, mode) {
  const items = checklistItems(pkg, mode);
  if (Object.keys(pkg.pendingUnits).length) return 0;
  if (!items.length) return 0;
  const accessories = items.flatMap((id) => (pkg.accessories[id] || [])
    .filter((accessory) => mode === "salida" || pkg.accessoryChecks.salida[id]?.[accessory.id])
    .map((accessory) => Boolean(pkg.accessoryChecks[mode][id]?.[accessory.id])));
  const done = items.filter((id) => pkg.checklist[mode][id]).length + accessories.filter(Boolean).length;
  return Math.round((done / (items.length + accessories.length)) * 100);
}

function needsBackup() {
  if (!state.inventory.length) return false;
  if (!state.meta.lastBackupAt) return true;
  const stale = Date.now() - Date.parse(state.meta.lastBackupAt) > BACKUP_REMINDER_DAYS * 864e5;
  return stale && state.meta.changedAt > state.meta.lastBackupAt;
}

function inventoryById(id) {
  return state.inventory.find((item) => item.id === id);
}

function qty(item) {
  return item.quantity > 1 ? ` <span class="small">×${item.quantity}</span>` : "";
}

function categoryById(id) {
  return allCategories().find((category) => category.id === id) || UNCATEGORIZED;
}

function allCategories() {
  return [...baseCategories.filter((c) => !state.hiddenCategories.includes(c.id)), ...state.categories];
}

// "Sin categoría" only shows up while some item is in it.
function listedCategories() {
  const orphans = state.inventory.some((item) => item.category === UNCATEGORIZED.id);
  return orphans ? [...allCategories(), UNCATEGORIZED] : allCategories();
}

// ---------- Rendering ----------

function render() {
  document.querySelector("#app").innerHTML = renderShell();
}

function renderShell() {
  const nav = [
    ["dashboard", "Panel"],
    ["inventory", "Inventario"],
    ["packages", "Producciones"],
    ["backup", "Respaldo"],
    ["feedback", "Ayuda"],
  ];

  return `
    <div class="app-shell">
      <aside class="sidebar">
        <div class="brand">
          <span class="brand-mark"></span>
          <div>
            <h1>FotoStock</h1>
            <span>Inventario fotográfico</span>
          </div>
        </div>
        <nav class="nav">
          ${nav
            .map(
              ([id, label]) => `
                <button class="nav-button ${state.ui.view === id ? "is-active" : ""}" data-view="${id}">
                  ${icon(id)}
                  <span>${label}</span>
                </button>
              `,
            )
            .join("")}
        </nav>
        <div class="sidebar-footer">Tus datos se guardan solo en este dispositivo.</div>
      </aside>
      <main class="main">
        ${renderActiveView()}
      </main>
    </div>
    ${modal ? renderModal() : ""}
  `;
}

function renderActiveView() {
  if (state.ui.view === "feedback") return renderFeedbackView();
  if (state.ui.loading) return `<section class="card empty">Cargando inventario...</section>`;
  if (state.ui.error) {
    return `
      ${renderTopbar("No se pudo cargar", "", `<button class="button primary" data-reload>Reintentar</button>`)}
      <section class="card empty">${esc(state.ui.error)}</section>
    `;
  }
  if (state.ui.view === "inventory") return renderInventoryView();
  if (state.ui.view === "packages") return renderPackagesView();
  if (state.ui.view === "backup") return renderBackupView();
  return renderDashboard();
}

function renderFeedbackView() {
  const draft = state.ui.feedbackDraft;
  return `${renderTopbar("Ayuda y reportes", "Cuéntanos si encontraste un error o tienes una sugerencia.")}
    <section class="card pad feedback-card">
      <p class="small">Para: <a href="mailto:${FEEDBACK_EMAIL}">${FEEDBACK_EMAIL}</a></p>
      <form class="form-stack" data-feedback-form>
        <div class="field"><label for="feedback-type">Tipo de reporte</label>
          <select id="feedback-type" name="type">${["Error", "Sugerencia", "Comentario"].map((type) => `<option ${draft.type === type ? "selected" : ""}>${type}</option>`).join("")}</select>
        </div>
        <div class="field"><label for="feedback-name">Tu nombre (opcional)</label>
          <input id="feedback-name" name="name" maxlength="80" autocomplete="name" value="${esc(draft.name)}" />
        </div>
        <div class="field"><label for="feedback-message">Descripción</label>
          <textarea id="feedback-message" name="message" maxlength="1500" required placeholder="¿Qué estabas haciendo? ¿Qué pasó y qué esperabas que ocurriera?">${esc(draft.message)}</textarea>
        </div>
        <p class="small">Se incluirán la versión de FotoStock, la sección y los datos básicos del navegador. Tu inventario y tus producciones permanecen en tu dispositivo.</p>
        <button class="button primary" type="submit">Preparar reporte</button>
      </form>
      <section class="form-stack section" data-feedback-preview hidden>
        <h3>Reporte preparado</h3>
        <p class="small">Abre tu correo y pulsa Enviar para hacérnoslo llegar. Si usas Gmail en el navegador, puedes copiar el reporte y enviarlo a ${FEEDBACK_EMAIL}.</p>
        <textarea data-feedback-text aria-label="Texto del reporte" readonly rows="12"></textarea>
        <div class="actions start">
          <a class="button primary" data-feedback-mail>Abrir correo</a>
          <button class="button" type="button" data-copy-feedback>Copiar reporte</button>
        </div>
      </section>
    </section>`;
}

function renderTopbar(title, subtitle, actions = "") {
  return `
    <header class="topbar">
      <div class="page-title">
        <h2>${title}</h2>
        ${subtitle ? `<p>${subtitle}</p>` : ""}
      </div>
      <div class="actions">${actions}</div>
    </header>
  `;
}

function renderBackupBanner() {
  if (!needsBackup()) return "";
  const last = state.meta.lastBackupAt ? `Último respaldo: ${formatDate(state.meta.lastBackupAt)}.` : "Aún no has hecho ningún respaldo.";
  return `
    <div class="notice warning banner">
      <span><strong>Tu inventario solo vive en este dispositivo.</strong> ${last} Si borras el navegador o cambias de teléfono lo perderías.</span>
      <button class="button primary" data-export>Respaldar ahora</button>
    </div>
  `;
}

function renderDashboard() {
  const counts = state.inventory.reduce((acc, item) => {
    item.units.forEach((unit) => {
      const status = unitStatus(unit, item);
      acc[status] = (acc[status] || 0) + 1;
    });
    return acc;
  }, {});
  const loaned = state.inventory.flatMap((item) => item.units.filter((unit) => unit.loan_to).map((unit) => ({ item, unit })));
  const pkg = openPackages()[0];

  return `
    ${renderTopbar(
      "Panel",
      "",
      `<button class="button primary" data-open-modal="item">+ Material</button>
       <button class="button" data-open-modal="package">+ Producción</button>`,
    )}
    ${renderBackupBanner()}
    <section class="grid stats-grid">
      ${renderMetric("Total unidades", state.inventory.reduce((sum, item) => sum + item.units.length, 0), "todos")}
      ${renderMetric("Disponible", counts.disponible || 0, "disponible")}
      ${renderMetric("En paquete", counts.paquete || 0, "paquete")}
      ${renderMetric("Prestado", counts.prestado || 0, "prestado")}
      ${renderMetric("Mantenimiento", counts.mantenimiento || 0, "mantenimiento")}
      ${counts.perdido ? renderMetric("Extraviado", counts.perdido, "perdido") : ""}
    </section>
    ${
      loaned.length
        ? `
          <section class="section card loan-panel">
            <div class="section-header"><h3>Equipo prestado</h3></div>
            <div class="list-compact">${loaned.map(renderLoanRow).join("")}</div>
          </section>
        `
        : ""
    }
    <section class="section grid content-grid">
      <div>
        <div class="section-header"><h3>Categorías</h3></div>
        <div class="category-strip">
          ${listedCategories()
            .map((category) => {
              const count = state.inventory.filter((item) => item.category === category.id).length;
              return `<button class="chip" data-category-jump="${esc(category.id)}">${esc(category.label)} <b>${count}</b></button>`;
            })
            .join("")}
        </div>
        <div class="section-header section">
          <h3>Material reciente</h3>
          <button class="button ghost" data-view="inventory">Ver todo</button>
        </div>
        <div class="inventory-list">
          ${
            state.inventory.length
              ? state.inventory.slice(0, 5).map(renderItemRow).join("")
              : `<div class="card empty">Aún no hay material. Agrega el primer equipo con "+ Material".</div>`
          }
        </div>
      </div>
      <aside class="side-panel card">
        <div class="section-header">
          <div>
            <h3>Producción activa</h3>
            <p>${pkg ? esc(pkg.name) : "Ninguna en curso"}</p>
          </div>
        </div>
        ${
          pkg
            ? `
              <div class="list-compact">
                ${renderProgress("Salida", pkg, "salida")}
                ${renderProgress("Regreso", pkg, "regreso")}
                <button class="button primary" data-select-package="${esc(pkg.id)}">Abrir checklist</button>
              </div>
            `
            : `<div class="empty small-empty">Crea una producción para preparar el material.</div>`
        }
      </aside>
    </section>
  `;
}

function renderMetric(label, value, status) {
  return `
    <button class="card metric ${status === "prestado" && value ? "is-loan" : ""}" data-status-jump="${status}">
      <span>${label}</span>
      <b>${value}</b>
    </button>
  `;
}

function renderLoanRow({ item, unit }) {
  return `
    <div class="compact-row loan-row">
      <span>
        <strong>${esc(item.name)} · ${esc(unitName(unit))}</strong>
        <div class="small">${esc(unit.loan_to)}${unit.loan_since ? ` · ${daysAgo(unit.loan_since)}` : ""}</div>
      </span>
      <button class="button" data-return-loan="${esc(unit.id)}">Devuelto</button>
    </div>
  `;
}

function renderInventoryView() {
  return `
    ${renderTopbar("Inventario", "", `<button class="button primary" data-open-modal="item">+ Nuevo material</button>`)}
    <section>
      <div class="actions category-actions">
        <button class="chip" data-add-category>+ Categoría</button>
        ${state.categories.some((c) => c.id === state.ui.category) ? `<button class="chip" data-rename-category>${icon("edit")} Renombrar</button>` : ""}
        ${allCategories().some((c) => c.id === state.ui.category) ? `<button class="chip danger" data-delete-category>${icon("trash")} Borrar</button>` : ""}
      </div>
      <div class="toolbar">
        <input type="search" data-search placeholder="Buscar nombre, serial, ubicación o persona" value="${esc(state.ui.search)}" />
        <select data-category-filter aria-label="Filtrar por categoría">
          <option value="todos">Todas las categorías</option>
          ${listedCategories().map((category) => `<option value="${esc(category.id)}" ${state.ui.category === category.id ? "selected" : ""}>${esc(category.label)}</option>`).join("")}
        </select>
        <select data-status-filter aria-label="Filtrar por estado">
          <option value="todos">Todos los estados</option>
          ${Object.entries(statusLabels)
            .map(([value, label]) => `<option value="${value}" ${state.ui.statusFilter === value ? "selected" : ""}>${label}</option>`)
            .join("")}
        </select>
        <select data-condition-filter aria-label="Filtrar por condición">
          <option value="todos">Todas las condiciones</option>
          ${conditions.map((value) => `<option ${state.ui.conditionFilter === value ? "selected" : ""}>${value}</option>`).join("")}
        </select>
      </div>
      <div class="inventory-list" data-rows>${renderInventoryRows()}</div>
    </section>
  `;
}

function renderInventoryRows() {
  const rows = state.inventory.filter((item) => {
    const matchesCategory = state.ui.category === "todos" || item.category === state.ui.category;
    return matchesCategory && item.units.some((unit) => matchesUnitFilters(item, unit));
  });

  if (!state.inventory.length) return `<div class="card empty">Aún no hay material registrado.</div>`;
  if (!rows.length) return `<div class="card empty">No hay material con esos filtros.</div>`;
  return rows.map(renderItemRow).join("");
}

function matchesUnitFilters(item, unit) {
  const search = state.ui.search.trim().toLowerCase();
  return (!search || [item.name, item.description, item.notes, ...item.accessories.map((accessory) => accessory.name), unit.label, unit.serial, unit.location, currentLocation(unit), unit.loan_to, unit.notes]
    .some((value) => value.toLowerCase().includes(search))) &&
    (state.ui.statusFilter === "todos" || unitStatus(unit, item) === state.ui.statusFilter) &&
    (state.ui.conditionFilter === "todos" || unit.condition === state.ui.conditionFilter);
}

function renderItemRow(item) {
  const available = item.units.filter((unit) => unitStatus(unit, item) === "disponible").length;
  const loaned = item.units.filter((unit) => unit.loan_to);
  const tags = new Map(item.units.map((unit) => [unitStatusLabel(unit, item), unitStatus(unit, item)]));
  const unit = item.units[0];
  const details = [categoryById(item.category).label, item.quantity === 1 && unit.serial, item.quantity === 1 && currentLocation(unit)].filter(Boolean).map(esc).join(" · ");
  return `
    <article class="card item-row ${loaned.length ? "is-loaned" : ""}" data-peek-item="${esc(item.id)}">
      <div class="item-title">
        <strong>${esc(item.name)}${qty(item)}</strong>
        <span>${details}</span>
        <span>${available} de ${item.quantity} ${item.quantity === 1 ? "unidad disponible" : "unidades disponibles"}</span>
        ${item.accessories.length ? `<span class="included-accessories"><b>Incluye:</b> ${item.accessories.map((accessory) => esc(accessory.name)).join(" · ")}</span>` : ""}
        ${loaned.map((unit) => `<span class="loan-line">${esc(unitName(unit))} · Prestado a ${esc(unit.loan_to)}</span>`).join("")}
      </div>
      <div class="item-tags">
        ${[...tags].map(([label, status]) => `<span class="tag ${statusClass[status]}">${esc(label)}</span>`).join("")}
        ${item.quantity === 1 ? `<span class="tag">${esc(unit.condition)}</span>` : ""}
      </div>
      <div class="actions">
        <button class="button icon-only" aria-label="Editar ${esc(item.name)}" data-edit-item="${esc(item.id)}">${icon("edit")}</button>
        <button class="button icon-only danger" aria-label="Eliminar ${esc(item.name)}" data-delete-item="${esc(item.id)}">${icon("trash")}</button>
      </div>
      <details class="item-units">
        <summary>Ver unidades (${item.quantity})</summary>
        ${item.units.filter((unit) => state.ui.view !== "inventory" || matchesUnitFilters(item, unit)).map((unit) => `
          <div class="unit-line">
            <div><strong>${esc(unitName(unit))}</strong>
              <div class="small">${esc(currentLocation(unit) || "Sin ubicación / maleta")} · ${esc(unit.condition)}</div>
              ${activeAssignment(unit) && unit.location ? `<div class="small">Ubicación habitual: ${esc(unit.location)}</div>` : ""}
              ${unit.needs_review ? `<div class="small">Revisar datos de esta unidad</div>` : ""}
              ${unit.notes ? `<div class="small">${esc(unit.notes)}</div>` : ""}
              ${item.accessories.length ? `<div class="small">Accesorios comprobados: ${item.accessories.filter((accessory) => unit.accessoryChecks?.[accessory.id]).length} de ${item.accessories.length}</div>` : ""}
            </div>
            <span class="tag ${statusClass[unitStatus(unit, item)]}">${esc(unitStatusLabel(unit, item))}</span>
            ${unit.loan_to ? `<button class="button compact" data-return-loan="${esc(unit.id)}">Devuelto</button>` : ""}
          </div>`).join("")}
      </details>
    </article>
  `;
}

function renderPeek(item) {
  const details = [
    ["Categoría", categoryById(item.category).label],
    ["Unidades", item.quantity],
    ["Disponibles", item.units.filter((unit) => unitStatus(unit, item) === "disponible").length],
  ].filter(([, value]) => value);
  return `
    <strong>${esc(item.name)}</strong>
    <p>${item.description ? esc(item.description) : `<span class="small">Sin descripción.</span>`}</p>
    <dl>${details.map(([label, value]) => `<dt>${label}</dt><dd>${esc(value)}</dd>`).join("")}</dl>
    <p class="small">${item.units.map((unit) => `${esc(unitName(unit))} · ${esc(currentLocation(unit) || "Sin ubicación")} · ${esc(unitStatusLabel(unit, item))}`).join("<br>")}</p>
    ${item.accessories.length ? `<p class="small"><b>Incluye:</b> ${item.accessories.map((accessory) => esc(accessory.name)).join(" · ")}</p>` : ""}
    ${item.notes ? `<p class="small"><b>Notas:</b> ${esc(item.notes)}</p>` : ""}
  `;
}

function renderPackagesView() {
  const pkg = getPackage();
  const sorted = [...openPackages(), ...state.packages.filter((entry) => entry.closed_at)];
  return `
    ${renderTopbar("Producciones", "", `<button class="button primary" data-open-modal="package">+ Nueva producción</button>`)}
    <section class="package-layout">
      <aside class="card side-panel">
        <div class="list-compact package-list">
          ${
            sorted.length
              ? sorted
                  .map(
                    (entry) => `
                      <button class="compact-row ${entry.id === pkg?.id ? "is-active" : ""}" data-select-package="${esc(entry.id)}">
                        <span>
                          <strong>${esc(entry.name)}</strong>
                          <div class="small">${entry.date ? formatDate(entry.date) : "Sin fecha"} · ${packageSize(entry)} ${packageSize(entry) === 1 ? "unidad" : "unidades"}</div>
                        </span>
                        ${entry.closed_at ? `<span class="tag">Finalizada</span>` : `<span class="small">${packageProgress(entry, "salida")}% / ${packageProgress(entry, "regreso")}%</span>`}
                      </button>
                    `,
                  )
                  .join("")
              : `<div class="empty small-empty">Aún no hay producciones.</div>`
          }
        </div>
      </aside>
      <div>${pkg ? renderPackageDetail(pkg) : `<div class="card empty">Crea una producción para armar el checklist.</div>`}</div>
    </section>
  `;
}

function renderPackageDetail(pkg) {
  const mode = state.ui.checklistMode;
  const closed = Boolean(pkg.closed_at);
  const bagFilter = state.ui.packageBagFilter;
  const items = checklistItems(pkg, mode).filter((id) => bagFilter === "todos" || bagKey(pkg.bags[id]) === bagFilter);
  const done = items.filter((id) => pkg.checklist[mode][id]).length;
  const meta = [pkg.client, pkg.date && formatDate(pkg.date)].filter(Boolean).map(esc).join(" · ");

  return `
    <section class="card package-card">
      <div class="section-header">
        <div>
          <h3>${esc(pkg.name)} ${closed ? `<span class="tag">Finalizada</span>` : ""}</h3>
          ${meta ? `<p>${meta}</p>` : ""}
          ${pkg.notes ? `<p>${esc(pkg.notes)}</p>` : ""}
        </div>
        <div class="actions">
          ${closed ? "" : `<button class="button" data-open-modal="package-items">Elegir material</button>`}
          <button class="button" data-duplicate-package="${esc(pkg.id)}">Duplicar</button>
          <button class="button icon-only danger" aria-label="Eliminar producción" data-delete-package="${esc(pkg.id)}">${icon("trash")}</button>
        </div>
      </div>
      <div class="split">
        ${renderProgress("Salida", pkg, "salida")}
        ${renderProgress("Regreso", pkg, "regreso")}
      </div>
      ${pkg.selectedUnits.length ? `<div class="section bag-toolbar">
        <label for="package-bag">Ver material por maleta</label>
        <select id="package-bag" data-package-bag>${bagOptions(Object.values(pkg.bags), bagFilter)}</select>
        ${renderBagSummary(pkg, bagFilter)}
      </div>` : ""}
      <div class="section-header section">
        <div class="tabs">
          <button class="tab ${mode === "salida" ? "is-active" : ""}" data-check-mode="salida">Salida</button>
          <button class="tab ${mode === "regreso" ? "is-active" : ""}" data-check-mode="regreso">Regreso</button>
        </div>
        <span class="small">${done} de ${items.length} marcados${bagFilter !== "todos" ? " en esta maleta" : ""}</span>
      </div>
      <div class="checklist">
        ${Object.entries(pkg.pendingUnits).map(([id, pending]) => `<div class="notice warning">
          <strong>${esc(inventoryById(id)?.name)} ×${pending.quantity}</strong> · Pendiente de identificar.
          <div class="small">Registro anterior: salida ${pending.salida ? "marcada" : "sin marcar"}, regreso ${pending.regreso ? "marcado" : "sin marcar"}.
          ${closed ? "No se registraron los seriales en esta producción." : "Abre Elegir material para indicar qué unidades corresponden."}</div>
        </div>`).join("")}
        ${
          items.length
            ? items
                .map((id) => {
                  const entry = unitById(id);
                  if (!entry) return "";
                  const { item, unit } = entry;
                  const checked = Boolean(pkg.checklist[mode][id]);
                  return `<div class="production-unit">
                    <label class="check-row ${checked ? "is-checked" : ""}">
                      <input type="checkbox" data-check-item="${esc(unit.id)}" ${checked ? "checked" : ""} ${closed ? "disabled" : ""} />
                      <span>
                        <strong>${esc(item.name)} · ${esc(unitName(unit))}</strong>
                        <div class="small">${esc(categoryById(item.category).label)} · <b>${esc(pkg.bags[id] || "Sin maleta asignada")}</b></div>
                      </span>
                    </label>
                    ${renderAccessoryChecklist(pkg, id, mode)}
                  </div>`;
                })
                .join("")
            : `<div class="empty small-empty">${
                bagFilter !== "todos" ? "No hay unidades para comprobar en esta maleta y esta etapa." :
                mode === "salida" ? "Elige el material que vas a llevar." : "Marca primero el material que salió."
              }</div>`
        }
      </div>
      ${closed && missingAccessories(pkg).length ? `<div class="notice warning section"><strong>Accesorios pendientes de regreso</strong>
        <ul>${missingAccessories(pkg).map(({ unitId, name }) => `<li>${esc(unitById(unitId)?.item.name)} · ${esc(unitName(unitById(unitId).unit))}: ${esc(name)} · ${esc(pkg.bags[unitId] || "Sin maleta asignada")}</li>`).join("")}</ul>
      </div>` : ""}
      ${closed ? "" : `<button class="button primary finish" data-finish-package="${esc(pkg.id)}">Finalizar producción</button>`}
    </section>
  `;
}

function renderBagSummary(pkg, filter) {
  const bags = new Map(pkg.selectedUnits.map((id) => [bagKey(pkg.bags[id]), pkg.bags[id] || "Sin maleta asignada"]));
  return `<div class="bag-summary">${[...bags].filter(([key]) => filter === "todos" || filter === key).map(([key, name]) => {
    const units = pkg.selectedUnits.filter((id) => bagKey(pkg.bags[id]) === key);
    const out = units.filter((id) => pkg.checklist.salida[id]);
    const returned = out.filter((id) => pkg.checklist.regreso[id]);
    const accessories = missingAccessories(pkg).filter((entry) => units.includes(entry.unitId)).length;
    return `<div class="bag-summary-row"><strong>${esc(name)}</strong>
      <span class="small">${units.length} ${units.length === 1 ? "unidad" : "unidades"} · Salida ${out.length}/${units.length} · Regreso ${returned.length}/${out.length}${accessories ? ` · ${accessories} ${accessories === 1 ? "accesorio" : "accesorios"} por regresar` : ""}</span></div>`;
  }).join("")}</div>`;
}

function renderAccessoryChecklist(pkg, unitId, mode) {
  const accessories = (pkg.accessories[unitId] || []).filter((accessory) => mode === "salida" || pkg.accessoryChecks.salida[unitId]?.[accessory.id]);
  if (!accessories.length) return "";
  const done = accessories.filter((accessory) => pkg.accessoryChecks[mode][unitId]?.[accessory.id]).length;
  return `<details class="accessory-checklist" ${pkg.checklist.salida[unitId] ? "open" : ""}>
    <summary>Accesorios: ${done} de ${accessories.length} ${mode === "salida" ? "incluidos" : "de regreso"}</summary>
    ${mode === "salida" && !pkg.checklist.salida[unitId] ? `<p class="small">Marca la salida del equipo para comprobar sus accesorios.</p>` : ""}
    ${accessories.map((accessory) => `<label class="accessory-row">
      <input type="checkbox" data-check-accessory="${esc(accessory.id)}" data-unit="${esc(unitId)}"
        ${pkg.accessoryChecks[mode][unitId]?.[accessory.id] ? "checked" : ""} ${pkg.closed_at || !pkg.checklist.salida[unitId] ? "disabled" : ""} />
      <span>${esc(accessory.name)}</span>
    </label>`).join("")}
  </details>`;
}

function renderProgress(label, pkg, mode) {
  const value = packageProgress(pkg, mode);
  return `
    <div>
      <div class="small progress-label"><span>${label}</span><span>${value}%</span></div>
      <div class="progress ${value === 100 ? "is-complete" : ""}" style="--value: ${value}%"><span></span></div>
    </div>
  `;
}

function renderBackupView() {
  return `
    ${renderTopbar("Respaldo", "Tu inventario se guarda solo en este dispositivo. Exporta un respaldo de vez en cuando y guárdalo en Drive, iCloud o WhatsApp.")}
    <section class="grid backup-grid">
      <article class="card pad">
        <h3>Copia de seguridad</h3>
        <p class="small">${state.inventory.length} equipos · ${state.packages.length} producciones</p>
        <p class="small">Último respaldo: ${state.meta.lastBackupAt ? formatDate(state.meta.lastBackupAt) : "nunca"}</p>
        <p class="small">Almacenamiento protegido: ${state.persisted ? "sí" : "no garantizado (instala la app para protegerlo)"}</p>
        <div class="actions start">
          <button class="button primary" data-export>${icon("backup")} Exportar respaldo</button>
          <label class="button">
            Importar respaldo
            <input type="file" accept="application/json,.json" data-import hidden />
          </label>
        </div>
      </article>
      <article class="card pad">
        <h3>Instalar en el teléfono</h3>
        <p class="small"><strong>Android (Chrome):</strong> menú ⋮ → "Instalar app" o "Agregar a pantalla principal".</p>
        <p class="small"><strong>iPhone (Safari):</strong> botón Compartir → "Agregar a inicio".</p>
        <p class="small">Una vez instalada funciona sin internet.</p>
        ${installPrompt ? `<button class="button primary" data-install>Instalar ahora</button>` : ""}
      </article>
    </section>
  `;
}

function renderModal() {
  if (modal.type === "item") return renderItemModal(modal.itemId && inventoryById(modal.itemId));
  if (modal.type === "package") return renderPackageModal();
  if (modal.type === "package-items") return renderPackageItemsModal();
  return "";
}

function renderModalFrame(title, subtitle, body, formAttrs) {
  return `
    <div class="modal-backdrop" data-close-modal>
      <form class="modal card" ${formAttrs}>
        <div class="modal-header">
          <div>
            <h3>${title}</h3>
            ${subtitle ? `<p class="small">${subtitle}</p>` : ""}
          </div>
          <button class="button icon-only" type="button" aria-label="Cerrar" data-close-modal>✕</button>
        </div>
        ${body}
      </form>
    </div>
  `;
}

function renderItemModal(item) {
  const isEdit = Boolean(item);
  const category = item?.category || modal.category;
  const units = item?.units || [newUnit(1)];
  modal.accessoryDraft ||= {
    accessories: (item?.accessories || []).map((accessory) => ({ ...accessory })),
    checks: Object.fromEntries(units.map((unit) => [unit.id, { ...unit.accessoryChecks }])),
  };
  const options = (values, current) =>
    values.map(([value, label]) => `<option value="${value}" ${current === value ? "selected" : ""}>${label}</option>`).join("");

  return renderModalFrame(
    isEdit ? "Editar material" : "Nuevo material",
    "Una ficha por producto. Cada unidad tiene sus propios datos.",
    `
      <div class="form-stack">
        <div class="split">
          <div class="field">
            <label for="f-name">Nombre</label>
            <input id="f-name" name="name" required maxlength="120" placeholder="Ej. Sony A7 III" value="${esc(item?.name || "")}" />
          </div>
          <div class="field">
            <label for="f-category">Categoría</label>
            <select id="f-category" name="category">
              ${category === UNCATEGORIZED.id ? `<option value="" disabled selected>${UNCATEGORIZED.label}</option>` : ""}
              ${options(allCategories().map((c) => [esc(c.id), esc(c.label)]), category)}
            </select>
          </div>
        </div>
        <div class="field">
          <label for="f-description">Descripción</label>
          <textarea id="f-description" name="description" maxlength="2000" placeholder="Qué es: modelo, specs, accesorios incluidos">${esc(item?.description || "")}</textarea>
        </div>
        <details class="accessories-editor" ${item?.accessories.length ? "open" : ""}>
          <summary>Accesorios incluidos (opcional)</summary>
          <div class="field"><label for="f-accessories">Un accesorio por línea</label>
            <textarea id="f-accessories" name="accessories" maxlength="12100" placeholder="Tapa delantera&#10;Tapa trasera&#10;Parasol">${esc((item?.accessories || []).map((accessory) => accessory.name).join("\n"))}</textarea>
            <p class="small">Agrega solo lo que necesites comprobar. Esta lista se aplica a cada unidad del producto.</p>
          </div>
          <div data-inventory-accessory-checks>${renderInventoryAccessoryChecks(modal.accessoryDraft, units)}</div>
        </details>
        <div class="field">
          <label for="f-quantity">Unidades</label>
          <input id="f-quantity" name="quantity" type="number" min="1" max="9999" step="1" required data-unit-count value="${units.length}" />
          <p class="small">Indica la cantidad y completa los datos de cada unidad. El serial es opcional; puedes usar una placa o un identificador propio.</p>
        </div>
        <div class="unit-editors" data-unit-editors>${units.map((unit, i) => renderUnitEditor(unit, i, units.length <= 5)).join("")}</div>
        <button class="button" type="button" data-add-unit>+ Agregar unidad</button>
        <div class="field">
          <label for="f-notes">Notas</label>
          <textarea id="f-notes" name="notes" maxlength="2000" placeholder="Observaciones: golpes, fallas, a quién se le compró...">${esc(item?.notes || "")}</textarea>
        </div>
        <div class="actions">
          <button class="button primary" type="submit">${isEdit ? "Guardar cambios" : "Guardar"}</button>
          ${isEdit ? "" : `<button class="button" type="submit" value="again">Guardar y agregar otro</button>`}
        </div>
      </div>
    `,
    `data-item-form data-id="${esc(item?.id || "")}"`,
  );
}

function newUnit(number) {
  return { id: uid(), label: `Unidad ${number}`, serial: "", location: "", status: "disponible", condition: "Bueno", loan_to: "", loan_since: "", notes: "", needs_review: false, accessoryChecks: {} };
}

function renderInventoryAccessoryChecks(draft, units) {
  if (!draft.accessories.length) return `<p class="small">Al escribir los accesorios aparecerán sus casillas de comprobación.</p>`;
  return `<p class="small">Marca los accesorios que comprobaste que están presentes en cada unidad.</p>` + units.map((unit) => `<fieldset class="inventory-accessory-group">
    <legend>${esc(unitName(unit))}</legend>
    ${draft.accessories.map((accessory) => `<label class="accessory-row">
      <input type="checkbox" data-inventory-accessory="${esc(accessory.id)}" data-accessory-unit="${esc(unit.id)}" ${draft.checks[unit.id]?.[accessory.id] ? "checked" : ""} />
      <span>${esc(accessory.name)}</span>
    </label>`).join("")}
  </fieldset>`).join("");
}

function captureInventoryAccessoryChecks() {
  const draft = modal?.accessoryDraft;
  if (!draft) return;
  document.querySelectorAll("[data-inventory-accessory]").forEach((input) => {
    draft.checks[input.dataset.accessoryUnit] ||= {};
    draft.checks[input.dataset.accessoryUnit][input.dataset.inventoryAccessory] = input.checked;
  });
}

function refreshInventoryAccessoryChecks() {
  const container = document.querySelector("[data-inventory-accessory-checks]");
  if (!container || !modal?.accessoryDraft) return;
  captureInventoryAccessoryChecks();
  const draft = modal.accessoryDraft;
  draft.accessories = normalizeAccessories(document.querySelector("#f-accessories").value.split(/\r?\n/).map((name) =>
    draft.accessories.find((accessory) => accessory.name.toLowerCase() === name.trim().toLowerCase()) || name));
  const units = [...document.querySelectorAll("[data-unit-id]")].map((editor) => ({
    id: editor.dataset.unitId,
    label: editor.querySelector("[name=label]").value || "Sin identificador",
    serial: editor.querySelector("[name=serial]").value,
  }));
  container.innerHTML = renderInventoryAccessoryChecks(draft, units);
}

function renderUnitEditor(unit, index, expand = false) {
  const fieldId = (name) => `u-${unit.id}-${name}`;
  const input = (name, label, max, placeholder = "", type = "text") => `<div class="field">
    <label for="${esc(fieldId(name))}">${label}</label>
    <input id="${esc(fieldId(name))}" name="${name}" type="${type}" ${type === "text" ? `maxlength="${max}"` : ""}
      placeholder="${placeholder}" value="${esc(unit[name])}" />
  </div>`;
  const select = (name, label, entries) => `<div class="field"><label for="${esc(fieldId(name))}">${label}</label>
    <select id="${esc(fieldId(name))}" name="${name}">${entries.map(([value, text]) => `<option value="${esc(value)}" ${unit[name] === value ? "selected" : ""}>${esc(text)}</option>`).join("")}</select></div>`;
  return `<details class="unit-editor" data-unit-id="${esc(unit.id)}" ${index === 0 || expand ? "open" : ""}>
    <summary><span data-unit-title>${esc(unitName(unit))}</span><span class="small">Editar datos</span></summary>
    <div class="form-stack unit-editor-body">
      ${unit.needs_review ? `<p class="notice warning">Unidad creada a partir de la cantidad anterior. Revisa sus datos antes de guardar.</p>` : ""}
      <div class="split">${input("label", "Identificador", 80, "Ej. Unidad 1")}${input("serial", "Serial / placa", 80)}</div>
      ${input("location", "Ubicación habitual / maleta", 120, "Ej. Maleta 1")}
      <div class="split">${select("status", "Estado", manualStatuses.map((s) => [s, statusLabels[s]]))}${select("condition", "Condición", conditions.map((c) => [c, c]))}</div>
      <fieldset class="loan-fields"><legend>Préstamo de esta unidad</legend><div class="split">
        ${input("loan_to", "Prestado a", 120, "Vacío si lo tienes tú")}${input("loan_since", "Desde", 0, "", "date")}
      </div></fieldset>
      <div class="field"><label for="${esc(fieldId("notes"))}">Notas de la unidad</label>
        <textarea id="${esc(fieldId("notes"))}" name="unit_notes" maxlength="2000">${esc(unit.notes)}</textarea></div>
      <button class="button danger" type="button" data-remove-unit="${esc(unit.id)}">Eliminar esta unidad</button>
    </div>
  </details>`;
}

function renderPackageModal() {
  return renderModalFrame(
    "Nueva producción",
    "Luego eliges el material que vas a llevar.",
    `
      <div class="form-stack">
        <div class="field">
          <label for="p-name">Nombre</label>
          <input id="p-name" name="name" required maxlength="120" placeholder="Ej. Boda campestre" />
        </div>
        <div class="split">
          <div class="field">
            <label for="p-client">Cliente</label>
            <input id="p-client" name="client" maxlength="120" />
          </div>
          <div class="field">
            <label for="p-date">Fecha</label>
            <input id="p-date" name="date" type="date" />
          </div>
        </div>
        <div class="field">
          <label for="p-notes">Notas</label>
          <textarea id="p-notes" name="notes" maxlength="2000" placeholder="Lugar, responsable, necesidades especiales..."></textarea>
        </div>
        <button class="button primary" type="submit">Crear y elegir material</button>
      </div>
    `,
    "data-package-form",
  );
}

function renderPackageItemsModal() {
  const pkg = getPackage();
  if (!pkg) return "";
  const selected = new Set(pkg.selectedUnits);
  const suggestedBags = [...new Set(state.inventory.flatMap((item) => item.units.map((unit) => unit.location))
    .concat(state.packages.flatMap((entry) => Object.values(entry.bags))).filter(Boolean))];

  return renderModalFrame(
    "Material de la producción",
    esc(pkg.name),
    `
      <div class="picker-filters">
        <input type="search" class="pick-search" data-pick-search placeholder="Buscar nombre, serial o ubicación" />
        <select data-pick-category aria-label="Filtrar material por categoría"><option value="todos">Todas las categorías</option>
          ${listedCategories().map((category) => `<option value="${esc(category.id)}">${esc(category.label)}</option>`).join("")}
        </select>
        <select data-pick-bag aria-label="Filtrar material por maleta">${bagOptions(state.inventory.flatMap((item) => item.units.map((unit) => pkg.bags[unit.id] ?? unit.location)))}</select>
        <p class="small" data-pick-count>${selected.size} unidades seleccionadas</p>
      </div>
      <datalist id="bag-suggestions">${suggestedBags.map((bag) => `<option value="${esc(bag)}"></option>`).join("")}</datalist>
      <div class="selector-list">
        ${
          state.inventory.length
            ? state.inventory
                .map((item) => {
                  const pending = pkg.pendingUnits[item.id];
                  return `<details class="pick-group" data-pick-group data-pick-item="${esc(item.id)}" data-pick-category-id="${esc(item.category)}"
                    ${item.quantity === 1 || pending || item.units.some((unit) => selected.has(unit.id)) ? "open" : ""}>
                    <summary><span><strong>${esc(item.name)}${qty(item)}</strong>
                      <span class="small">${esc(categoryById(item.category).label)} · ${item.units.filter((unit) => unitStatus(unit, item, pkg.id) === "disponible").length} disponibles</span>
                    </span><span class="tag" data-group-count>${item.units.filter((unit) => selected.has(unit.id)).length} elegidas</span></summary>
                    ${pending ? `<p class="notice warning">Pendiente de identificar: ${pending.quantity} unidades.
                      ${pending.salida ? "Selecciona exactamente esa cantidad para conservar el registro de salida y regreso." : "Selecciona las unidades que corresponden a esta producción."}</p>` : ""}
                    ${item.units.map((unit) => {
                      const status = unitStatus(unit, item, pkg.id);
                      const blocked = status !== "disponible" && !selected.has(unit.id);
                      const search = [item.name, categoryById(item.category).label, unit.label, unit.serial, unit.location].join(" ").toLowerCase();
                      const bag = pkg.bags[unit.id] ?? unit.location;
                      return `<div class="pick-unit" data-pick-text="${esc(search)}">
                        <label class="selectable ${blocked ? "is-blocked" : ""}">
                        <input type="checkbox" name="selectedUnits" value="${esc(unit.id)}" ${selected.has(unit.id) ? "checked" : ""} ${blocked ? "disabled" : ""} />
                        <span><strong>${esc(unitName(unit))}</strong><span class="small">${esc(unit.location || "Sin ubicación")} · ${esc(unit.condition)}</span></span>
                        <span class="tag ${statusClass[status]}">${statusLabels[status]}</span>
                        </label>
                        <div class="field pick-bag-field" ${selected.has(unit.id) ? "" : "hidden"}>
                          <label for="bag-${esc(unit.id)}">Maleta para esta producción</label>
                          <input id="bag-${esc(unit.id)}" name="bag-${esc(unit.id)}" data-unit-bag maxlength="120" list="bag-suggestions" placeholder="Ej. Maleta 1" value="${esc(bag)}" ${blocked ? "disabled" : ""} />
                        </div>
                      </div>`;
                    }).join("")}
                  </details>`;
                })
                .join("")
            : `<div class="empty small-empty">Agrega material al inventario primero.</div>`
        }
      </div>
      <p class="empty small-empty" data-pick-empty hidden>No hay material con esos filtros.</p>
      <div class="modal-actions">
        <button class="button primary" type="submit">Guardar material</button>
      </div>
    `,
    "data-package-items-form",
  );
}

// ---------- Events (delegated once, so re-rendering never loses listeners) ----------

const clickActions = [
  ["data-copy-feedback", () => copyFeedback()],
  ["data-add-unit", () => resizeUnitEditors(document.querySelectorAll("[data-unit-id]").length + 1)],
  ["data-remove-unit", (el) => removeUnitEditor(el.dataset.removeUnit)],
  ["data-view", (el) => setView(el.dataset.view)],
  ["data-reload", () => location.reload()],
  ["data-open-modal", (el) => openModal({ type: el.dataset.openModal, category: state.ui.category })],
  ["data-category-jump", (el) => ((state.ui.category = el.dataset.categoryJump), (state.ui.statusFilter = "todos"), setView("inventory"))],
  ["data-status-jump", (el) => ((state.ui.statusFilter = el.dataset.statusJump), (state.ui.category = "todos"), setView("inventory"))],
  ["data-add-category", () => saveCategory()],
  ["data-rename-category", () => saveCategory(state.categories.find((c) => c.id === state.ui.category))],
  ["data-delete-category", () => deleteCategory(state.ui.category)],
  ["data-edit-item", (el) => openModal({ type: "item", itemId: el.dataset.editItem })],
  ["data-delete-item", (el) => deleteInventoryItem(el.dataset.deleteItem)],
  ["data-return-loan", (el) => returnLoan(el.dataset.returnLoan)],
  ["data-select-package", (el) => ((state.ui.packageId = el.dataset.selectPackage), (state.ui.packageBagFilter = "todos"), setView("packages"))],
  ["data-check-mode", (el) => ((state.ui.checklistMode = el.dataset.checkMode), render())],
  ["data-duplicate-package", (el) => duplicatePackage(el.dataset.duplicatePackage)],
  ["data-delete-package", (el) => deletePackage(el.dataset.deletePackage)],
  ["data-finish-package", (el) => finishPackage(el.dataset.finishPackage)],
  ["data-export", () => exportBackup()],
  ["data-install", () => installPrompt?.prompt()],
  // Last: the backdrop wraps every modal button, so it must not shadow them.
  ["data-close-modal", (el, event) => (event.target === el || el.tagName === "BUTTON") && closeModal()],
];

document.addEventListener("click", (event) => {
  for (const [attr, action] of clickActions) {
    const el = event.target.closest(`[${attr}]`);
    if (el) return action(el, event);
  }
});

document.addEventListener("input", (event) => {
  const el = event.target;
  if (el.closest("[data-feedback-form]")) {
    state.ui.feedbackDraft[el.name] = el.value;
    document.querySelector("[data-feedback-preview]").hidden = true;
    document.querySelector("[data-feedback-mail]").removeAttribute("href");
  }
  if (el.matches("[data-search]")) {
    state.ui.search = el.value;
    refreshRows();
  }
  if (el.matches("[data-pick-search]")) {
    filterPicker();
  }
  if (el.matches("[data-unit-bag]")) refreshPickerBagOptions();
  if (el.matches("#f-accessories")) refreshInventoryAccessoryChecks();
  if (el.matches("[data-unit-id] [name=serial], [data-unit-id] [name=label]")) {
    const editor = el.closest("[data-unit-id]");
    editor.querySelector("[data-unit-title]").textContent = editor.querySelector("[name=serial]").value || editor.querySelector("[name=label]").value || "Sin identificador";
    refreshInventoryAccessoryChecks();
  }
});

document.addEventListener("change", (event) => {
  const el = event.target;
  if (el.matches("[data-category-filter]")) (state.ui.category = el.value), render();
  if (el.matches("[data-inventory-accessory]")) captureInventoryAccessoryChecks();
  if (el.matches("[data-status-filter]")) (state.ui.statusFilter = el.value), refreshRows();
  if (el.matches("[data-condition-filter]")) (state.ui.conditionFilter = el.value), refreshRows();
  if (el.matches("[data-unit-count]")) resizeUnitEditors(Number(el.value));
  if (el.matches("[data-pick-category]")) filterPicker();
  if (el.matches("[data-pick-bag]")) filterPicker();
  if (el.matches("[data-package-bag]")) (state.ui.packageBagFilter = el.value), render();
  if (el.matches("[name=selectedUnits]")) {
    el.closest(".pick-unit").querySelector(".pick-bag-field").hidden = !el.checked;
    updatePickerCounts();
  }
  if (el.matches("[data-check-accessory]")) updateAccessoryCheck(el.dataset.unit, el.dataset.checkAccessory, el.checked);
  if (el.matches("[data-check-item]")) updateCheck(el.dataset.checkItem, el.checked);
  if (el.matches("[data-import]")) importBackup(el);
});

document.addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.target;
  if (form.matches("[data-item-form]")) saveItemFromForm(form, event.submitter?.value === "again");
  if (form.matches("[data-package-form]")) savePackageFromForm(form);
  if (form.matches("[data-package-items-form]")) savePackageItemsFromForm(form);
  if (form.matches("[data-feedback-form]")) prepareFeedback(form);
});

// Press and hold an inventory row (finger or mouse) to preview its details; release to hide.
const peek = Object.assign(document.createElement("div"), { className: "peek card", hidden: true });
document.body.append(peek);
let peekTimer = null;

document.addEventListener("pointerdown", (event) => {
  const row = event.target.closest("[data-peek-item]");
  if (!row || event.button > 0 || event.target.closest("button")) return;
  peekTimer = setTimeout(() => {
    const item = inventoryById(row.dataset.peekItem);
    if (item) (peek.innerHTML = renderPeek(item)), (peek.hidden = false);
  }, 400);
});
["pointerup", "pointercancel", "scroll"].forEach((type) =>
  document.addEventListener(type, () => (clearTimeout(peekTimer), (peek.hidden = true)), true),
);
// Otherwise a long press opens the phone's context menu instead of the preview.
document.addEventListener("contextmenu", (event) => event.target.closest("[data-peek-item]") && event.preventDefault());

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && modal) closeModal();
});

function refreshRows() {
  const list = document.querySelector("[data-rows]");
  if (list) list.innerHTML = renderInventoryRows();
}

function filterPicker() {
  const query = document.querySelector("[data-pick-search]").value.trim().toLowerCase();
  const category = document.querySelector("[data-pick-category]").value;
  const bag = document.querySelector("[data-pick-bag]").value;
  let visible = 0;
  document.querySelectorAll("[data-pick-group]").forEach((group) => {
    let matches = 0;
    group.querySelectorAll("[data-pick-text]").forEach((row) => {
      const location = row.querySelector("[data-unit-bag]").value;
      row.hidden = !(row.dataset.pickText + " " + location.toLowerCase()).includes(query) ||
        (bag !== "todos" && bagKey(location) !== bag);
      if (!row.hidden) matches++;
    });
    group.hidden = !matches || (category !== "todos" && group.dataset.pickCategoryId !== category);
    if (!group.hidden) {
      visible++;
      if (query) group.open = true;
    }
  });
  document.querySelector("[data-pick-empty]").hidden = visible > 0;
}

function refreshPickerBagOptions() {
  const select = document.querySelector("[data-pick-bag]");
  const current = select.value;
  const values = [...document.querySelectorAll("[data-unit-bag]")].map((input) => bagName(input.value));
  select.innerHTML = bagOptions(values, current);
  if (current !== "todos" && ![...select.options].some((option) => option.value === current)) select.value = "todos";
  filterPicker();
}

function updatePickerCounts() {
  document.querySelector("[data-pick-count]").textContent = `${document.querySelectorAll("[name=selectedUnits]:checked").length} unidades seleccionadas`;
  document.querySelectorAll("[data-pick-group]").forEach((group) => {
    group.querySelector("[data-group-count]").textContent = `${group.querySelectorAll("input:checked").length} elegidas`;
  });
}

function unitReferences(id) {
  const itemId = unitById(id)?.item.id;
  return state.packages.filter((pkg) => pkg.selectedUnits.includes(id) || pkg.pendingUnits[itemId]);
}

function removeUnitEditor(id) {
  const editor = [...document.querySelectorAll("[data-unit-id]")].find((row) => row.dataset.unitId === id);
  const count = document.querySelectorAll("[data-unit-id]").length;
  if (!editor || count <= 1) return showToast("El producto debe tener al menos una unidad.", "danger");
  if (unitReferences(id).length) return showToast("Esta unidad está vinculada a una producción. Conserva sus datos para mantener el historial.", "danger");
  if (!confirm("¿Eliminar esta unidad del producto?")) return;
  editor.remove();
  document.querySelector("[data-unit-count]").value = count - 1;
  refreshInventoryAccessoryChecks();
}

function resizeUnitEditors(count) {
  const list = document.querySelector("[data-unit-editors]");
  const editors = [...list.children];
  const input = document.querySelector("[data-unit-count]");
  if (!Number.isInteger(count) || count < 1 || count > 9999) {
    input.value = editors.length;
    return showToast("La cantidad debe estar entre 1 y 9999.", "danger");
  }
  if (count < editors.length) {
    const removed = editors.slice(count);
    if (removed.some((editor) => unitReferences(editor.dataset.unitId).length)) {
      input.value = editors.length;
      return showToast("No puedes eliminar unidades vinculadas a producciones. Conserva sus datos para mantener el historial.", "danger");
    }
    if (!confirm(`¿Eliminar las últimas ${removed.length} unidades y sus datos?`)) {
      input.value = editors.length;
      return;
    }
    removed.forEach((editor) => editor.remove());
  } else {
    const labels = new Set(editors.map((editor) => editor.querySelector("[name=label]").value.toLowerCase()));
    let number = 1;
    for (let i = editors.length; i < count; i++) {
      while (labels.has(`unidad ${number}`)) number++;
      const unit = newUnit(number++);
      labels.add(unit.label.toLowerCase());
      list.insertAdjacentHTML("beforeend", renderUnitEditor(unit, i, count <= 5));
    }
  }
  if (count <= 5) [...list.children].forEach((editor) => (editor.open = true));
  input.value = count;
  refreshInventoryAccessoryChecks();
}

function setView(view) {
  if (view === "feedback" && state.ui.view !== "feedback") {
    state.ui.feedbackFrom = ({ dashboard: "Panel", inventory: "Inventario", packages: "Producciones", backup: "Respaldo" })[state.ui.view] || "FotoStock";
  }
  state.ui.view = view;
  modal = null;
  render();
  window.scrollTo(0, 0);
}

function openModal(next) {
  modal = next;
  render();
  document.querySelector(".modal input:not([type=checkbox])")?.focus();
}

function closeModal() {
  modal = null;
  render();
}

// ---------- Actions ----------

function prepareFeedback(form) {
  const data = Object.fromEntries(new FormData(form));
  const message = data.message.trim();
  if (!message) return showToast("Escribe una descripción para preparar el reporte.", "danger");
  const type = ["Error", "Sugerencia", "Comentario"].includes(data.type) ? data.type : "Comentario";
  const subject = `[FotoStock] ${type}`;
  const body = [
    `Tipo: ${type}`, `Nombre: ${data.name.trim() || "Sin indicar"}`, "", "Descripción:", message, "",
    "Datos de la app:", `Versión: ${APP_VERSION}`, `Sección: ${state.ui.feedbackFrom}`,
    `Sitio: ${location.origin}${location.pathname}`, `Fecha: ${new Date().toISOString()}`,
    `Navegador: ${navigator.userAgent}`, `Idioma: ${navigator.language}`, `Pantalla: ${innerWidth} × ${innerHeight}`,
  ].join("\n");
  document.querySelector("[data-feedback-text]").value = `Para: ${FEEDBACK_EMAIL}\nAsunto: ${subject}\n\n${body}`;
  document.querySelector("[data-feedback-mail]").href = `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  const preview = document.querySelector("[data-feedback-preview]");
  preview.hidden = false;
  preview.scrollIntoView({ block: "start", behavior: "smooth" });
}

async function copyFeedback() {
  const field = document.querySelector("[data-feedback-text]");
  if (!field?.value) return;
  try {
    await navigator.clipboard.writeText(field.value);
    showToast("Reporte copiado. Pégalo en tu correo para enviarlo.");
  } catch {
    field.focus();
    field.select();
    showToast("El texto quedó seleccionado. Usa Copiar para llevarlo a tu correo.");
  }
}

async function saveItemFromForm(form, again) {
  refreshInventoryAccessoryChecks();
  const data = Object.fromEntries(new FormData(form));
  const id = form.dataset.id;
  const existing = inventoryById(id);
  const units = [...form.querySelectorAll("[data-unit-id]")].map((editor, i) => {
    const value = (name) => editor.querySelector(`[name=${name}]`).value.trim();
    const previous = existing?.units.find((unit) => unit.id === editor.dataset.unitId);
    const unit = {
      id: editor.dataset.unitId,
      label: value("label") || `Unidad ${i + 1}`,
      serial: value("serial"), location: value("location"), status: value("status"), condition: value("condition"),
      loan_to: value("loan_to"), loan_since: value("loan_to") ? value("loan_since") || today() : "",
      notes: value("unit_notes"),
      accessoryChecks: Object.fromEntries(modal.accessoryDraft.accessories.filter((accessory) =>
        modal.accessoryDraft.checks[editor.dataset.unitId]?.[accessory.id] === true).map((accessory) => [accessory.id, true])),
    };
    // Saving another unit must not silently clear migration reminders in collapsed editors.
    unit.needs_review = previous?.needs_review === true && !editor.open;
    return unit;
  });
  const payload = {
    name: data.name.trim(),
    // Empty when the item sits in "Sin categoría" and the user didn't pick a new one.
    category: data.category || UNCATEGORIZED.id,
    description: data.description.trim(),
    accessories: modal.accessoryDraft.accessories.map((accessory) => ({ ...accessory })),
    quantity: units.length,
    units,
    notes: form.querySelector("#f-notes").value.trim(),
    updated_at: new Date().toISOString(),
  };

  if (!payload.name) return showToast("El nombre es obligatorio.", "danger");
  if (existing?.units.some((unit) => !units.some((entry) => entry.id === unit.id) && unitReferences(unit.id).length)) {
    return showToast("No puedes eliminar unidades vinculadas a producciones.", "danger");
  }
  const serials = new Set();
  const names = new Set();
  for (const unit of units) {
    const serial = unit.serial.toLowerCase();
    const duplicate = serial && state.inventory.find((item) => item.id !== id && item.units.some((entry) => entry.serial.toLowerCase() === serial));
    if (serial && (serials.has(serial) || duplicate)) return showToast(`El serial ${unit.serial} ya está registrado${duplicate ? ` en "${duplicate.name}"` : " en este producto"}.`, "danger");
    if (serial) serials.add(serial);
    const name = unitName(unit).toLowerCase();
    if (names.has(name)) return showToast("Cada unidad debe tener un serial o identificador diferente dentro del producto.", "danger");
    names.add(name);
    const old = existing?.units.find((entry) => entry.id === unit.id);
    if (openPackages().some((pkg) => pkg.selectedUnits.includes(unit.id) || pkg.pendingUnits[id]) &&
        ((unit.loan_to && unit.loan_to !== old?.loan_to) || (unit.status !== "disponible" && unit.status !== old?.status))) {
      return showToast(`Retira ${unitName(unit)} de su producción antes de prestarla o cambiar su disponibilidad.`, "danger");
    }
  }

  if (id) {
    state.inventory = state.inventory.map((item) => (item.id === id ? { ...item, ...payload } : item));
  } else {
    state.inventory.unshift({ id: uid(), created_at: payload.updated_at, ...payload });
  }
  modal = again ? { type: "item", category: payload.category } : null;
  if (await commit(id ? "Material actualizado." : `"${payload.name}" guardado.`)) {
    if (again) document.querySelector("#f-name")?.focus();
  }
}

async function saveCategory(existing) {
  const label = prompt(existing ? "Nuevo nombre de la categoría" : "Nombre de la nueva categoría", existing?.label || "")?.trim().slice(0, 40);
  if (!label || label === existing?.label) return;
  const clash = allCategories().find((c) => c !== existing && c.label.toLowerCase() === label.toLowerCase());
  if (clash) return showToast(`Ya existe la categoría "${clash.label}".`, "danger");
  if (existing) existing.label = label;
  else state.categories.push({ id: (state.ui.category = uid()), label });
  await commit(existing ? "Categoría renombrada." : `Categoría "${label}" creada.`);
}

async function deleteCategory(id) {
  const category = allCategories().find((c) => c.id === id);
  if (!category) return;
  const items = state.inventory.filter((item) => item.category === id);
  const warning = items.length ? `\n\n${items.length} equipos quedarán en "${UNCATEGORIZED.label}".` : "";
  if (!confirm(`¿Borrar la categoría "${category.label}"?${warning}`)) return;
  items.forEach((item) => (item.category = UNCATEGORIZED.id));
  if (state.categories.includes(category)) state.categories = state.categories.filter((c) => c !== category);
  else state.hiddenCategories.push(id);
  state.ui.category = "todos";
  await commit("Categoría borrada.");
}

async function deleteInventoryItem(id) {
  const item = inventoryById(id);
  if (!item) return;
  const inUse = openPackages().filter((pkg) => pkg.items.includes(id));
  const warning = inUse.length ? `\n\nEstá en: ${inUse.map((pkg) => pkg.name).join(", ")}.` : "";
  if (!confirm(`¿Eliminar "${item.name}"? Esta acción no se puede deshacer.${warning}`)) return;

  state.inventory = state.inventory.filter((entry) => entry.id !== id);
  const deletedUnits = new Set(item.units.map((unit) => unit.id));
  state.packages.forEach((pkg) => {
    pkg.items = pkg.items.filter((itemId) => itemId !== id);
    pkg.selectedUnits = pkg.selectedUnits.filter((unitId) => !deletedUnits.has(unitId));
    delete pkg.pendingUnits[id];
    for (const unitId of deletedUnits) {
      delete pkg.checklist.salida[unitId];
      delete pkg.checklist.regreso[unitId];
      delete pkg.bags[unitId];
      delete pkg.accessories[unitId];
      delete pkg.accessoryChecks.salida[unitId];
      delete pkg.accessoryChecks.regreso[unitId];
    }
  });
  await commit("Material eliminado.");
}

async function returnLoan(id) {
  const entry = unitById(id);
  if (!entry) return;
  Object.assign(entry.unit, { loan_to: "", loan_since: "" });
  entry.item.updated_at = new Date().toISOString();
  await commit(`"${entry.item.name} · ${unitName(entry.unit)}" marcado como devuelto.`);
}

async function savePackageFromForm(form) {
  const data = Object.fromEntries(new FormData(form));
  if (!data.name.trim()) return showToast("El nombre es obligatorio.", "danger");
  const pkg = {
    id: uid(),
    name: data.name.trim(),
    client: data.client.trim(),
    date: data.date,
    notes: data.notes.trim(),
    items: [],
    selectedUnits: [],
    pendingUnits: {},
    bags: {},
    accessories: {},
    accessoryChecks: { salida: {}, regreso: {} },
    checklist: { salida: {}, regreso: {} },
    closed_at: null,
    created_at: new Date().toISOString(),
  };
  state.packages.unshift(pkg);
  state.ui.packageId = pkg.id;
  state.ui.view = "packages";
  state.ui.checklistMode = "salida";
  state.ui.packageBagFilter = "todos";
  modal = { type: "package-items" };
  await commit("Producción creada.");
}

async function savePackageItemsFromForm(form) {
  const pkg = getPackage();
  if (!pkg || pkg.closed_at) return;
  const data = new FormData(form);
  const selected = [...new Set(data.getAll("selectedUnits"))].filter((id) => unitById(id));
  for (const id of selected) {
    const { unit, item } = unitById(id);
    if (!pkg.selectedUnits.includes(id) && unitStatus(unit, item, pkg.id) !== "disponible") {
      return showToast(`${unitName(unit)} no está disponible para esta producción.`, "danger");
    }
  }
  // Do not discard a unit's departure/return history when editing the packing list.
  if (pkg.selectedUnits.some((id) => pkg.checklist.salida[id] && !selected.includes(id))) {
    return showToast("Conserva las unidades que ya tienen salida registrada. Desmarca su salida primero si fue un error.", "danger");
  }
  for (const [itemId, pending] of Object.entries(pkg.pendingUnits)) {
    const item = inventoryById(itemId);
    const chosen = selected.filter((id) => item.units.some((unit) => unit.id === id));
    if (pending.salida && chosen.length !== pending.quantity) {
      return showToast(`Identifica ${pending.quantity} ${pending.quantity === 1 ? "unidad" : "unidades"} de ${item.name} para conservar su salida registrada.`, "danger");
    }
  }
  const keep = (checks) => Object.fromEntries(Object.entries(checks).filter(([id]) => selected.includes(id)));
  const checklist = { salida: keep(pkg.checklist.salida), regreso: keep(pkg.checklist.regreso) };
  for (const [itemId, pending] of Object.entries(pkg.pendingUnits)) {
    for (const id of selected.filter((id) => inventoryById(itemId).units.some((unit) => unit.id === id))) {
      if (pending.salida) checklist.salida[id] = true;
      if (pending.salida && pending.regreso) checklist.regreso[id] = true;
    }
  }
  pkg.selectedUnits = selected;
  pkg.pendingUnits = {};
  pkg.checklist = checklist;
  pkg.bags = Object.fromEntries(selected.map((id) => [id, bagName(data.get(`bag-${id}`))]));
  pkg.accessories = Object.fromEntries(selected.map((id) => [id, pkg.accessories[id] || unitById(id).item.accessories.map((accessory) => ({ ...accessory }))]));
  pkg.accessoryChecks = {
    salida: Object.fromEntries(selected.map((id) => [id, pkg.accessoryChecks.salida[id] || {}])),
    regreso: Object.fromEntries(selected.map((id) => [id, pkg.accessoryChecks.regreso[id] || {}])),
  };
  state.ui.packageBagFilter = "todos";
  syncPackageItems(pkg);
  modal = null;
  await commit("Material actualizado.");
}

async function updateCheck(itemId, checked) {
  const pkg = getPackage();
  if (!pkg || pkg.closed_at || !pkg.selectedUnits.includes(itemId)) return;
  const mode = state.ui.checklistMode;
  if (mode === "regreso" && !pkg.checklist.salida[itemId]) return;
  if (checked) pkg.checklist[mode][itemId] = true;
  else delete pkg.checklist[mode][itemId];
  // Unchecking salida means it never left, so it can't be pending on regreso.
  if (mode === "salida" && !checked) {
    delete pkg.checklist.regreso[itemId];
    delete pkg.accessoryChecks.salida[itemId];
    delete pkg.accessoryChecks.regreso[itemId];
  }
  await commit();
}

async function updateAccessoryCheck(unitId, accessoryId, checked) {
  const pkg = getPackage();
  const mode = state.ui.checklistMode;
  if (!pkg || pkg.closed_at || !pkg.selectedUnits.includes(unitId) || !pkg.checklist.salida[unitId] ||
      !pkg.accessories[unitId]?.some((accessory) => accessory.id === accessoryId) ||
      (mode === "regreso" && !pkg.accessoryChecks.salida[unitId]?.[accessoryId])) return;
  pkg.accessoryChecks[mode][unitId] ||= {};
  if (checked) pkg.accessoryChecks[mode][unitId][accessoryId] = true;
  else delete pkg.accessoryChecks[mode][unitId][accessoryId];
  if (mode === "salida" && !checked && pkg.accessoryChecks.regreso[unitId]) delete pkg.accessoryChecks.regreso[unitId][accessoryId];
  await commit();
}

async function finishPackage(id) {
  const pkg = state.packages.find((entry) => entry.id === id);
  if (!pkg || pkg.closed_at) return;
  if (Object.keys(pkg.pendingUnits).length) return showToast("Identifica las unidades pendientes en Elegir material antes de finalizar.", "danger");
  const missing = checklistItems(pkg, "regreso").filter((itemId) => !pkg.checklist.regreso[itemId]);
  const names = missing
    .map((unitId) => unitById(unitId))
    .filter(Boolean)
    .map(({ item, unit }) => `${item.name} · ${unitName(unit)}`);
  const accessoriesMissing = missingAccessories(pkg);
  const accessoryNames = accessoriesMissing.map(({ unitId, name }) => {
    const { item, unit } = unitById(unitId);
    return `${item.name} · ${unitName(unit)}: ${name}`;
  });
  let message = names.length
    ? `Faltan por regresar ${names.length} equipos:\n\n- ${names.join("\n- ")}\n\nQuedarán marcados como "Extraviado" para que los busques. ¿Finalizar?`
    : "¿Finalizar la producción? El material quedará disponible otra vez.";
  if (accessoryNames.length) message = `Accesorios pendientes de regreso:\n\n- ${accessoryNames.join("\n- ")}\n\n${message}`;
  if (!confirm(message)) return;

  const now = new Date().toISOString();
  missing.forEach((unitId) => {
    const entry = unitById(unitId);
    if (entry) {
      entry.unit.status = "perdido";
      entry.item.updated_at = now;
    }
  });
  pkg.closed_at = now;
  await commit(names.length ? `Producción finalizada. ${names.length} ${names.length === 1 ? "unidad" : "unidades"} por revisar.` :
    accessoryNames.length ? `Producción finalizada. ${accessoryNames.length} accesorios pendientes de regreso.` : "Producción finalizada. Todo regresó.");
}

async function duplicatePackage(id) {
  const source = state.packages.find((entry) => entry.id === id);
  if (!source) return;
  const copy = {
    ...source,
    id: uid(),
    name: `${source.name} (copia)`,
    date: "",
    items: [],
    selectedUnits: source.selectedUnits.filter((id) => {
      const entry = unitById(id);
      return entry && unitStatus(entry.unit, entry.item) === "disponible";
    }),
    pendingUnits: {},
    bags: {},
    accessories: {},
    accessoryChecks: { salida: {}, regreso: {} },
    checklist: { salida: {}, regreso: {} },
    closed_at: null,
    created_at: new Date().toISOString(),
  };
  copy.bags = Object.fromEntries(copy.selectedUnits.map((unitId) => [unitId, source.bags[unitId] || ""]));
  copy.accessories = Object.fromEntries(copy.selectedUnits.map((unitId) => [unitId, unitById(unitId).item.accessories.map((accessory) => ({ ...accessory }))]));
  // Old lists describe quantities only: the copy must also ask which units to take.
  for (const [itemId, pending] of Object.entries(source.pendingUnits)) {
    if (inventoryById(itemId)) copy.pendingUnits[itemId] = { quantity: pending.quantity, salida: false, regreso: false };
  }
  syncPackageItems(copy);
  state.packages.unshift(copy);
  state.ui.packageId = copy.id;
  state.ui.checklistMode = "salida";
  state.ui.packageBagFilter = "todos";
  await commit("Producción duplicada con las unidades disponibles. Revisa el material antes de la salida.");
}

async function deletePackage(id) {
  const pkg = state.packages.find((entry) => entry.id === id);
  if (!pkg || !confirm(`¿Eliminar la producción "${pkg.name}"? El material no se borra.`)) return;
  state.packages = state.packages.filter((entry) => entry.id !== id);
  state.ui.packageId = null;
  state.ui.packageBagFilter = "todos";
  await commit("Producción eliminada.");
}

async function exportBackup() {
  const stamp = today();
  const json = JSON.stringify(
    { app: "fotostock", version: 2, exportedAt: new Date().toISOString(), inventory: state.inventory,
      packages: state.packages,
      categories: state.categories,
      hiddenCategories: state.hiddenCategories,
    },
    null,
    2,
  );
  const file = new File([json], `fotostock-respaldo-${stamp}.json`, { type: "application/json" });

  let shared = false;
  // On phones the share sheet lets the user drop the file straight into Drive/iCloud/WhatsApp.
  if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: "Respaldo FotoStock" });
      shared = true;
    } catch (error) {
      if (error?.name === "AbortError") return;
    }
  }

  try {
    if (!shared) {
      const url = URL.createObjectURL(file);
      const link = Object.assign(document.createElement("a"), { href: url, download: file.name });
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  } catch (error) {
    if (error?.name !== "AbortError") showToast(`No se pudo exportar: ${error?.message || error}`, "danger");
    return;
  }

  state.meta.lastBackupAt = new Date().toISOString();
  await commit("Respaldo exportado. Guárdalo fuera del teléfono.", { touch: false });
}

async function importBackup(input) {
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  if (file.size > 10 * 1024 * 1024) return showToast("El archivo es demasiado grande para ser un respaldo.", "danger");

  let raw;
  try {
    raw = JSON.parse(await file.text());
  } catch {
    return showToast("El archivo no es un JSON válido.", "danger");
  }
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.inventory)) {
    return showToast("Este archivo no es un respaldo de FotoStock.", "danger");
  }

  const data = normalizeData({ ...raw, meta: state.meta });
  const skipped = raw.inventory.length - data.inventory.length;
  const summary = `El respaldo tiene ${data.inventory.length} equipos y ${data.packages.length} producciones${
    skipped ? ` (${skipped} registros inválidos se omitirán)` : ""
  }.`;
  const current = state.inventory.length ? `\n\nEsto REEMPLAZA los ${state.inventory.length} equipos actuales.` : "";
  if (!confirm(`${summary}${current}\n\n¿Importar?`)) return;

  state.inventory = data.inventory;
  state.packages = data.packages;
  state.categories = data.categories;
  state.hiddenCategories = data.hiddenCategories;
  state.ui.packageId = null;
  state.ui.packageBagFilter = "todos";
  await commit("Respaldo importado.");
}

// ---------- Helpers ----------

function showToast(message, type = "") {
  clearTimeout(toastTimer);
  document.querySelector(".toast")?.remove();
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.setAttribute("role", "status");
  toast.textContent = message;
  document.body.appendChild(toast);
  toastTimer = setTimeout(() => toast.remove(), type === "danger" ? 5000 : 2800);
}

function icon(name) {
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`;
}

function uid() {
  return crypto.randomUUID();
}

function today() {
  return new Date().toLocaleDateString("en-CA");
}

function formatDate(value) {
  const date = new Date(value.length === 10 ? `${value}T00:00` : value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString("es-CO", { day: "numeric", month: "short", year: "numeric" });
}

function daysAgo(isoDay) {
  const days = Math.floor((Date.now() - Date.parse(`${isoDay}T00:00`)) / 864e5);
  if (days <= 0) return "desde hoy";
  if (days === 1) return "desde ayer";
  return `hace ${days} días`;
}

function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
