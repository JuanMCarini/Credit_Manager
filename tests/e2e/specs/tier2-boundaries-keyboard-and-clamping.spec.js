import { test, expect } from '@playwright/test';
import { seedAuth } from '../fixtures/auth.js';
import { installMockApi } from '../fixtures/mockApi.js';
import { createSeedData } from '../fixtures/seedData.js';
import {
  getHeaderCell,
  getHeaderFilterTrigger,
  openHeaderFilterPopover,
  selectOnlyPopoverOptions,
  clickPopoverOption,
  expandDateTreeNode,
  applyColumnTextFilter,
  getClearFiltersButton,
  getTableDataRows,
  getClientCCModal,
  getCarteraPreviewModal,
  expectWithinViewport,
  clickHeaderSort,
  trackPageErrors,
  gotoRoute,
} from '../helpers/tableHelpers.js';

test.describe('Tier 2 — Edge Cases, Keyboard Shortcuts, Empty/(Vacíos) & Viewport Clamping', () => {
  test.describe('F1 Edge Cases: Keyboard, Cancel, Disabled Aceptar, (Vacíos), Mixed Dates', () => {
    test.beforeEach(async ({ page }) => {
      await seedAuth(page);
      await installMockApi(page);
    });

    test('T2-F1-1: Escape key closes List, Date, Number, and Text popovers discarding uncommitted changes', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/creditos');

      // List
      const listPop = await openHeaderFilterPopover(page, page, 'Estado');
      await selectOnlyPopoverOptions(listPop.popover, ['ACTIVO']);
      await page.keyboard.press('Escape');
      await expect(listPop.popover).toBeHidden();
      await expect(getTableDataRows(page)).toHaveCount(6);

      // Date
      const datePop = await openHeaderFilterPopover(page, page, 'Fecha Emisión');
      await clickPopoverOption(datePop.popover, '(Seleccionar todos)');
      await page.keyboard.press('Escape');
      await expect(datePop.popover).toBeHidden();
      await expect(getTableDataRows(page)).toHaveCount(6);

      // Number
      const numPop = await openHeaderFilterPopover(page, page, 'Capital Originado');
      await numPop.popover.locator('input[type="number"]').nth(0).fill('999999');
      await page.keyboard.press('Escape');
      await expect(numPop.popover).toBeHidden();
      await expect(getTableDataRows(page)).toHaveCount(6);

      // Text
      const textPop = await openHeaderFilterPopover(page, page, 'ID Externo');
      await textPop.popover.locator('input').first().fill('ZzzNoMatch');
      await page.keyboard.press('Escape');
      await expect(textPop.popover).toBeHidden();
      await expect(getTableDataRows(page)).toHaveCount(6);

      expect(errors).toEqual([]);
    });

    test('T2-F1-2: Enter key confirms valid filter selection inside popovers', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/creditos');

      const numPop = await openHeaderFilterPopover(page, page, 'Capital Originado');
      const minInput = numPop.popover.locator('input[type="number"]').nth(0);
      await minInput.fill('200000');
      await minInput.press('Enter');
      await expect(numPop.popover).toBeHidden();
      await expect(getTableDataRows(page)).toHaveCount(2);

      const textPop = await openHeaderFilterPopover(page, page, 'ID Externo');
      const txtInput = textPop.popover.locator('input').first();
      await txtInput.fill('EXT-102');
      await txtInput.press('Enter');
      await expect(textPop.popover).toBeHidden();
      await expect(getTableDataRows(page)).toHaveCount(1);

      expect(errors).toEqual([]);
    });

    test('T2-F1-3: Cancelar button discards pending edits and preserves prior filter state', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/creditos');

      // Apply initial filter Estado = ACTIVO
      const firstPop = await openHeaderFilterPopover(page, page, 'Estado');
      await selectOnlyPopoverOptions(firstPop.popover, ['ACTIVO']);
      await firstPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await expect(getTableDataRows(page)).toHaveCount(2);

      // Reopen, toggle MOROSO, then click Cancelar -> still 2 rows
      const secondPop = await openHeaderFilterPopover(page, page, 'Estado');
      await clickPopoverOption(secondPop.popover, 'MOROSO');
      await secondPop.popover.getByRole('button', { name: 'Cancelar', exact: true }).click();

      await expect(secondPop.popover).toBeHidden();
      await expect(getTableDataRows(page)).toHaveCount(2);
      expect(errors).toEqual([]);
    });

    test('T2-F1-4: Unchecking all options in ExcelListFilter and ExcelDateFilter disables Aceptar and blocks Enter', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/creditos');

      // ExcelListFilter
      const listPop = await openHeaderFilterPopover(page, page, 'Estado');
      await clickPopoverOption(listPop.popover, '(Seleccionar todos)');
      const listAceptar = listPop.popover.getByRole('button', { name: 'Aceptar', exact: true });
      await expect(listAceptar).toBeDisabled();
      await page.keyboard.press('Enter');
      await expect(listPop.popover).toBeVisible();
      await listPop.popover.getByRole('button', { name: 'Cancelar', exact: true }).click();

      // ExcelDateFilter
      const datePop = await openHeaderFilterPopover(page, page, 'Fecha Emisión');
      await clickPopoverOption(datePop.popover, '(Seleccionar todos)');
      const dateAceptar = datePop.popover.getByRole('button', { name: 'Aceptar', exact: true });
      await expect(dateAceptar).toBeDisabled();
      await page.keyboard.press('Enter');
      await expect(datePop.popover).toBeVisible();
      await datePop.popover.getByRole('button', { name: 'Cancelar', exact: true }).click();

      await expect(getTableDataRows(page)).toHaveCount(6);
      expect(errors).toEqual([]);
    });

    test('T2-F1-5: (Vacíos) appears for columns with null/empty/"-" values, filters strictly to empty rows, and is absent when none exist', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/creditos');

      // Estado has no empty values -> (Vacíos) must NOT appear
      const estadoPop = await openHeaderFilterPopover(page, page, 'Estado');
      await expect(estadoPop.popover.getByText('(Vacíos)')).toHaveCount(0);
      await estadoPop.popover.getByRole('button', { name: 'Cancelar', exact: true }).click();

      // 1er Vencimiento has "-" and null (credits 103 and 104) -> (Vacíos) MUST appear
      const vtoPop = await openHeaderFilterPopover(page, page, '1er Vencimiento');
      await expect(vtoPop.popover.getByText('(Vacíos)')).toBeVisible();
      await clickPopoverOption(vtoPop.popover, '(Seleccionar todos)');
      await clickPopoverOption(vtoPop.popover, '(Vacíos)');
      await vtoPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();

      await expect(getTableDataRows(page)).toHaveCount(2);
      expect(errors).toEqual([]);
    });

    test('T2-F1-6: ExcelDateFilter normalizes DD/MM/YYYY dates in ClientCCModal into Year > Month > Day tree without NaN/undefined', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/clientes');

      await page.locator('button[title="Ver Cuenta Corriente"]').first().click();
      const modal = getClientCCModal(page);
      await expect(modal).toBeVisible();

      const { popover } = await openHeaderFilterPopover(page, modal, 'Vto');
      await expect(popover).not.toContainText(/NaN|undefined/i);
      await expect(popover.getByText('2026')).toBeVisible();

      await clickPopoverOption(popover, '(Seleccionar todos)');
      await expandDateTreeNode(popover, '2026');
      await expandDateTreeNode(popover, '02');
      await clickPopoverOption(popover, '28');
      await popover.getByRole('button', { name: 'Aceptar', exact: true }).click();

      await expect(modal).toContainText('28/02/2026');
      await expect(modal).not.toContainText('15/04/2026');
      expect(errors).toEqual([]);
    });

    test('T2-F1-7: ExcelTextFilter (Vacíos) toggles cleanly, clears text input, shows (Vacíos) badge, and resets on Limpiar', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/creditos');

      // Credit 104 has ID Externo = ''
      const { trigger, popover } = await openHeaderFilterPopover(page, page, 'ID Externo');
      await expect(popover.getByText('(Vacíos)')).toBeVisible();

      const textInput = popover.locator('input[type="text"], input:not([type])').first();
      await textInput.fill('EXT-101');
      await clickPopoverOption(popover, '(Vacíos)');
      await expect(textInput).toHaveValue('');

      await popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await expect(trigger).toContainText('(Vacíos)');
      await expect(getTableDataRows(page)).toHaveCount(1);

      // Reopen via active trigger and click Limpiar
      const reopen = await openHeaderFilterPopover(page, page, 'ID Externo');
      await reopen.popover.getByRole('button', { name: 'Limpiar', exact: true }).click();
      await expect(trigger).toContainText('Todos');
      await expect(getTableDataRows(page)).toHaveCount(6);
      expect(errors).toEqual([]);
    });
  });

  test.describe('F2 Edge Cases: Numeric Bounds, Special Text, ID Types, __EMPTY__, Empty Dataset', () => {
    test('T2-F2-1: ExcelNumberRangeFilter handles min-only, max-only, zero boundary (min=0), and inverted min > max gracefully', async ({ page }) => {
      const errors = trackPageErrors(page);
      await seedAuth(page);
      await installMockApi(page);
      await gotoRoute(page, '/creditos');

      // min = 0, max = 0 -> matches credit 105 (Capital = 0)
      const pop1 = await openHeaderFilterPopover(page, page, 'Capital Originado');
      await pop1.popover.locator('input[type="number"]').nth(0).fill('0');
      await pop1.popover.locator('input[type="number"]').nth(1).fill('0');
      await pop1.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await expect(getTableDataRows(page)).toHaveCount(1);

      // max-only = 75000 -> matches 0, 20000, 75000 (3 rows)
      const pop2 = await openHeaderFilterPopover(page, page, 'Capital Originado');
      await pop2.popover.locator('input[type="number"]').nth(0).fill('');
      await pop2.popover.locator('input[type="number"]').nth(1).fill('75000');
      await pop2.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await expect(getTableDataRows(page)).toHaveCount(3);

      // min > max -> 0 rows + empty state, no crash
      const pop3 = await openHeaderFilterPopover(page, page, 'Capital Originado');
      await pop3.popover.locator('input[type="number"]').nth(0).fill('300000');
      await pop3.popover.locator('input[type="number"]').nth(1).fill('1000');
      await pop3.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await expect(getTableDataRows(page)).toHaveCount(0);
      await expect(page.locator('table tbody')).toContainText(/No hay|No se encontraron/i);

      expect(errors).toEqual([]);
    });

    test('T2-F2-2: Unified text filter handles accents, hyphens, apostrophes and resets when cleared', async ({ page }) => {
      const errors = trackPageErrors(page);
      await seedAuth(page);
      await installMockApi(page);
      await gotoRoute(page, '/clientes');

      await applyColumnTextFilter(page, page, 'Apellido', 'García-López');
      await expect(getTableDataRows(page)).toHaveCount(1);

      await applyColumnTextFilter(page, page, 'Apellido', "O'Connor");
      await expect(getTableDataRows(page)).toHaveCount(1);

      await applyColumnTextFilter(page, page, 'Apellido', 'Pérez');
      await expect(getTableDataRows(page)).toHaveCount(1);

      await getClearFiltersButton(page).click();
      await expect(getTableDataRows(page)).toHaveCount(5);
      expect(errors).toEqual([]);
    });

    test('T2-F2-3: BalancesPage matches numeric ID Credito cleanly after Consultar Reporte', async ({ page }) => {
      const errors = trackPageErrors(page);
      await seedAuth(page);
      await installMockApi(page);
      await gotoRoute(page, '/balances');

      await page.getByRole('button', { name: /Consultar Reporte/i }).click();
      await expect(getHeaderCell(page, 'ID Crédito')).toBeVisible();
      await expect(getTableDataRows(page)).toHaveCount(4);

      const { popover } = await openHeaderFilterPopover(page, page, 'ID Crédito');
      await selectOnlyPopoverOptions(popover, ['101']);
      await popover.getByRole('button', { name: 'Aceptar', exact: true }).click();

      await expect(getTableDataRows(page)).toHaveCount(2);
      expect(errors).toEqual([]);
    });

    test('T2-F2-4: Server-side tables emit __EMPTY__ token for (Vacíos) on empty dates and null conceptos', async ({ page }) => {
      const errors = trackPageErrors(page);
      await seedAuth(page);
      await installMockApi(page);

      // CollectionsListPage Fecha Vto (Vacíos)
      await gotoRoute(page, '/cobranzas');
      const vtoPop = await openHeaderFilterPopover(page, page, 'Fecha Vto');
      await expect(vtoPop.popover.getByText('(Vacíos)')).toBeVisible();
      await clickPopoverOption(vtoPop.popover, '(Seleccionar todos)');
      await clickPopoverOption(vtoPop.popover, '(Vacíos)');

      const cobReq = page.waitForRequest((req) =>
        req.url().includes('/api/v1/cobranzas') && req.url().includes('vto_dates=__EMPTY__'),
      );
      await vtoPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await cobReq;
      await expect(getTableDataRows(page)).toHaveCount(1);

      // BancosTab Concepto (Vacíos)
      await gotoRoute(page, '/bancos');
      await page.getByRole('button', { name: /Movimientos por Cuenta/i }).click();
      const conPop = await openHeaderFilterPopover(page, page, 'Concepto');
      await expect(conPop.popover.getByText('(Vacíos)')).toBeVisible();
      await clickPopoverOption(conPop.popover, '(Seleccionar todos)');
      await clickPopoverOption(conPop.popover, '(Vacíos)');

      const movReq = page.waitForRequest((req) =>
        req.url().includes('/api/finanzas/movimientos') && req.url().includes('concepto_nombre=__EMPTY__'),
      );
      await conPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await movReq;
      await expect(getTableDataRows(page)).toHaveCount(1);

      expect(errors).toEqual([]);
    });

    test('T2-F2-5: Empty dataset keeps headers, Limpiar Filtros, and empty-state row intact without JS errors', async ({ page }) => {
      const errors = trackPageErrors(page);
      await seedAuth(page);
      await installMockApi(page, { emptyCreditos: true });
      await gotoRoute(page, '/creditos');

      await expect(getHeaderCell(page, 'ID')).toBeVisible();
      await expect(getClearFiltersButton(page)).toBeVisible();
      await expect(page.locator('table tbody')).toContainText(/No hay créditos/i);

      await getClearFiltersButton(page).click();
      await expect(getHeaderCell(page, 'Capital Originado')).toBeVisible();
      expect(errors).toEqual([]);
    });
  });

  test.describe('F3: Viewport Edge Clamping', () => {
    test.beforeEach(async ({ page }) => {
      await seedAuth(page);
      await installMockApi(page);
    });

    test('T2-F3-1: Rightmost column popover (1er Vencimiento) clamps cleanly inside 1280px viewport width', async ({ page }) => {
      const errors = trackPageErrors(page);
      await page.setViewportSize({ width: 1280, height: 720 });
      await gotoRoute(page, '/creditos');

      await page.locator('.table-responsive').evaluate((el) => {
        el.scrollLeft = el.scrollWidth;
      });

      const { popover } = await openHeaderFilterPopover(page, page, '1er Vencimiento');
      await expectWithinViewport(page, popover);
      expect(errors).toEqual([]);
    });

    test('T2-F3-2: Near-bottom table header flips upward or clamps within 720px viewport height', async ({ page }) => {
      const errors = trackPageErrors(page);
      await page.setViewportSize({ width: 1280, height: 500 });
      await gotoRoute(page, '/creditos');

      const th = getHeaderCell(page, 'Estado');
      const box = await th.boundingBox();
      await page.evaluate((y) => window.scrollTo(0, Math.max(0, y - 420)), box.y);

      const { popover } = await openHeaderFilterPopover(page, page, 'Estado');
      await expectWithinViewport(page, popover);
      expect(errors).toEqual([]);
    });

    test('T2-F3-3: Narrow 768px viewport clamps leftmost and rightmost popovers inside [0, 768]', async ({ page }) => {
      const errors = trackPageErrors(page);
      await page.setViewportSize({ width: 768, height: 720 });
      await gotoRoute(page, '/creditos');

      const leftPop = await openHeaderFilterPopover(page, page, 'ID');
      await expectWithinViewport(page, leftPop.popover);
      await leftPop.popover.getByRole('button', { name: 'Cancelar', exact: true }).click();

      await page.locator('.table-responsive').evaluate((el) => {
        el.scrollLeft = el.scrollWidth;
      });
      const rightPop = await openHeaderFilterPopover(page, page, '1er Vencimiento');
      await expectWithinViewport(page, rightPop.popover);
      expect(errors).toEqual([]);
    });

    test('T2-F3-4: Inside CarteraPreviewModal, filter popover stays above modal and clamped inside viewport', async ({ page }) => {
      const errors = trackPageErrors(page);
      await page.setViewportSize({ width: 1024, height: 640 });
      await gotoRoute(page, '/operaciones-cartera');

      await page.locator('button[title="Ver Detalles"]').first().click();
      const modal = getCarteraPreviewModal(page);
      await expect(modal).toBeVisible();

      const { popover } = await openHeaderFilterPopover(page, modal, 'Valor Actual');
      await expectWithinViewport(page, popover);
      expect(errors).toEqual([]);
    });

    test('T2-F3-5: Scrolling table container horizontally while popover is open keeps popover inside viewport or closes cleanly', async ({ page }) => {
      const errors = trackPageErrors(page);
      await page.setViewportSize({ width: 1280, height: 720 });
      await gotoRoute(page, '/creditos');

      const { popover } = await openHeaderFilterPopover(page, page, 'Estado');
      await page.locator('.table-responsive').evaluate((el) => {
        el.scrollLeft += 200;
      });
      if (await popover.isVisible()) {
        await expectWithinViewport(page, popover);
      }
      expect(errors).toEqual([]);
    });
  });

  test.describe('F8: Server-Side Edge Cases', () => {
    let api;
    test.beforeEach(async ({ page }) => {
      await seedAuth(page);
      api = await installMockApi(page);
    });

    test('T2-F8-1: CollectionsListPage Fecha Pago filter emits pago_dates and updates global_totals', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/cobranzas');

      const { popover } = await openHeaderFilterPopover(page, page, 'Fecha Pago');
      await clickPopoverOption(popover, '(Seleccionar todos)');
      await expandDateTreeNode(popover, '2026');
      await expandDateTreeNode(popover, '03');
      await clickPopoverOption(popover, '05');

      const reqPromise = page.waitForRequest((req) =>
        req.url().includes('/api/v1/cobranzas') && req.url().includes('pago_dates=2026-03-05'),
      );
      await popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await reqPromise;

      await expect(getTableDataRows(page)).toHaveCount(2);
      await expect(page.locator('table tfoot')).toContainText('15.630');
      expect(errors).toEqual([]);
    });

    test('T2-F8-2: CollectionsListPage Limpiar Filtros (N) resets ProcesoID and column filters and refetches unfiltered list', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/cobranzas');

      const procSelect = page.locator('select').first();
      await procSelect.selectOption('12');

      const { popover } = await openHeaderFilterPopover(page, page, 'Tipo');
      await selectOnlyPopoverOptions(popover, ['COMUN']);
      await popover.getByRole('button', { name: 'Aceptar', exact: true }).click();

      const clearBtn = getClearFiltersButton(page);
      await expect(clearBtn).toBeVisible();
      await expect(clearBtn).toContainText(/\([12]\)/);

      api.clearRequests();
      await clearBtn.click();
      await page.waitForLoadState('networkidle');

      await expect(getTableDataRows(page)).toHaveCount(5);
      const lastReq = api.getLastRequest('/api/v1/cobranzas');
      expect(lastReq.params.tipo).toBeUndefined();
      expect(lastReq.params.proceso_id).toBeUndefined();
      expect(errors).toEqual([]);
    });

    test('T2-F8-3: BancosTab switching Cuenta Bancaria re-queries with new cuenta_id and updates rows', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/bancos');
      await page.getByRole('button', { name: /Movimientos por Cuenta/i }).click();

      await expect(page.locator('table tbody')).toContainText('Cobranza Marzo Lote 12');

      const cuentaSelect = page.locator('select').first();
      const reqPromise = page.waitForRequest((req) =>
        req.url().includes('/api/finanzas/movimientos') && req.url().includes('cuenta_id=2'),
      );
      await cuentaSelect.selectOption('2');
      await reqPromise;

      await expect(page.locator('table tbody')).toContainText('Recaudación Nación');
      await expect(getTableDataRows(page)).toHaveCount(1);
      expect(errors).toEqual([]);
    });

    test('T2-F8-4: BancosTab server-side sorting emits sort_by and sort_dir and cycles ↕ -> ↑ -> ↓', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/bancos');
      await page.getByRole('button', { name: /Movimientos por Cuenta/i }).click();

      const ingTh = getHeaderCell(page, 'Ingreso');
      await expect(ingTh).toContainText('↕');

      const ascReq = page.waitForRequest((req) =>
        req.url().includes('/api/finanzas/movimientos') && req.url().includes('sort_dir=asc'),
      );
      await clickHeaderSort(ingTh);
      await ascReq;
      await expect(ingTh).toContainText('↑');

      const descReq = page.waitForRequest((req) =>
        req.url().includes('/api/finanzas/movimientos') && req.url().includes('sort_dir=desc'),
      );
      await clickHeaderSort(ingTh);
      await descReq;
      await expect(ingTh).toContainText('↓');

      expect(errors).toEqual([]);
    });

    test('T2-F8-5: CollectionsListPage server-side sorting emits sort_by & sort_dir while preserving active filters', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/cobranzas');

      const { popover } = await openHeaderFilterPopover(page, page, 'Tipo');
      await selectOnlyPopoverOptions(popover, ['COMUN', 'ANTICIPO']);
      await popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await page.waitForLoadState('networkidle');

      const capTh = getHeaderCell(page, 'Capital');
      const sortReqPromise = page.waitForRequest((req) =>
        req.url().includes('/api/v1/cobranzas') &&
        req.url().includes('sort_by=') &&
        req.url().includes('tipo='),
      );
      await clickHeaderSort(capTh);
      const sortReq = await sortReqPromise;
      const sp = new URL(sortReq.url()).searchParams;
      expect(sp.get('sort_dir')).toMatch(/^(asc|desc)$/);
      expect(sp.get('tipo')).toContain('COMUN');
      expect(errors).toEqual([]);
    });

    test('T2-F8-6: CollectionsListPage handles available_proceso_ids with __EMPTY__ and multi-token proceso_id filtering', async ({ page }) => {
      const errors = trackPageErrors(page);
      const customSeed = createSeedData();
      customSeed.cobranzas[4]['Proceso ID'] = null;
      await seedAuth(page);
      await installMockApi(page, { seed: customSeed });

      const respPromise = page.waitForResponse((res) =>
        res.url().includes('/api/v1/cobranzas') && res.status() === 200,
      );
      await gotoRoute(page, '/cobranzas');
      const resp = await respPromise;
      const body = await resp.json();
      expect(body.available_proceso_ids).toEqual(['12', '13', '__EMPTY__']);

      // Filter Lote column if rendered with ExcelListFilter, or verify trigger renders cleanly
      const procTh = getHeaderCell(page, /^Lote\b/i);
      await expect(procTh).toBeVisible();
      const procTrigger = getHeaderFilterTrigger(procTh);
      if ((await procTrigger.count()) > 0) {
        const procPop = await openHeaderFilterPopover(page, page, /^Lote\b/i);
        await expect(procPop.popover.getByText('(Vacíos)')).toBeVisible();
        await clickPopoverOption(procPop.popover, '(Seleccionar todos)');
        await clickPopoverOption(procPop.popover, '(Vacíos)');
        await procPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
        await expect(getTableDataRows(page)).toHaveCount(1);
      }

      expect(errors).toEqual([]);
    });

    test('T2-F8-7: CarteraPreviewModal in COMPRA mode clamps popovers inside viewport and exposes standardized controls across 3 tabs', async ({ page }) => {
      const errors = trackPageErrors(page);
      await page.setViewportSize({ width: 1024, height: 640 });
      await gotoRoute(page, '/operaciones-cartera');

      // Row 2 is COMPRA ("Cartera Compra Febrero")
      const compraRow = page.locator('table tbody tr', { hasText: 'Cartera Compra Febrero' });
      await compraRow.locator('button[title="Ver Detalles"]').first().click();

      const modal = getCarteraPreviewModal(page);
      await expect(modal).toBeVisible();
      await expect(modal).toContainText(/Compra de Cartera/i);

      const vaPop = await openHeaderFilterPopover(page, modal, 'Valor Actual');
      await expectWithinViewport(page, vaPop.popover);
      await vaPop.popover.getByRole('button', { name: 'Cancelar', exact: true }).click();

      await modal.getByRole('button', { name: /Créditos/i }).click();
      await expect(getTableDataRows(modal)).toHaveCount(3);
      await modal.getByRole('button', { name: /Cuotas/i }).click();
      await expect(getTableDataRows(modal)).toHaveCount(3);

      expect(errors).toEqual([]);
    });
  });
});
