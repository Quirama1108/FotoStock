// Integration coverage for individual units, reservations and old/new backups.
import assert from "node:assert/strict";
import { readFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { startServer } from "./server.mjs";

const server = await startServer();
const browser = await chromium.launch({ channel: "chrome" });
const desktop = Boolean(process.env.DESKTOP);
const context = await browser.newContext({
  viewport: desktop ? { width: 1366, height: 900 } : { width: 390, height: 844 },
  isMobile: !desktop, hasTouch: !desktop, acceptDownloads: true,
});
const page = await context.newPage();
page.setDefaultTimeout(7000);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("console", (msg) => msg.type() === "error" && errors.push(msg.text()));
const answers = [];
page.on("dialog", (dialog) => {
  const answer = answers.length ? answers.shift() : true;
  return answer === false ? dialog.dismiss() : dialog.accept(typeof answer === "string" ? answer : undefined);
});
const nav = (label) => page.locator(".nav-button", { hasText: label }).click();
const toast = (text) => page.locator(".toast", { hasText: text }).waitFor();
const shot = async (name) => {
  if (!process.env.SHOTS) return;
  await mkdir(process.env.SHOTS, { recursive: true });
  await page.screenshot({ path: join(process.env.SHOTS, `units-${name}.png`), fullPage: true });
};
const noOverflow = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
const data = () => page.evaluate(() => new Promise((resolve, reject) => {
  const open = indexedDB.open("fotostock", 1);
  open.onsuccess = () => {
    const db = open.result;
    const request = db.transaction("kv").objectStore("kv").get("data");
    request.onsuccess = () => { resolve(request.result); db.close(); };
    request.onerror = () => reject(request.error);
  };
  open.onerror = () => reject(open.error);
}));
const group = (name) => page.locator("[data-pick-group]", { hasText: name });
const choose = (serial) => page.locator(".selectable", { has: page.locator("strong", { hasText: new RegExp(`^${serial}$`) }) }).locator("input");
const bagInput = (serial) => choose(serial).locator("../..").locator("[data-unit-bag]");
const accessory = (serial, name) => page.locator(".production-unit", { has: page.locator(".check-row", { hasText: serial }) })
  .locator(".accessory-row", { hasText: name }).locator("input");
const inventoryAccessory = (index, name) => page.locator(".inventory-accessory-group").nth(index)
  .locator(".accessory-row", { hasText: name }).locator("input");
async function production(name) {
  await nav("Producciones");
  await page.getByRole("button", { name: "+ Nueva producción" }).click();
  await page.locator("[data-package-form] [name=name]").fill(name);
  await page.getByRole("button", { name: "Crear y elegir material" }).click();
  await page.locator("[data-pick-category]").waitFor();
}
async function importData(raw) {
  await nav("Respaldo");
  await page.locator("[data-import]").setInputFiles({ name: "respaldo.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(raw)) });
  await toast("Respaldo importado");
}
async function step(name, fn) {
  await fn();
  console.log(`ok   ${name}`);
}

try {
  await page.goto(`http://localhost:${server.address().port}/`);
  await step("registra 3 unidades con seriales, ubicaciones y condiciones propios", async () => {
    await page.getByRole("button", { name: "+ Material", exact: true }).click();
    await page.locator("#f-name").fill("SanDisk 64 GB");
    await page.locator("#f-category").selectOption("memorias");
    await page.locator(".accessories-editor summary").click();
    await page.locator("#f-accessories").fill("Estuche\nAdaptador\nestuche");
    await inventoryAccessory(0, "Estuche").check();
    await page.locator("#f-quantity").fill("3");
    await page.locator("#f-quantity").blur();
    assert.equal(await page.locator("[data-unit-id][open]").count(), 3);
    assert.equal(await inventoryAccessory(0, "Estuche").isChecked(), true);
    assert.equal(await inventoryAccessory(1, "Estuche").isChecked(), false);
    for (let i = 0; i < 3; i++) {
      const editor = page.locator("[data-unit-id]").nth(i);
      if (!(await editor.evaluate((el) => el.open))) await editor.locator("summary").click();
      await editor.locator("[name=serial]").fill(`SD-${i + 1}`);
      await editor.locator("[name=location]").fill(i < 2 ? `Maleta ${i + 1}` : "Estudio");
      if (i === 1) await editor.locator("[name=condition]").selectOption("Excelente");
      if (i === 2) await editor.locator("[name=status]").selectOption("mantenimiento");
    }
    await noOverflow();
    await shot("editor");
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await toast("guardado");
    const saved = await data();
    assert.equal(saved.inventory.length, 1);
    assert.equal(saved.inventory[0].units.length, 3);
    assert.equal(saved.inventory[0].units[1].location, "Maleta 2");
    assert.equal(saved.inventory[0].units[2].status, "mantenimiento");
    assert.deepEqual(saved.inventory[0].accessories.map((entry) => entry.name), ["Estuche", "Adaptador"]);
    assert.equal(saved.inventory[0].units[0].accessoryChecks[saved.inventory[0].accessories[0].id], true);
    await nav("Inventario");
    await page.getByText("2 de 3 unidades disponibles").waitFor();
  });

  await step("el checklist del material conserva marcas independientes por unidad", async () => {
    await page.getByRole("button", { name: "Editar SanDisk 64 GB" }).click();
    assert.equal(await inventoryAccessory(0, "Estuche").isChecked(), true);
    await inventoryAccessory(1, "Adaptador").check();
    await page.locator("[data-add-unit]").click();
    assert.equal(await page.locator(".inventory-accessory-group").count(), 4);
    assert.equal(await inventoryAccessory(1, "Adaptador").isChecked(), true);
    assert.equal(await inventoryAccessory(3, "Adaptador").isChecked(), false);
    await page.locator("[data-unit-id]").nth(3).getByRole("button", { name: "Eliminar esta unidad" }).click();
    assert.equal(await page.locator(".inventory-accessory-group").count(), 3);
    await page.locator("#f-accessories").fill("Estuche\nAdaptador\nTapa");
    assert.equal(await inventoryAccessory(1, "Adaptador").isChecked(), true);
    assert.equal(await inventoryAccessory(0, "Tapa").isChecked(), false);
    await page.locator("#f-accessories").fill("Estuche\nAdaptador");
    await noOverflow();
    await shot("checklist-material");
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await toast("Material actualizado");
    await page.reload();
    await nav("Inventario");
    await page.getByRole("button", { name: "Editar SanDisk 64 GB" }).click();
    assert.equal(await inventoryAccessory(0, "Estuche").isChecked(), true);
    assert.equal(await inventoryAccessory(0, "Adaptador").isChecked(), false);
    assert.equal(await inventoryAccessory(1, "Adaptador").isChecked(), true);
    await inventoryAccessory(1, "Adaptador").uncheck();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Editar SanDisk 64 GB" }).click();
    assert.equal(await inventoryAccessory(1, "Adaptador").isChecked(), true);
    await page.keyboard.press("Escape");
  });

  await step("rechaza seriales repetidos dentro del mismo producto", async () => {
    await page.getByRole("button", { name: "Editar SanDisk 64 GB" }).click();
    const editor = page.locator("[data-unit-id]").nth(1);
    if (!(await editor.evaluate((el) => el.open))) await editor.locator("summary").click();
    await editor.locator("[name=serial]").fill("sd-1");
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await toast("ya está registrado");
    assert.equal((await data()).inventory[0].units[1].serial, "SD-2");
    await page.keyboard.press("Escape");
  });

  await step("combina serial, ubicación, estado y condición de la misma unidad", async () => {
    await page.locator("[data-category-filter]").selectOption("flashes");
    assert.equal(await page.locator(".item-row").count(), 0);
    await page.locator("[data-category-filter]").selectOption("memorias");
    assert.equal(await page.locator(".item-row").count(), 1);
    await page.locator("[data-search]").fill("SD-1");
    await page.locator("[data-condition-filter]").selectOption("Excelente");
    assert.equal(await page.locator(".item-row").count(), 0);
    await page.locator("[data-search]").fill("Maleta 2");
    assert.equal(await page.locator(".item-row").count(), 1);
    await page.locator("[data-status-filter]").selectOption("mantenimiento");
    assert.equal(await page.locator(".item-row").count(), 0);
    await page.locator("[data-search]").fill("");
    await page.locator("[data-condition-filter]").selectOption("todos");
    await page.locator("[data-status-filter]").selectOption("todos");
    answers.push("Accesorios propios");
    await page.locator("[data-add-category]").click();
    await page.getByRole("button", { name: "+ Nuevo material" }).click();
    await page.locator("#f-name").fill("Batería externa");
    await page.locator("[name=serial]").fill("BAT-1");
    await page.locator(".accessories-editor summary").click();
    await page.locator("#f-accessories").fill("Cable USB\nAdaptador de corriente");
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await toast("guardado");
  });

  await step("el selector filtra por categorías y conserva selecciones ocultas", async () => {
    await production("Rodaje 1");
    await page.locator("[data-pick-category]").selectOption("memorias");
    await group("SanDisk").locator("summary").click();
    assert.equal(await choose("SD-3").isDisabled(), true);
    await choose("SD-1").check();
    await choose("SD-2").check();
    await bagInput("SD-1").fill("Maleta A");
    await bagInput("SD-2").fill("Maleta B");
    await page.locator("[data-pick-bag]").selectOption({ label: "Maleta A" });
    assert.equal(await page.locator(".selectable:visible").count(), 1);
    assert.equal(await choose("SD-1").isChecked(), true);
    await page.locator("[data-pick-bag]").selectOption("todos");
    const custom = await page.locator("[data-pick-category] option", { hasText: "Accesorios propios" }).getAttribute("value");
    await page.locator("[data-pick-category]").selectOption(custom);
    await choose("BAT-1").check();
    await page.locator("[data-pick-search]").fill("sin coincidencias");
    assert.equal(await page.locator("[data-pick-empty]").isVisible(), true);
    await page.locator("[data-pick-search]").fill("");
    await page.locator("[data-pick-category]").selectOption("memorias");
    assert.equal(await choose("SD-1").isChecked(), true);
    await page.locator("[data-pick-search]").fill("Maleta 2");
    assert.equal(await page.locator(".selectable:visible").count(), 1);
    await noOverflow();
    await shot("selector");
    await page.getByRole("button", { name: "Guardar material" }).click();
    await toast("Material actualizado");
    assert.equal((await data()).packages[0].selectedUnits.length, 3);
  });

  await step("el inventario muestra y busca la maleta asignada en la producción", async () => {
    await nav("Inventario");
    await page.locator("[data-category-filter]").selectOption("todos");
    const memory = page.locator(".item-row", { hasText: "SanDisk" });
    assert.match(await memory.locator(".item-tags").textContent(), /Maleta A/);
    assert.match(await memory.locator(".item-tags").textContent(), /Maleta B/);
    assert.doesNotMatch(await memory.locator(".item-tags").textContent(), /En paquete/);
    await page.locator("[data-search]").fill("Maleta B");
    assert.equal(await page.locator(".item-row").count(), 1);
    await page.locator("[data-search]").fill("");
    await nav("Producciones");
    await page.locator("[data-package-bag]").selectOption({ label: "Maleta B" });
    assert.equal(await page.locator(".check-row").count(), 1);
    assert.match(await page.locator(".check-row").textContent(), /SD-2/);
    await page.locator("[data-package-bag]").selectOption("todos");
  });

  await step("otra producción bloquea las unidades reservadas", async () => {
    await production("Rodaje 2");
    await group("SanDisk").locator("summary").click();
    assert.equal(await choose("SD-1").isDisabled(), true);
    assert.equal(await choose("SD-2").isDisabled(), true);
    assert.equal(await choose("BAT-1").isDisabled(), true);
    await page.keyboard.press("Escape");
    await page.locator("[data-select-package]", { hasText: "Rodaje 1" }).click();
    await page.getByRole("button", { name: "Elegir material" }).click();
    assert.equal(await choose("SD-1").isDisabled(), false);
    assert.equal(await choose("SD-1").isChecked(), true);
    await page.keyboard.press("Escape");
  });

  await step("impide quitar unidades con salida y registra regresos parciales", async () => {
    await page.locator(".check-row", { hasText: "SD-1" }).click();
    await page.locator(".check-row", { hasText: "SD-2" }).click();
    await page.getByRole("button", { name: "Elegir material" }).click();
    await choose("SD-1").uncheck();
    await page.getByRole("button", { name: "Guardar material" }).click();
    await toast("Conserva las unidades");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Regreso", exact: true }).click();
    assert.equal(await page.locator(".check-row").count(), 2);
    await page.locator(".check-row", { hasText: "SD-1" }).click();
    await shot("regreso");
    await page.getByRole("button", { name: "Finalizar producción" }).click();
    await toast("1 unidad por revisar");
    const saved = await data();
    const units = saved.inventory.find((item) => item.name === "SanDisk 64 GB").units;
    assert.equal(units[0].status, "disponible");
    assert.equal(units[1].status, "perdido");
    assert.equal(units[2].status, "mantenimiento");
    await nav("Inventario");
    await page.locator("[data-category-filter]").selectOption("todos");
    await page.locator(".item-row", { hasText: "SanDisk" }).locator("summary").click();
    await noOverflow();
    await shot("inventario");
  });

  await step("conserva unidades del historial y exporta/restaura respaldo v2", async () => {
    await page.getByRole("button", { name: "Editar SanDisk 64 GB" }).click();
    await page.locator("[data-unit-id]").first().getByRole("button", { name: "Eliminar esta unidad" }).click();
    await toast("vinculada a una producción");
    await page.keyboard.press("Escape");
    const before = await data();
    await nav("Respaldo");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /Exportar respaldo/ }).click()]);
    const backup = JSON.parse(await readFile(await download.path(), "utf8"));
    assert.equal(backup.version, 2);
    await importData(backup);
    const after = await data();
    assert.deepEqual(after.inventory, before.inventory);
    assert.deepEqual(after.packages, before.packages);
    await page.reload();
    await nav("Inventario");
    assert.deepEqual((await data()).inventory, before.inventory);
  });

  await step("comprueba accesorios y avisa de un faltante sin extraviar el equipo", async () => {
    await production("Rodaje con accesorios");
    await choose("BAT-1").check();
    await bagInput("BAT-1").fill("Maleta de accesorios");
    await page.getByRole("button", { name: "Guardar material" }).click();
    await toast("Material actualizado");
    await page.locator(".check-row", { hasText: "BAT-1" }).click();
    await accessory("BAT-1", "Cable USB").check();
    await accessory("BAT-1", "Adaptador de corriente").check();
    await page.locator("[data-package-bag]").selectOption({ label: "Maleta de accesorios" });
    await page.getByRole("button", { name: "Regreso", exact: true }).click();
    await page.locator(".check-row", { hasText: "BAT-1" }).click();
    await accessory("BAT-1", "Cable USB").check();
    await noOverflow();
    await shot("accesorios-maleta");
    let confirmation = "";
    page.once("dialog", (dialog) => { confirmation = dialog.message(); });
    await page.getByRole("button", { name: "Finalizar producción" }).click();
    await toast("accesorios pendientes");
    assert.match(confirmation, /Adaptador de corriente/);
    assert.doesNotMatch(confirmation, /Todo regresó/);
    assert.equal((await data()).inventory.find((item) => item.name === "Batería externa").units[0].status, "disponible");
    await page.getByText("Accesorios pendientes de regreso", { exact: true }).waitFor();
    await page.reload();
    await nav("Producciones");
    await page.locator("[data-select-package]", { hasText: "Rodaje con accesorios" }).click();
    await page.getByText("Accesorios pendientes de regreso", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Regreso", exact: true }).click();
    assert.equal(await accessory("BAT-1", "Cable USB").isChecked(), true);
    assert.equal(await accessory("BAT-1", "Adaptador de corriente").isChecked(), false);
  });

  await step("migra respaldo antiguo sin inventar seriales ni asignaciones", async () => {
    await importData({ app: "fotostock", version: 1,
      inventory: [{ id: "memory", name: "Memoria antigua", category: "memorias", quantity: 3, serial: "OLD-1", location: "Maleta vieja", condition: "Bueno", status: "disponible" }],
      packages: [
        { id: "old-a", name: "Antigua A", items: ["memory"], units: { memory: 1 }, checklist: { salida: { memory: true }, regreso: {} } },
        { id: "old-b", name: "Antigua B", items: ["memory"], units: { memory: 1 }, checklist: { salida: { memory: true }, regreso: { memory: true } } },
        { id: "old-closed", name: "Antigua cerrada", items: ["memory"], units: { memory: 2 }, checklist: { salida: { memory: true }, regreso: { memory: true } }, closed_at: "2026-12-01T10:00:00Z" },
      ],
    });
    const saved = await data();
    assert.deepEqual(saved.inventory[0].units.map((unit) => unit.serial), ["OLD-1", "", ""]);
    assert.equal(saved.inventory[0].units[1].needs_review, true);
    assert.equal(saved.packages[0].selectedUnits.length, 0);
    assert.equal(saved.packages[0].pendingUnits.memory.quantity, 1);
    await nav("Producciones");
    await page.getByText("Pendiente de identificar", { exact: false }).waitFor();
    await page.getByRole("button", { name: "Finalizar producción" }).click();
    await toast("Identifica las unidades pendientes");
    await page.getByRole("button", { name: "Elegir material" }).click();
    assert.equal(await choose("OLD-1").isDisabled(), false);
    await page.getByRole("button", { name: "Guardar material" }).click();
    await toast("Identifica 1 unidad");
    await choose("OLD-1").check();
    await page.getByRole("button", { name: "Guardar material" }).click();
    await toast("Material actualizado");
    const resolved = await data();
    const id = resolved.inventory[0].units[0].id;
    assert.equal(resolved.packages[0].checklist.salida[id], true);
    assert.deepEqual(resolved.packages[0].pendingUnits, {});
    await page.locator("[data-select-package]", { hasText: "Antigua B" }).click();
    await page.getByRole("button", { name: "Elegir material" }).click();
    assert.equal(await choose("OLD-1").isDisabled(), true);
    await choose("Unidad 2").check();
    await page.getByRole("button", { name: "Guardar material" }).click();
    await toast("Material actualizado");
    const second = await data();
    const secondId = second.inventory[0].units[1].id;
    assert.equal(second.packages[1].checklist.salida[secondId], true);
    assert.equal(second.packages[1].checklist.regreso[secondId], true);
    await page.locator("[data-select-package]", { hasText: "Antigua cerrada" }).click();
    await page.getByText("No se registraron los seriales", { exact: false }).waitFor();
    await noOverflow();
  });
  assert.deepEqual(errors, []);
  console.log("ok   sin errores de navegador");
} finally {
  await browser.close();
  server.close();
}
