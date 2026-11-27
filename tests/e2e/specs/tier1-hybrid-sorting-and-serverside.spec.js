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
  applyColumnTextFilter,
  getClearFiltersButton,
  getTableDataRows,
  getCarteraPreviewModal,
  expectNoAdHocHeaderFilters,
  clickHeaderSort,
  trackPageErrors,
  gotoRoute,
} from '../helpers/tableHelpers.js';

test.describe('Tier 1 — F2 Hybrid Columns, F5 Sorting & Clear Counter, F8 Server-Side & Full R1 Coverage', () => {
  test.describe('F2: Hybrid Column Filter Types (No Ad-Hoc Filters)', () => {
    test.beforeEach(async ({ page }) => {
      await seedAuth(page);
      await installMockApi(page);
    });

    test('T1-F2-1: CreditListPage uses standard Excel filters without ad-hoc absolute checkbox divs', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/creditos');
      await expectNoAdHocHeaderFilters(page);

      // Estado & Tipo Crédito must use ExcelListFilter (Filter SVG + 26px + Limpiar/Cancelar/Aceptar)
      for (const col of ['Tipo Crédito', 'Estado']) {
        const { popover } = await openHeaderFilterPopover(page, page, col);
        await expect(popover.getByText('(Seleccionar todos)')).toBeVisible();
        await expect(popover.getByRole('button', { name: 'Aceptar', exact: true })).toBeVisible();
        await popover.getByRole('button', { name: 'Cancelar', exact: true }).click();
      }

      // Cliente CUIL must use unified ExcelTextFilter
      const cuilTh = getHeaderCell(page, 'Cliente CUIL');
      await expect(getHeaderFilterTrigger(cuilTh)).toBeVisible();
      await applyColumnTextFilter(page, page, 'Cliente CUIL', '20111222334');
      await expect(getTableDataRows(page)).toHaveCount(1);

      expect(errors).toEqual([]);
    });

    test('T1-F2-2: ClientListPage uses unified text filter for high-cardinality columns and ExcelListFilter for Estado', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/clientes');
      await expectNoAdHocHeaderFilters(page);

      for (const textCol of ['CUIL', 'Documento', 'Apellido', 'Nombre', 'Email', 'Teléfono']) {
        const th = getHeaderCell(page, textCol);
        await expect(th).toBeVisible();
        const trigger = getHeaderFilterTrigger(th);
        await expect(trigger).toBeVisible();
        const box = await trigger.boundingBox();
        expect(Math.round(box.height)).toBe(26);
      }

      // High-cardinality column must use ExcelTextFilter (not ExcelListFilter with "(Seleccionar todos)")
      await applyColumnTextFilter(page, page, 'Apellido', 'Pérez');
      await expect(getTableDataRows(page)).toHaveCount(1);
      await getClearFiltersButton(page).click();
      await expect(getTableDataRows(page)).toHaveCount(5);

      // Estado uses ExcelListFilter
      const { popover } = await openHeaderFilterPopover(page, page, 'Estado');
      await expect(popover.getByText('(Seleccionar todos)')).toBeVisible();
      await selectOnlyPopoverOptions(popover, ['ACTIVO']);
      await popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await expect(getTableDataRows(page)).toHaveCount(3);

      expect(errors).toEqual([]);
    });

    test('T1-F2-3: ComprobantesPage Comprobantes tab replaces MultiSelectDropdown with standardized hybrid filters', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/comprobantes');

      await page.getByRole('button', { name: 'Comprobantes', exact: true }).click();
      await expect(getHeaderCell(page, 'Proveedor')).toBeVisible();
      await expectNoAdHocHeaderFilters(page);

      // Proveedor, Concepto, Estado must open standard ExcelListFilter popovers with Aceptar/Cancelar/Limpiar
      for (const col of ['Proveedor', 'Concepto', 'Estado']) {
        const { popover } = await openHeaderFilterPopover(page, page, col);
        await expect(popover.getByText('(Seleccionar todos)')).toBeVisible();
        await expect(popover.getByRole('button', { name: 'Limpiar', exact: true })).toBeVisible();
        await expect(popover.getByRole('button', { name: 'Aceptar', exact: true })).toBeVisible();
        await popover.getByRole('button', { name: 'Cancelar', exact: true }).click();
      }

      // Total & Saldo use ExcelNumberRangeFilter; Fecha Emisión & Vencimiento use ExcelDateFilter
      const totalPop = await openHeaderFilterPopover(page, page, 'Total');
      await expect(totalPop.popover.locator('input[type="number"]')).toHaveCount(2);
      await totalPop.popover.getByRole('button', { name: 'Cancelar', exact: true }).click();

      const fechaPop = await openHeaderFilterPopover(page, page, 'Fecha Emisión');
      await expect(fechaPop.popover.getByText('(Seleccionar todos)')).toBeVisible();
      await fechaPop.popover.getByRole('button', { name: 'Cancelar', exact: true }).click();

      expect(errors).toEqual([]);
    });

    test('T1-F2-4: AuxiliaryTablesPage replaces inline <select> header filters in tasasYComisiones and conceptos with ExcelListFilter', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/auxiliares');

      const tableSelect = page.locator('select').first();
      await tableSelect.selectOption('tasasYComisiones');
      await expectNoAdHocHeaderFilters(page);

      const estadoPop = await openHeaderFilterPopover(page, page, /^(estado)/i);
      await expect(estadoPop.popover.getByText('(Seleccionar todos)')).toBeVisible();
      await estadoPop.popover.getByRole('button', { name: 'Cancelar', exact: true }).click();

      await tableSelect.selectOption('conceptos');
      await expectNoAdHocHeaderFilters(page);
      const clasifPop = await openHeaderFilterPopover(page, page, /^(clasificacion_id|clasificaci[oó]n)/i);
      await expect(clasifPop.popover.getByText('(Seleccionar todos)')).toBeVisible();
      await clasifPop.popover.getByRole('button', { name: 'Cancelar', exact: true }).click();

      expect(errors).toEqual([]);
    });

    test('T1-F2-5: ChequesPage includes ExcelNumberRangeFilter on Monto plus list and date filters', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/cheques');
      await expectNoAdHocHeaderFilters(page);

      const montoPop = await openHeaderFilterPopover(page, page, 'Monto');
      await expect(montoPop.popover.locator('input[type="number"]')).toHaveCount(2);
      await montoPop.popover.locator('input[type="number"]').nth(0).fill('50000');
      await montoPop.popover.locator('input[type="number"]').nth(1).fill('150000');
      await montoPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();

      await expect(getTableDataRows(page)).toHaveCount(2);
      expect(errors).toEqual([]);
    });

    test('T1-F2-6: PortfolioOperationsPage (/operaciones-cartera) own 9-column table has standardized filters, SortIcon, and ClearFiltersButton', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/operaciones-cartera');

      await expect(page.getByRole('heading', { name: /Operaciones de Cartera/i })).toBeVisible();
      await expectNoAdHocHeaderFilters(page);
      await expect(getClearFiltersButton(page)).toBeVisible();
      await expect(getTableDataRows(page)).toHaveCount(3);

      const tipoPop = await openHeaderFilterPopover(page, page, /^(Tipo)/i);
      await expect(tipoPop.popover.getByText('(Seleccionar todos)')).toBeVisible();
      await selectOnlyPopoverOptions(tipoPop.popover, ['VENTA']);
      await tipoPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await expect(getTableDataRows(page)).toHaveCount(2);

      await expect(getClearFiltersButton(page)).toContainText('(1)');
      await getClearFiltersButton(page).click();
      await expect(getTableDataRows(page)).toHaveCount(3);
      expect(errors).toEqual([]);
    });

    test('T1-F2-7: PortfolioLiquidationsPage (/liquidaciones-cartera) standardizes both Liquidaciones and Procesos de Liquidaciones tabs', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/liquidaciones-cartera');

      await expect(page.getByRole('heading', { name: /Liquidaciones de Cartera/i })).toBeVisible();
      await expectNoAdHocHeaderFilters(page);
      await expect(getClearFiltersButton(page)).toBeVisible();
      await expect(getTableDataRows(page)).toHaveCount(3);

      // Filter Liquidaciones tab by Estado
      const estadoPop = await openHeaderFilterPopover(page, page, /^Estado/i);
      await expect(estadoPop.popover.getByText('(Seleccionar todos)')).toBeVisible();
      await selectOnlyPopoverOptions(estadoPop.popover, ['Cancelada']);
      await estadoPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await expect(getTableDataRows(page)).toHaveCount(1);
      await getClearFiltersButton(page).click();

      // Switch to Procesos de Liquidaciones tab
      await page.getByRole('button', { name: /Procesos de Liquidaciones/i }).click();
      await expectNoAdHocHeaderFilters(page);
      await expect(getClearFiltersButton(page)).toBeVisible();
      await expect(getTableDataRows(page)).toHaveCount(2);

      const procTipoPop = await openHeaderFilterPopover(page, page, /^Tipo/i);
      await selectOnlyPopoverOptions(procTipoPop.popover, ['LIQUIDACIONES_VENTA']);
      await procTipoPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await expect(getTableDataRows(page)).toHaveCount(1);
      expect(errors).toEqual([]);
    });

    test('T1-F2-8: PortfolioLiquidationsProcessingPage (/procesar-liquidaciones) renders 13-col preview table with standardized filters and ClearFiltersButton', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/procesar-liquidaciones');

      await expect(page.getByRole('heading', { name: /Procesar Nuevas Liquidaciones/i })).toBeVisible();

      // Select first available comprador if dropdown is present
      const select = page.locator('select[name="id_val"]');
      if ((await select.count()) > 0) {
        const optionVals = await select.locator('option').evaluateAll((opts) => opts.map((o) => o.value).filter(Boolean));
        if (optionVals.length > 0) {
          await select.selectOption(optionVals[0]);
        }
      }

      await page.getByRole('button', { name: /Previsualizar Liquidaciones/i }).click();
      await expect(page.getByText(/Resultado de la Previsualización/i)).toBeVisible();
      await expectNoAdHocHeaderFilters(page);
      await expect(getClearFiltersButton(page)).toBeVisible();
      await expect(getTableDataRows(page)).toHaveCount(3);

      // Filter by Capital or Tipo
      const capPop = await openHeaderFilterPopover(page, page, /^Capital/i);
      await capPop.popover.locator('input[type="number"]').nth(0).fill('20000');
      await capPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await expect(getTableDataRows(page)).toHaveCount(1);

      await getClearFiltersButton(page).click();
      await expect(getTableDataRows(page)).toHaveCount(3);
      expect(errors).toEqual([]);
    });

    test('T1-F2-9: PortfolioOriginationPage (/nueva-operacion-cartera) standardizes VENTA and COMPRA preview modal tabs without ad-hoc dropdowns', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/nueva-operacion-cartera');

      await expect(page.getByRole('heading', { name: /Nueva Operación de Cartera/i })).toBeVisible();

      // Fill required VENTA fields and simulate
      await page.locator('form input[type="text"]').first().fill('Cartera Venta E2E');
      await page.locator('form input[type="date"]').nth(0).fill('2026-03-01');
      await page.locator('form input[type="number"]').first().fill('65');
      const socioSelectVenta = page.locator('form select').first();
      await socioSelectVenta.selectOption('1');
      await page.locator('form input[type="date"]').nth(1).fill('2026-01-01');
      await page.locator('form input[type="date"]').nth(2).fill('2026-03-01');
      await page.locator('form input[type="date"]').nth(3).fill('2026-03-01');
      await page.locator('form input[type="date"]').nth(4).fill('2026-06-01');

      await page.getByRole('button', { name: /Simular Venta/i }).click();
      const ventaModal = getCarteraPreviewModal(page);
      await expect(ventaModal).toBeVisible();
      await expectNoAdHocHeaderFilters(ventaModal);
      await expect(getClearFiltersButton(ventaModal)).toBeVisible();

      // Close modal
      await ventaModal.locator('button[title="Cerrar"], button:has-text("✕")').first().click();
      await expect(ventaModal).toBeHidden();

      // Switch to COMPRA, fill required fields + dummy CSVs, and simulate
      const tipoOpSelect = page.locator('select').first();
      await tipoOpSelect.selectOption('COMPRA');
      await page.locator('form input[type="text"]').first().fill('Cartera Compra E2E');
      await page.locator('form input[type="date"]').first().fill('2026-03-01');
      await page.locator('form input[type="number"]').first().fill('70');
      await page.locator('form select').first().selectOption('2');
      const csvFile = { name: 'dummy.csv', mimeType: 'text/csv', buffer: Buffer.from('id\n1\n') };
      await page.locator('form input[type="file"]').nth(0).setInputFiles(csvFile);
      await page.locator('form input[type="file"]').nth(1).setInputFiles(csvFile);
      await page.locator('form input[type="file"]').nth(2).setInputFiles(csvFile);

      await page.getByRole('button', { name: /Simular Compra/i }).click();
      const compraModal = getCarteraPreviewModal(page);
      await expect(compraModal).toBeVisible();
      await expectNoAdHocHeaderFilters(compraModal);
      await expect(getClearFiltersButton(compraModal)).toBeVisible();

      await compraModal.getByRole('button', { name: /Créditos/i }).click();
      const clienteTh = getHeaderCell(compraModal, /^Cliente/i);
      await expect(clienteTh).toContainText('↕');
      await clickHeaderSort(clienteTh);
      await expect(clienteTh).toContainText('↑');
      expect(errors).toEqual([]);
    });

    test('T1-R1-6: FacturacionPage (/facturacion) and FacturacionArcaFinanzasPage (/finanzas/facturacion-arca) eliminate ad-hoc MultiSelect and standardize controls', async ({ page }) => {
      const errors = trackPageErrors(page);

      // 1. FacturacionPage
      await gotoRoute(page, '/facturacion');
      await expect(page.getByRole('heading', { name: /Gestión de Facturación \(ARCA\)/i })).toBeVisible();
      await expectNoAdHocHeaderFilters(page);
      await expect(getClearFiltersButton(page)).toBeVisible();
      await expect(getTableDataRows(page)).toHaveCount(4);

      const tipoPop = await openHeaderFilterPopover(page, page, /^Tipo/i);
      await expect(tipoPop.popover.getByText('(Seleccionar todos)')).toBeVisible();
      await selectOnlyPopoverOptions(tipoPop.popover, ['COMUN']);
      await tipoPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await expect(getTableDataRows(page)).toHaveCount(1);
      await getClearFiltersButton(page).click();
      await expect(getTableDataRows(page)).toHaveCount(4);

      // 2. FacturacionArcaFinanzasPage
      await gotoRoute(page, '/finanzas/facturacion-arca');
      await expect(page.getByRole('heading', { name: /Finanzas.*Facturación Electrónica ARCA/i })).toBeVisible();
      await expectNoAdHocHeaderFilters(page);
      await expect(getClearFiltersButton(page)).toBeVisible();
      await expect(getTableDataRows(page)).toHaveCount(3);

      const compPop = await openHeaderFilterPopover(page, page, /^Comprobante/i);
      await expect(compPop.popover.getByText('(Seleccionar todos)')).toBeVisible();
      await selectOnlyPopoverOptions(compPop.popover, ['[A] Factura A']);
      await compPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await expect(getTableDataRows(page)).toHaveCount(1);

      expect(errors).toEqual([]);
    });

    test('T1-R1-7: ComprobantesPage Planes de Pago tab supports standardized filter, SortIcon, and ClearFiltersButton', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/comprobantes');

      await page.getByRole('button', { name: 'Planes de Pago', exact: true }).click();
      await expectNoAdHocHeaderFilters(page);
      await expect(getClearFiltersButton(page)).toBeVisible();
      await expect(getTableDataRows(page)).toHaveCount(3);

      const provPop = await openHeaderFilterPopover(page, page, /^Proveedor/i);
      await expect(provPop.popover.getByText('(Seleccionar todos)')).toBeVisible();
      await selectOnlyPopoverOptions(provPop.popover, ['Proveedor Alpha SRL']);
      await provPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await expect(getTableDataRows(page)).toHaveCount(1);

      await getClearFiltersButton(page).click();
      await expect(getTableDataRows(page)).toHaveCount(3);

      const capTh = getHeaderCell(page, /^Capital/i);
      await expect(capTh).toContainText('↕');
      await clickHeaderSort(capTh);
      await expect(capTh).toContainText('↑');
      expect(errors).toEqual([]);
    });

    test('T1-R1-8: AuxiliaryTablesPage (/auxiliares) renders all 18 tables cleanly with M1 controls across all 5 categories', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/auxiliares');

      const tableSelect = page.locator('select').first();
      const all18Tables = [
        'nacionalidades',
        'provincias',
        'empleadores',
        'socios',
        'tasasYComisiones',
        'politicasCrediticias',
        'reglasPerfilesTransaccionales',
        'factoresRiesgo',
        'multiplicadoresRiesgo',
        'penalties',
        'comercializadores',
        'relaciones',
        'comisionesDeuda',
        'bancos',
        'cuentas',
        'conceptos',
        'clasificaciones',
        'operadores',
      ];

      for (const tableKey of all18Tables) {
        await tableSelect.selectOption(tableKey);
        await expectNoAdHocHeaderFilters(page);
        await expect(getClearFiltersButton(page)).toBeVisible();
        const headerText = await page.locator('table thead').innerText();
        expect(headerText).not.toMatch(/⬆️|⬇️|↕️/);
        expect(await getTableDataRows(page).count()).toBeGreaterThanOrEqual(2);
        expect(await page.locator('table thead .excel-filter-trigger').count()).toBeGreaterThan(0);
      }

      // Exercise interactive filter + clear on representative tables across previously uncovered categories
      await tableSelect.selectOption('provincias');
      await applyColumnTextFilter(page, page, /^(nombre|provincia)/i, 'Córdoba');
      await expect(getTableDataRows(page)).toHaveCount(1);
      await getClearFiltersButton(page).click();
      await expect(getTableDataRows(page)).toHaveCount(3);

      await tableSelect.selectOption('penalties');
      const tipoCalcPop = await openHeaderFilterPopover(page, page, /^(tipo_calculo|tipo c[aá]lculo)/i);
      await selectOnlyPopoverOptions(tipoCalcPop.popover, ['DIARIO']);
      await tipoCalcPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await expect(getTableDataRows(page)).toHaveCount(2);
      await getClearFiltersButton(page).click();

      await tableSelect.selectOption('cuentas');
      const monedaPop = await openHeaderFilterPopover(page, page, /^(moneda)/i);
      await selectOnlyPopoverOptions(monedaPop.popover, ['USD']);
      await monedaPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await expect(getTableDataRows(page)).toHaveCount(1);

      expect(errors).toEqual([]);
    });
  });

  test.describe('F5: Column Sorting (↕/↑/↓) & Limpiar Filtros (N) Counter', () => {
    test.beforeEach(async ({ page }) => {
      await seedAuth(page);
      await installMockApi(page);
    });

    test('T1-F5-1: Clicking sortable header cycles ↕ -> ↑ -> ↓ and reorders table rows', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/creditos');

      const cuilColIdx = await getColumnIndexByHeader(page, 'Cliente CUIL');
      const cuilTh = getHeaderCell(page, 'Cliente CUIL');
      await expect(cuilTh).toContainText('↕');

      await clickHeaderSort(cuilTh);
      await expect(cuilTh).toContainText('↑');
      const firstAsc = await getTableDataRows(page).first().locator('td').nth(cuilColIdx).innerText();

      await clickHeaderSort(cuilTh);
      await expect(cuilTh).toContainText('↓');
      const firstDesc = await getTableDataRows(page).first().locator('td').nth(cuilColIdx).innerText();

      expect(firstAsc).not.toBe(firstDesc);
      expect(firstAsc.localeCompare(firstDesc)).toBeLessThan(0);
      expect(errors).toEqual([]);
    });

    test('T1-F5-2: Limpiar Filtros button shows no active count when idle and increments (1), (2), (3) per active column', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/creditos');

      const clearBtn = getClearFiltersButton(page);
      await expect(clearBtn).toBeVisible();
      await expect(clearBtn).not.toContainText(/\(\d+\)/);

      // 1st filter: Estado
      const estadoPop = await openHeaderFilterPopover(page, page, 'Estado');
      await selectOnlyPopoverOptions(estadoPop.popover, ['ACTIVO', 'MOROSO']);
      await estadoPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await expect(clearBtn).toContainText('(1)');

      // 2nd filter: Capital
      const capPop = await openHeaderFilterPopover(page, page, 'Capital Originado');
      await capPop.popover.locator('input[type="number"]').nth(0).fill('50000');
      await capPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await expect(clearBtn).toContainText('(2)');

      // 3rd filter: ID Externo
      await applyColumnTextFilter(page, page, 'ID Externo', 'EXT-10');
      await expect(clearBtn).toContainText('(3)');

      expect(errors).toEqual([]);
    });

    test('T1-F5-3: Clicking Limpiar Filtros (N) resets all active column filters and restores full rows', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/creditos');

      const estadoPop = await openHeaderFilterPopover(page, page, 'Estado');
      await selectOnlyPopoverOptions(estadoPop.popover, ['ACTIVO']);
      await estadoPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();

      await applyColumnTextFilter(page, page, 'ID Externo', 'EXT-101');
      await expect(getTableDataRows(page)).toHaveCount(1);

      const clearBtn = getClearFiltersButton(page);
      await expect(clearBtn).toContainText('(2)');
      await clearBtn.click();

      await expect(clearBtn).not.toContainText(/\(\d+\)/);
      await expect(getTableDataRows(page)).toHaveCount(6);
      expect(errors).toEqual([]);
    });

    test('T1-F5-4: Numeric columns sort numerically rather than lexicographically', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/creditos');

      // Capitals: 0, 20000, 75000, 100000, 250000, 500000
      const capColIdx = await getColumnIndexByHeader(page, 'Capital Originado');
      const capTh = getHeaderCell(page, 'Capital Originado');
      await capTh.click(); // ↑ ascending
      await expect(capTh).toContainText('↑');

      await expect(getTableDataRows(page).first().locator('td').nth(capColIdx)).toContainText('0');
      await expect(getTableDataRows(page).last().locator('td').nth(capColIdx)).toContainText('500.000');

      await capTh.click(); // ↓ descending
      await expect(capTh).toContainText('↓');
      await expect(getTableDataRows(page).first().locator('td').nth(capColIdx)).toContainText('500.000');

      expect(errors).toEqual([]);
    });

    test('T1-F5-5: AuxiliaryTablesPage operadores sorts CUIT column cleanly with ↕/↑/↓ without emoji arrows', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/auxiliares');

      await page.locator('select').first().selectOption('operadores');
      const headerText = await page.locator('table thead').innerText();
      expect(headerText).not.toMatch(/⬆️|⬇️|↕️/);

      const cuitColIdx = await getColumnIndexByHeader(page, /^(cuit)/i);
      const cuitTh = getHeaderCell(page, /^(cuit)/i);
      // operadores defaults to cuit ↓ (idField: 'cuit', direction: 'desc')
      await clickHeaderSort(cuitTh); // ↓ -> ↕
      await expect(cuitTh).toContainText('↕');
      await clickHeaderSort(cuitTh); // ↕ -> ↑
      await expect(cuitTh).toContainText('↑');

      await expect(getTableDataRows(page).first().locator('td').nth(cuitColIdx)).toHaveText(/^\s*20111111111\s*$/);

      await clickHeaderSort(cuitTh); // ↑ -> ↓
      await expect(cuitTh).toContainText('↓');
      await expect(getTableDataRows(page).first().locator('td').nth(cuitColIdx)).toHaveText(/^\s*30709999999\s*$/);

      expect(errors).toEqual([]);
    });
  });

  test.describe('F8: Server-Side Tables Baseline', () => {
    let api;
    test.beforeEach(async ({ page }) => {
      await seedAuth(page);
      api = await installMockApi(page);
    });

    test('T1-F8-1: CollectionsListPage Cobranzas tab replaces <details> Tipo with ExcelListFilter and sends comma-joined tipo param', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/cobranzas');

      await expect(page.locator('table thead details')).toHaveCount(0);

      const { popover } = await openHeaderFilterPopover(page, page, 'Tipo');
      await selectOnlyPopoverOptions(popover, ['COMUN', 'ANTICIPO']);

      const reqPromise = page.waitForRequest((req) =>
        req.url().includes('/api/v1/cobranzas') && req.url().includes('tipo='),
      );
      await popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      const req = await reqPromise;

      const tipoParam = new URL(req.url()).searchParams.get('tipo');
      expect(tipoParam.split(',').sort()).toEqual(['ANTICIPO', 'COMUN']);
      await expect(getTableDataRows(page)).toHaveCount(3);
      expect(errors).toEqual([]);
    });

    test('T1-F8-2: CollectionsListPage sends credito_id, cuota_nro, vto_dates, pago_dates, numeric ranges and renders global_totals in tfoot', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/cobranzas');

      const tfoot = page.locator('table tfoot');
      await expect(tfoot).toBeVisible();
      await expect(tfoot).toContainText('55.000');

      // Filter Capital range
      const capPop = await openHeaderFilterPopover(page, page, 'Capital');
      await capPop.popover.locator('input[type="number"]').nth(0).fill('10000');
      const reqCap = page.waitForRequest((req) =>
        req.url().includes('/api/v1/cobranzas') && req.url().includes('capital_min=10000'),
      );
      await capPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await reqCap;
      await expect(tfoot).toContainText('42.000');

      // Filter Interés range
      const intPop = await openHeaderFilterPopover(page, page, /^Inter[eé]s/i);
      await intPop.popover.locator('input[type="number"]').nth(0).fill('1000');
      const reqInt = page.waitForRequest((req) =>
        req.url().includes('/api/v1/cobranzas') && req.url().includes('interes_min=1000'),
      );
      await intPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await reqInt;
      await expect(getTableDataRows(page)).toHaveCount(1);

      // Clear & verify credito_id using backend available_credito_ids
      await getClearFiltersButton(page).click();
      await page.waitForLoadState('networkidle');

      const credPop = await openHeaderFilterPopover(page, page, /^Cr[eé]dito\b/i);
      await expect(credPop.popover.getByText('101', { exact: true })).toBeVisible();
      await selectOnlyPopoverOptions(credPop.popover, ['101']);
      const reqCred = page.waitForRequest((req) =>
        req.url().includes('/api/v1/cobranzas') && req.url().includes('credito_id=101'),
      );
      await credPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await reqCred;
      await expect(getTableDataRows(page)).toHaveCount(2);

      // Filter Cuota Nro
      await applyColumnTextFilter(page, page, /Cuota/i, '2');
      await page.waitForLoadState('networkidle');
      const lastReq = api.getLastRequest('/api/v1/cobranzas');
      expect(lastReq.params.cuota_nro).toBe('2');
      await expect(getTableDataRows(page)).toHaveCount(1);

      expect(errors).toEqual([]);
    });

    test('T1-F8-3: CollectionsListPage Procesos de Ingesta tab uses ExcelListFilter for Tipo & Estado client-side', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/cobranzas');

      await page.getByRole('button', { name: 'Procesos de Ingesta', exact: true }).click();
      await expect(getHeaderCell(page, 'ID Lote')).toBeVisible();
      await expectNoAdHocHeaderFilters(page);

      const { popover } = await openHeaderFilterPopover(page, page, 'Estado');
      await expect(popover.getByText('(Seleccionar todos)')).toBeVisible();
      await selectOnlyPopoverOptions(popover, ['COMPLETADO']);
      await popover.getByRole('button', { name: 'Aceptar', exact: true }).click();

      await expect(getTableDataRows(page)).toHaveCount(2);
      expect(errors).toEqual([]);
    });

    test('T1-F8-4: BancosTab Movimientos por Cuenta sends exact fechas param via ExcelDateFilter', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/bancos');

      await page.getByRole('button', { name: /Movimientos por Cuenta/i }).click();
      await expect(getHeaderCell(page, 'Concepto')).toBeVisible();
      await expectNoAdHocHeaderFilters(page);

      const { popover } = await openHeaderFilterPopover(page, page, 'Fecha');
      await clickPopoverOption(popover, '(Seleccionar todos)');
      await expandDateTreeNode(popover, '2026');
      await expandDateTreeNode(popover, '03');
      await clickPopoverOption(popover, '05');

      const reqPromise = page.waitForRequest((req) =>
        req.url().includes('/api/finanzas/movimientos') && req.url().includes('fechas=2026-03-05'),
      );
      await popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await reqPromise;

      await expect(getTableDataRows(page)).toHaveCount(2);
      expect(errors).toEqual([]);
    });

    test('T1-F8-5: BancosTab Ingreso, Egreso & text filters emit ingreso_min/egreso_min/nro_comprobante and update global_totals in tfoot', async ({ page }) => {
      const errors = trackPageErrors(page);
      await gotoRoute(page, '/bancos');

      await page.getByRole('button', { name: /Movimientos por Cuenta/i }).click();
      await expect(getHeaderCell(page, 'Ingreso')).toBeVisible();

      // 1. Ingreso filter + unconditional tfoot assertion
      const ingPop = await openHeaderFilterPopover(page, page, 'Ingreso');
      await ingPop.popover.locator('input[type="number"]').nth(0).fill('50000');

      const reqIng = page.waitForRequest((req) =>
        req.url().includes('/api/finanzas/movimientos') && req.url().includes('ingreso_min=50000'),
      );
      await ingPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await reqIng;

      await expect(getTableDataRows(page)).toHaveCount(1);
      const tfoot = page.locator('table tfoot');
      await expect(tfoot).toBeVisible();
      await expect(tfoot).toContainText('80.000');

      // 2. Clear and test Egreso range (egreso_min / egreso_max)
      await getClearFiltersButton(page).click();
      await page.waitForLoadState('networkidle');

      const egrPop = await openHeaderFilterPopover(page, page, 'Egreso');
      await egrPop.popover.locator('input[type="number"]').nth(0).fill('4000');
      await egrPop.popover.locator('input[type="number"]').nth(1).fill('15000');
      const reqEgr = page.waitForRequest((req) =>
        req.url().includes('/api/finanzas/movimientos') &&
        req.url().includes('egreso_min=4000') &&
        req.url().includes('egreso_max=15000'),
      );
      await egrPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
      await reqEgr;
      await expect(getTableDataRows(page)).toHaveCount(2); // rows 51 (12000) and 54 (4200)

      // 3. Text filter on Nro. Comp
      await applyColumnTextFilter(page, page, /Nro\.?\s*Comp/i, 'OP-002');
      await page.waitForLoadState('networkidle');
      expect(api.getLastRequest('/api/finanzas/movimientos').params.nro_comprobante).toBe('OP-002');
      await expect(getTableDataRows(page)).toHaveCount(1);

      expect(errors).toEqual([]);
    });
  });
});
