import { test, expect } from '@playwright/test';
import { seedAuth } from '../fixtures/auth.js';
import { installMockApi } from '../fixtures/mockApi.js';
import {
  getHeaderCell,
  getHeaderFilterTrigger,
  getColumnIndexByHeader,
  openHeaderFilterPopover,
  selectOnlyPopoverOptions,
  clickPopoverOption,
  expandDateTreeNode,
  getClearFiltersButton,
  getTableDataRows,
  expectNoAdHocHeaderFilters,
  clickHeaderSort,
  trackPageErrors,
  gotoRoute,
} from '../helpers/tableHelpers.js';

test.describe('Tier 1 — F1: Base Filter Popover Controls & Core R1 Coverage', () => {
  test.beforeEach(async ({ page }) => {
    await seedAuth(page);
    await installMockApi(page);
  });

  test('T1-F1-1: ExcelListFilter opens, shows (Seleccionar todos), applies selection on Aceptar and updates trigger badge', async ({ page }) => {
    const errors = trackPageErrors(page);
    await gotoRoute(page, '/creditos');

    await expect(getTableDataRows(page)).toHaveCount(6);

    const { trigger, popover } = await openHeaderFilterPopover(page, page, 'Estado');
    await expect(popover.getByText('(Seleccionar todos)')).toBeVisible();

    await selectOnlyPopoverOptions(popover, ['ACTIVO']);
    await popover.getByRole('button', { name: 'Aceptar', exact: true }).click();

    await expect(popover).toBeHidden();
    await expect(trigger).toContainText('1 selec.');

    await expect(getTableDataRows(page)).toHaveCount(2);
    expect(errors).toEqual([]);
  });

  test('T1-F1-2: ExcelDateFilter opens Year > Month > Day tree with (Seleccionar todos) and filters rows on Aceptar', async ({ page }) => {
    const errors = trackPageErrors(page);
    await gotoRoute(page, '/creditos');

    const { trigger, popover } = await openHeaderFilterPopover(page, page, 'Fecha Emisión');
    await expect(popover.getByText('(Seleccionar todos)')).toBeVisible();

    // Uncheck all via (Seleccionar todos), expand 2026 -> 01 -> 15 and select it
    await clickPopoverOption(popover, '(Seleccionar todos)');
    await expandDateTreeNode(popover, '2026');
    await expandDateTreeNode(popover, '01');
    await clickPopoverOption(popover, '15');
    await popover.getByRole('button', { name: 'Aceptar', exact: true }).click();

    await expect(popover).toBeHidden();
    await expect(trigger).toContainText('1 selec.');
    await expect(getTableDataRows(page)).toHaveCount(2);
    expect(errors).toEqual([]);
  });

  test('T1-F1-3: ExcelNumberRangeFilter opens min/max inputs with Limpiar/Cancelar/Aceptar and filters numeric column', async ({ page }) => {
    const errors = trackPageErrors(page);
    await gotoRoute(page, '/creditos');

    const { trigger, popover } = await openHeaderFilterPopover(page, page, 'Capital Originado');
    await expect(popover.getByRole('button', { name: 'Limpiar', exact: true })).toBeVisible();
    await expect(popover.getByRole('button', { name: 'Cancelar', exact: true })).toBeVisible();
    await expect(popover.getByRole('button', { name: 'Aceptar', exact: true })).toBeVisible();

    const inputs = popover.locator('input[type="number"]');
    await inputs.nth(0).fill('80000');
    await inputs.nth(1).fill('300000');
    await popover.getByRole('button', { name: 'Aceptar', exact: true }).click();

    await expect(popover).toBeHidden();
    await expect(trigger).toContainText(/80000|Rango/i);
    // Credits 101 (100000) and 102 (250000) match [80000, 300000]
    await expect(getTableDataRows(page)).toHaveCount(2);
    expect(errors).toEqual([]);
  });

  test('T1-F1-4: Unified ExcelTextFilter supports Limpiar/Cancelar/Aceptar and filters case-insensitively', async ({ page }) => {
    const errors = trackPageErrors(page);
    await gotoRoute(page, '/creditos');

    const { trigger, popover } = await openHeaderFilterPopover(page, page, 'ID Externo');
    await expect(popover.getByRole('button', { name: 'Limpiar', exact: true })).toBeVisible();
    await expect(popover.getByRole('button', { name: 'Cancelar', exact: true })).toBeVisible();
    await expect(popover.getByRole('button', { name: 'Aceptar', exact: true })).toBeVisible();

    await popover.locator('input[type="text"], input:not([type])').first().fill('ext-101');
    await popover.getByRole('button', { name: 'Aceptar', exact: true }).click();

    await expect(popover).toBeHidden();
    await expect(trigger).not.toContainText('Todos');
    await expect(getTableDataRows(page)).toHaveCount(1);
    expect(errors).toEqual([]);
  });

  test('T1-F1-5: Clicking Limpiar inside List, Date, Number, and Text popovers clears that filter and closes popover', async ({ page }) => {
    const errors = trackPageErrors(page);
    await gotoRoute(page, '/creditos');

    // List filter Limpiar
    {
      const { trigger, popover } = await openHeaderFilterPopover(page, page, 'ID');
      await selectOnlyPopoverOptions(popover, ['101']);
      await popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await expect(getTableDataRows(page)).toHaveCount(1);

      const reopen = await openHeaderFilterPopover(page, page, 'ID');
      await reopen.popover.getByRole('button', { name: 'Limpiar', exact: true }).click();
      await expect(reopen.popover).toBeHidden();
      await expect(trigger).toContainText('Todos');
      await expect(getTableDataRows(page)).toHaveCount(6);
    }

    // Date filter Limpiar
    {
      const { trigger, popover } = await openHeaderFilterPopover(page, page, 'Fecha Emisión');
      await clickPopoverOption(popover, '(Seleccionar todos)');
      await expandDateTreeNode(popover, '2026');
      await expandDateTreeNode(popover, '01');
      await clickPopoverOption(popover, '15');
      await popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await expect(getTableDataRows(page)).toHaveCount(2);

      const reopen = await openHeaderFilterPopover(page, page, 'Fecha Emisión');
      await reopen.popover.getByRole('button', { name: 'Limpiar', exact: true }).click();
      await expect(reopen.popover).toBeHidden();
      await expect(trigger).toContainText('Todos');
      await expect(getTableDataRows(page)).toHaveCount(6);
    }

    // Number filter Limpiar
    {
      const { trigger, popover } = await openHeaderFilterPopover(page, page, 'Capital Originado');
      await popover.locator('input[type="number"]').nth(0).fill('200000');
      await popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await expect(getTableDataRows(page)).toHaveCount(2);

      const reopen = await openHeaderFilterPopover(page, page, 'Capital Originado');
      await reopen.popover.getByRole('button', { name: 'Limpiar', exact: true }).click();
      await expect(reopen.popover).toBeHidden();
      await expect(trigger).toContainText('Todos');
      await expect(getTableDataRows(page)).toHaveCount(6);
    }

    // Text filter Limpiar
    {
      const { trigger, popover } = await openHeaderFilterPopover(page, page, 'ID Externo');
      await popover.locator('input').first().fill('EXT-102');
      await popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await expect(getTableDataRows(page)).toHaveCount(1);

      const reopen = await openHeaderFilterPopover(page, page, 'ID Externo');
      await reopen.popover.getByRole('button', { name: 'Limpiar', exact: true }).click();
      await expect(reopen.popover).toBeHidden();
      await expect(trigger).toContainText('Todos');
      await expect(getTableDataRows(page)).toHaveCount(6);
    }

    expect(errors).toEqual([]);
  });

  test('T1-F1-6: All 4 filter types render SVG Filter icon, uniform 26px height, and resolved CSS active colors', async ({ page }) => {
    const errors = trackPageErrors(page);
    await gotoRoute(page, '/creditos');

    const headers = ['ID', 'ID Externo', 'Capital Originado', 'Fecha Emisión'];
    for (const label of headers) {
      const th = getHeaderCell(page, label);
      const trigger = getHeaderFilterTrigger(th);
      await expect(trigger).toBeVisible();
      await expect(trigger.locator('svg')).toBeVisible();
      const box = await trigger.boundingBox();
      expect(box).not.toBeNull();
      expect(Math.round(box.height)).toBe(26);
    }

    // Activate Capital filter and verify resolved active border/background CSS color (not transparent / invalid)
    const { trigger, popover } = await openHeaderFilterPopover(page, page, 'Capital Originado');
    await popover.locator('input[type="number"]').nth(0).fill('100000');
    await popover.getByRole('button', { name: 'Aceptar', exact: true }).click();

    const styles = await trigger.evaluate((el) => {
      const cs = window.getComputedStyle(el);
      return {
        backgroundColor: cs.backgroundColor,
        borderColor: cs.borderColor,
        color: cs.color,
      };
    });
    expect(styles.backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
    expect(styles.backgroundColor).not.toBe('transparent');
    expect(styles.borderColor).not.toBe('rgba(0, 0, 0, 0)');
    expect(errors).toEqual([]);
  });

  test('T1-F1-7: Tri-state column sorting cycles ↕ -> ↑ -> ↓ -> ↕ and restores original row order on 3rd click', async ({ page }) => {
    const errors = trackPageErrors(page);
    await gotoRoute(page, '/clientes');

    const cuilCol = await getColumnIndexByHeader(page, 'CUIL');
    const getFirstCuil = () => getTableDataRows(page).first().locator('td').nth(cuilCol).innerText();
    const initialCuils = await getTableDataRows(page).evaluateAll((rows, idx) => rows.map((r) => r.cells[idx]?.innerText.trim()), cuilCol);

    const apTh = getHeaderCell(page, 'Apellido');
    await expect(apTh).toContainText('↕');

    await apTh.click({ position: { x: 10, y: 10 } }); // 1st click: ↑ ascending (Fernández first)
    await expect(apTh).toContainText('↑');
    const firstAsc = (await getFirstCuil()).trim();

    await apTh.click({ position: { x: 10, y: 10 } }); // 2nd click: ↓ descending (Pérez first)
    await expect(apTh).toContainText('↓');
    const firstDesc = (await getFirstCuil()).trim();
    expect(firstAsc).not.toBe(firstDesc);

    await apTh.click({ position: { x: 10, y: 10 } }); // 3rd click: ↕ reset to unsorted
    await expect(apTh).toContainText('↕');
    const resetCuils = await getTableDataRows(page).evaluateAll((rows, idx) => rows.map((r) => r.cells[idx]?.innerText.trim()), cuilCol);
    expect(resetCuils).toEqual(initialCuils);
    expect(errors).toEqual([]);
  });

  test('T1-F1-8: ExcelTextFilter supports (Vacíos) option when empty/null values exist in text column', async ({ page }) => {
    const errors = trackPageErrors(page);
    await gotoRoute(page, '/clientes');

    // Seed has Teléfono = null (row 3) and '' (row 4)
    const { trigger, popover } = await openHeaderFilterPopover(page, page, 'Teléfono');
    await expect(popover.getByText('(Seleccionar todos)')).toHaveCount(0);
    await expect(popover.getByText('(Vacíos)')).toBeVisible();

    await clickPopoverOption(popover, '(Vacíos)');
    await popover.getByRole('button', { name: 'Aceptar', exact: true }).click();

    await expect(trigger).toContainText('(Vacíos)');
    await expect(getTableDataRows(page)).toHaveCount(2);

    await getClearFiltersButton(page).click();
    await expect(getTableDataRows(page)).toHaveCount(5);
    expect(errors).toEqual([]);
  });

  test('T1-R1-1: UsersListPage (/usuarios) renders standardized filters, SortIcon, and ClearFiltersButton without ad-hoc headers', async ({ page }) => {
    const errors = trackPageErrors(page);
    await gotoRoute(page, '/usuarios');

    await expect(page.getByRole('heading', { name: /Gestión de Usuarios/i })).toBeVisible();
    await expectNoAdHocHeaderFilters(page);
    await expect(getClearFiltersButton(page)).toBeVisible();
    await expect(getTableDataRows(page)).toHaveCount(3);

    // Filter by Rol (ExcelListFilter)
    const rolPop = await openHeaderFilterPopover(page, page, /^Rol/i);
    await expect(rolPop.popover.getByText('(Seleccionar todos)')).toBeVisible();
    await selectOnlyPopoverOptions(rolPop.popover, ['Administrador']);
    await rolPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
    await expect(getTableDataRows(page)).toHaveCount(1);

    const clearBtn = getClearFiltersButton(page);
    await expect(clearBtn).toContainText('(1)');
    await clearBtn.click();
    await expect(getTableDataRows(page)).toHaveCount(3);

    // Tri-state SortIcon check on Email/Nombre
    const emailTh = getHeaderCell(page, /^(Email|Correo)/i);
    await expect(emailTh).toContainText('↕');
    await clickHeaderSort(emailTh);
    await expect(emailTh).toContainText('↑');
    expect(errors).toEqual([]);
  });

  test('T1-R1-2: PapeleriaPage (/papeleria/creditos and /papeleria/ventas) standardizes document table filters, sorting, and ClearFiltersButton', async ({ page }) => {
    const errors = trackPageErrors(page);
    await gotoRoute(page, '/papeleria/creditos');

    await expect(page.getByRole('heading', { name: /Papelería - Créditos/i })).toBeVisible();
    await expectNoAdHocHeaderFilters(page);
    await expect(getClearFiltersButton(page)).toBeVisible();
    await expect(getTableDataRows(page)).toHaveCount(3);

    const socioPop = await openHeaderFilterPopover(page, page, /^Socio/i);
    await expect(socioPop.popover.getByText('(Seleccionar todos)')).toBeVisible();
    await selectOnlyPopoverOptions(socioPop.popover, ['Socio Alpha SA']);
    await socioPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
    await expect(getTableDataRows(page)).toHaveCount(1);

    await getClearFiltersButton(page).click();
    await expect(getTableDataRows(page)).toHaveCount(3);

    // Also verify /papeleria/ventas route
    await gotoRoute(page, '/papeleria/ventas');
    await expect(page.getByRole('heading', { name: /Papelería - Ventas de Cartera/i })).toBeVisible();
    await expectNoAdHocHeaderFilters(page);
    await expect(getClearFiltersButton(page)).toBeVisible();
    await expect(getTableDataRows(page)).toHaveCount(2);
    expect(errors).toEqual([]);
  });

  test('T1-R1-3: CreditProcessesPage (/creditos-procesos) standardizes transient batch errors table with filters, sorting, and ClearFiltersButton', async ({ page }) => {
    const errors = trackPageErrors(page);
    await gotoRoute(page, '/creditos-procesos');

    await expect(page.getByRole('heading', { name: /Procesos de Crédito/i })).toBeVisible();

    const fileInput = page.locator('input[type="file"]').first();
    await fileInput.setInputFiles({
      name: 'lote_test.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('cuil,monto\n20111222334,10000\n'),
    });

    const uploadBtn = page.getByRole('button', { name: /Procesar|Subir|Cargar|Ejecutar/i }).first();
    await uploadBtn.click();

    await expect(page.getByText(/lote_error_cuil\.csv/i)).toBeVisible();
    await expectNoAdHocHeaderFilters(page);
    await expect(getClearFiltersButton(page)).toBeVisible();

    const archTh = getHeaderCell(page, /^Archivo/i);
    await expect(archTh).toContainText('↕');
    await archTh.click({ position: { x: 10, y: 10 } });
    await expect(archTh).toContainText('↑');
    expect(errors).toEqual([]);
  });

  test('T1-R1-4: SeriesPage (/series) main table and ResumenModal implement standardized filters, sorting, and ClearFiltersButton', async ({ page }) => {
    const errors = trackPageErrors(page);
    await gotoRoute(page, '/series');

    await expect(page.getByRole('heading', { name: /Series de Deuda/i })).toBeVisible();
    await expectNoAdHocHeaderFilters(page);
    await expect(getClearFiltersButton(page)).toBeVisible();
    await expect(getTableDataRows(page)).toHaveCount(3);

    const idPop = await openHeaderFilterPopover(page, page, /^ID/i);
    await expect(idPop.popover.getByText('(Seleccionar todos)')).toBeVisible();
    await selectOnlyPopoverOptions(idPop.popover, ['1']);
    await idPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
    await expect(getTableDataRows(page)).toHaveCount(1);

    await getClearFiltersButton(page).click();
    await expect(getTableDataRows(page)).toHaveCount(3);

    // Open ResumenModal for first serie
    const resumenBtn = page.locator('button[title*="Resumen" i], table tbody button:has-text("Resumen"), table tbody button:has-text("📋")').first();
    await expect(resumenBtn).toBeVisible();
    await resumenBtn.click();

    const modal = page.locator('.glass-panel, [role="dialog"]').filter({ hasText: /Resumen/i }).last();
    await expect(modal).toBeVisible();
    await expectNoAdHocHeaderFilters(modal);
    await expect(getClearFiltersButton(modal)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('T1-R1-5: InversoresPage, MovimientosDeudaPage, and CuentasComitentesPage use standardized hybrid filters, SortIcon, and ClearFiltersButton', async ({ page }) => {
    const errors = trackPageErrors(page);

    // 1. InversoresPage
    await gotoRoute(page, '/inversores');
    await expect(page.getByRole('heading', { name: /Listado de Inversores/i })).toBeVisible();
    await expectNoAdHocHeaderFilters(page);
    await expect(getClearFiltersButton(page)).toBeVisible();
    await expect(getTableDataRows(page)).toHaveCount(4);
    const cuitPop = await openHeaderFilterPopover(page, page, /^CUIT/i);
    await expect(cuitPop.popover.getByText('(Seleccionar todos)')).toHaveCount(0); // ExcelTextFilter
    await cuitPop.popover.getByRole('button', { name: 'Cancelar', exact: true }).click();

    // 2. MovimientosDeudaPage
    await gotoRoute(page, '/movimientos-deuda');
    await expect(page.getByRole('heading', { name: /Movimientos de Deuda/i })).toBeVisible();
    await expectNoAdHocHeaderFilters(page);
    await expect(getClearFiltersButton(page)).toBeVisible();
    await expect(getTableDataRows(page)).toHaveCount(4);
    // Fecha must be ExcelDateFilter (tree with Expandir 2026)
    const fechaPop = await openHeaderFilterPopover(page, page, /^Fecha/i);
    await expect(fechaPop.popover.getByText('(Seleccionar todos)')).toBeVisible();
    await expandDateTreeNode(fechaPop.popover, '2026');
    await fechaPop.popover.getByRole('button', { name: 'Cancelar', exact: true }).click();

    // 3. CuentasComitentesPage
    await gotoRoute(page, '/cuentas-comitentes');
    await expect(page.getByRole('heading', { name: /Cuentas Comitentes/i })).toBeVisible();
    await expectNoAdHocHeaderFilters(page);
    await expect(getClearFiltersButton(page)).toBeVisible();
    await expect(getTableDataRows(page)).toHaveCount(3);

    expect(errors).toEqual([]);
  });
});
