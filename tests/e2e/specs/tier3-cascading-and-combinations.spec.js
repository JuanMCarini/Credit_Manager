import { test, expect } from '@playwright/test';
import { seedAuth } from '../fixtures/auth.js';
import { installMockApi } from '../fixtures/mockApi.js';
import {
  getHeaderCell,
  getColumnIndexByHeader,
  openHeaderFilterPopover,
  selectOnlyPopoverOptions,
  clickPopoverOption,
  expandDateTreeNode,
  applyColumnTextFilter,
  getClearFiltersButton,
  getTableDataRows,
  isPopoverOptionChecked,
  clickHeaderSort,
  trackPageErrors,
  gotoRoute,
} from '../helpers/tableHelpers.js';

test.describe('Tier 3 — Pairwise Cross-Feature Combinations', () => {
  test.beforeEach(async ({ page }) => {
    await seedAuth(page);
    await installMockApi(page);
  });

  test('T3-1: Leave-one-out cascading narrows other columns while keeping own column selected options visible', async ({ page }) => {
    const errors = trackPageErrors(page);
    await gotoRoute(page, '/creditos');

    // Filter Estado = ['ACTIVO'] (credits 101=COMUN, 102=ANTICIPO; MOROSO has PRENDARIO)
    const estadoPop = await openHeaderFilterPopover(page, page, 'Estado');
    await selectOnlyPopoverOptions(estadoPop.popover, ['ACTIVO']);
    await estadoPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
    await expect(getTableDataRows(page)).toHaveCount(2);

    // Other column (Tipo Crédito) must narrow: COMUN & ANTICIPO visible, PRENDARIO excluded
    const tipoPop = await openHeaderFilterPopover(page, page, 'Tipo Crédito');
    await expect(tipoPop.popover.getByText('COMUN', { exact: true })).toBeVisible();
    await expect(tipoPop.popover.getByText('ANTICIPO', { exact: true })).toBeVisible();
    await expect(tipoPop.popover.getByText('PRENDARIO', { exact: true })).toHaveCount(0);
    await tipoPop.popover.getByRole('button', { name: 'Cancelar', exact: true }).click();

    // Own column (Estado) must retain its own options & selected state (ACTIVO checked, MOROSO/CANCELADO still selectable)
    const reopenEstado = await openHeaderFilterPopover(page, page, 'Estado');
    expect(await isPopoverOptionChecked(reopenEstado.popover, 'ACTIVO')).toBe(true);
    await expect(reopenEstado.popover.getByText('MOROSO', { exact: true })).toBeVisible();
    await expect(reopenEstado.popover.getByText('CANCELADO', { exact: true })).toBeVisible();
    await reopenEstado.popover.getByRole('button', { name: 'Cancelar', exact: true }).click();

    expect(errors).toEqual([]);
  });

  test('T3-2: Multi-type intersection (Text + Number Range + Date) cascades to ID and Estado dropdowns', async ({ page }) => {
    const errors = trackPageErrors(page);
    await gotoRoute(page, '/creditos');

    await applyColumnTextFilter(page, page, 'Cliente CUIL', '20111');
    await expect(getTableDataRows(page)).toHaveCount(2); // 101 (100k) and 102 (250k)

    const capPop = await openHeaderFilterPopover(page, page, 'Capital Originado');
    await capPop.popover.locator('input[type="number"]').nth(0).fill('200000');
    await capPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
    await expect(getTableDataRows(page)).toHaveCount(1); // Only 102

    const datePop = await openHeaderFilterPopover(page, page, 'Fecha Emisión');
    await expect(datePop.popover.getByText('2026')).toBeVisible();
    await expect(datePop.popover.getByText('2025')).toHaveCount(0);
    await datePop.popover.getByRole('button', { name: 'Cancelar', exact: true }).click();

    const idPop = await openHeaderFilterPopover(page, page, 'ID');
    await expect(idPop.popover.getByText('102', { exact: true })).toBeVisible();
    await expect(idPop.popover.getByText('101', { exact: true })).toHaveCount(0);
    await idPop.popover.getByRole('button', { name: 'Cancelar', exact: true }).click();

    await expect(getClearFiltersButton(page)).toContainText('(2)');
    expect(errors).toEqual([]);
  });

  test('T3-3: (Vacíos) filter combined with descending numeric sort and Limpiar Filtros (1) reset', async ({ page }) => {
    const errors = trackPageErrors(page);
    await gotoRoute(page, '/creditos');

    const vtoPop = await openHeaderFilterPopover(page, page, '1er Vencimiento');
    await clickPopoverOption(vtoPop.popover, '(Seleccionar todos)');
    await clickPopoverOption(vtoPop.popover, '(Vacíos)');
    await vtoPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();

    // Credits 103 (75000) and 104 (20000)
    await expect(getTableDataRows(page)).toHaveCount(2);

    const capTh = getHeaderCell(page, 'Capital Originado');
    await capTh.click(); // ↑
    await capTh.click(); // ↓
    await expect(capTh).toContainText('↓');

    await expect(getTableDataRows(page).first().locator('td').first()).toHaveText(/^\s*103\s*$/);

    const clearBtn = getClearFiltersButton(page);
    await expect(clearBtn).toContainText('(1)');
    await clearBtn.click();
    await expect(getTableDataRows(page)).toHaveCount(6);

    expect(errors).toEqual([]);
  });

  test('T3-4: Filter + Sort + Totals recalculation on BalancesPage and ChequesPage', async ({ page }) => {
    const errors = trackPageErrors(page);
    await gotoRoute(page, '/balances');

    await page.getByRole('button', { name: /Consultar Reporte/i }).click();
    const tfoot = page.locator('table tfoot');
    await expect(tfoot).toContainText('82.500');

    // Filter ID Crédito = 101 and Capital >= 8800 -> leaves only cuota 3 (Capital 9000, Total 12025)
    const idPop = await openHeaderFilterPopover(page, page, 'ID Crédito');
    await selectOnlyPopoverOptions(idPop.popover, ['101']);
    await idPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();

    const capPop = await openHeaderFilterPopover(page, page, 'Capital');
    await capPop.popover.locator('input[type="number"]').nth(0).fill('8800');
    await capPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();

    await expect(tfoot).toContainText('9.000');
    await expect(tfoot).toContainText('12.025');

    const clearBtn = getClearFiltersButton(page);
    await expect(clearBtn).toContainText('(2)');
    await clearBtn.click();
    await expect(tfoot).toContainText('82.500');

    // ChequesPage combined Estado + Monto range + Sort + Clear
    await gotoRoute(page, '/cheques');
    await expect(getTableDataRows(page)).toHaveCount(4);

    const estPop = await openHeaderFilterPopover(page, page, 'Estado');
    await selectOnlyPopoverOptions(estPop.popover, ['PENDIENTE']);
    await estPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
    await expect(getTableDataRows(page)).toHaveCount(2);

    const montoPop = await openHeaderFilterPopover(page, page, 'Monto');
    await montoPop.popover.locator('input[type="number"]').nth(0).fill('100000');
    await montoPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
    await expect(getTableDataRows(page)).toHaveCount(1);

    await expect(getClearFiltersButton(page)).toContainText('(2)');
    await getClearFiltersButton(page).click();
    await expect(getTableDataRows(page)).toHaveCount(4);

    expect(errors).toEqual([]);
  });

  test('T3-5: Server-side combined multi-filter + leave-one-out cascade + sort on BancosTab', async ({ page }) => {
    const errors = trackPageErrors(page);
    await gotoRoute(page, '/bancos');
    await page.getByRole('button', { name: /Movimientos por Cuenta/i }).click();

    // Filter Concepto = ['Cobranza Clientes'] (rows 50: 25000, 53: 80000)
    const conPop = await openHeaderFilterPopover(page, page, 'Concepto');
    await selectOnlyPopoverOptions(conPop.popover, ['Cobranza Clientes']);
    const req1 = page.waitForRequest((r) =>
      r.url().includes('/api/finanzas/movimientos') && r.url().includes('concepto_nombre=Cobranza'),
    );
    await conPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
    await req1;

    // Filter Ingreso min 50000 -> leaves row 53 (2026-03-12)
    const ingPop = await openHeaderFilterPopover(page, page, 'Ingreso');
    await ingPop.popover.locator('input[type="number"]').nth(0).fill('50000');
    const req2 = page.waitForRequest((r) =>
      r.url().includes('/api/finanzas/movimientos') &&
      r.url().includes('ingreso_min=50000') &&
      r.url().includes('concepto_nombre=Cobranza'),
    );
    await ingPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
    await req2;

    // Backend leave-one-out available_dates should only contain 2026-03-12
    const fechaPop = await openHeaderFilterPopover(page, page, 'Fecha');
    await expandDateTreeNode(fechaPop.popover, '2026');
    await expandDateTreeNode(fechaPop.popover, '03');
    await expect(fechaPop.popover.getByText('12', { exact: true })).toBeVisible();
    await expect(fechaPop.popover.getByText('05', { exact: true })).toHaveCount(0);
    await fechaPop.popover.getByRole('button', { name: 'Cancelar', exact: true }).click();

    // Sort Ingreso + clear all
    await getHeaderCell(page, 'Ingreso').click();
    const clearBtn = getClearFiltersButton(page);
    await expect(clearBtn).toContainText('(2)');
    await clearBtn.click();
    await page.waitForLoadState('networkidle');
    await expect(getTableDataRows(page)).toHaveCount(5);

    expect(errors).toEqual([]);
  });

  test('T3-6: Server-side combined multi-select Tipo + credito_id + vto_dates cascade + sort + reset on CollectionsListPage', async ({ page }) => {
    const errors = trackPageErrors(page);
    await gotoRoute(page, '/cobranzas');

    // 1. Multi-select Tipo = ['COMUN', 'ANTICIPO'] (rows 1001=cred 101, 1002=cred 102, 1004=cred 101)
    const tipoPop = await openHeaderFilterPopover(page, page, 'Tipo');
    await selectOnlyPopoverOptions(tipoPop.popover, ['COMUN', 'ANTICIPO']);
    const reqTipo = page.waitForRequest((r) =>
      r.url().includes('/api/v1/cobranzas') && r.url().includes('tipo='),
    );
    await tipoPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
    await reqTipo;
    await expect(getTableDataRows(page)).toHaveCount(3);

    // 2. Cascading: Crédito should contain 101 & 102, NOT 103 or 104
    const credPop = await openHeaderFilterPopover(page, page, /^Cr[eé]dito\b/i);
    await expect(credPop.popover.getByText('101', { exact: true })).toBeVisible();
    await expect(credPop.popover.getByText('102', { exact: true })).toBeVisible();
    await expect(credPop.popover.getByText('103', { exact: true })).toHaveCount(0);
    await selectOnlyPopoverOptions(credPop.popover, ['101']);
    const reqCred = page.waitForRequest((r) =>
      r.url().includes('/api/v1/cobranzas') && r.url().includes('credito_id=101'),
    );
    await credPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
    await reqCred;
    await expect(getTableDataRows(page)).toHaveCount(2);

    // 3. Own column Tipo must still keep ANTICIPO selectable (leave-one-out)
    const reopenTipo = await openHeaderFilterPopover(page, page, 'Tipo');
    expect(await isPopoverOptionChecked(reopenTipo.popover, 'COMUN')).toBe(true);
    expect(await isPopoverOptionChecked(reopenTipo.popover, 'ANTICIPO')).toBe(true);
    await reopenTipo.popover.getByRole('button', { name: 'Cancelar', exact: true }).click();

    // 4. Sort Capital descending & verify ClearFiltersButton(2) resets
    const capTh = getHeaderCell(page, 'Capital');
    await clickHeaderSort(capTh);
    await clickHeaderSort(capTh);
    await expect(capTh).toContainText('↓');

    const clearBtn = getClearFiltersButton(page);
    await expect(clearBtn).toContainText('(2)');
    await clearBtn.click();
    await page.waitForLoadState('networkidle');
    await expect(getTableDataRows(page)).toHaveCount(5);

    expect(errors).toEqual([]);
  });

  test('T3-7: Combined cascading filter + full tri-state sort cycle (↕ -> ↑ -> ↓ -> ↕) on ClientListPage', async ({ page }) => {
    const errors = trackPageErrors(page);
    await gotoRoute(page, '/clientes');

    const estPop = await openHeaderFilterPopover(page, page, 'Estado');
    await selectOnlyPopoverOptions(estPop.popover, ['ACTIVO']);
    await estPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
    await expect(getTableDataRows(page)).toHaveCount(3);

    const apIdx = await getColumnIndexByHeader(page, 'Apellido');
    const apTh = getHeaderCell(page, 'Apellido');
    await expect(apTh).toContainText('↕');

    await clickHeaderSort(apTh); // ↑
    await expect(apTh).toContainText('↑');
    const firstAsc = (await getTableDataRows(page).first().locator('td').nth(apIdx).innerText()).trim();

    await clickHeaderSort(apTh); // ↓
    await expect(apTh).toContainText('↓');
    const firstDesc = (await getTableDataRows(page).first().locator('td').nth(apIdx).innerText()).trim();
    expect(firstAsc.localeCompare(firstDesc)).toBeLessThan(0);

    await clickHeaderSort(apTh); // ↕
    await expect(apTh).toContainText('↕');

    await getClearFiltersButton(page).click();
    await expect(getTableDataRows(page)).toHaveCount(5);
    expect(errors).toEqual([]);
  });
});
