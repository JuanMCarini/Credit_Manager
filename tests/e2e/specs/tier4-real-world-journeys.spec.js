import { test, expect } from '@playwright/test';
import { seedAuth, dismissArcaOnly } from '../fixtures/auth.js';
import { installMockApi } from '../fixtures/mockApi.js';
import {
  getHeaderCell,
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

test.describe('Tier 4 — Real-World End-to-End Application Journeys', () => {
  test('T4-J1: CreditListPage multi-filter + cascade + sort -> ClientCCModal DD/MM/YYYY + detalle_cobranzas + clamping', async ({ page }) => {
    const errors = trackPageErrors(page);
    await seedAuth(page);
    await installMockApi(page);
    await gotoRoute(page, '/creditos');

    // Filter Estado = ['ACTIVO', 'MOROSO'] & Capital >= 50000
    const estadoPop = await openHeaderFilterPopover(page, page, 'Estado');
    await selectOnlyPopoverOptions(estadoPop.popover, ['ACTIVO', 'MOROSO']);
    await estadoPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();

    const capPop = await openHeaderFilterPopover(page, page, 'Capital Originado');
    await capPop.popover.locator('input[type="number"]').nth(0).fill('50000');
    await capPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();

    await expect(getClearFiltersButton(page)).toContainText('(2)');
    await expect(getTableDataRows(page)).toHaveCount(4); // 101, 102, 103, 106

    // Sort Saldo Mora descending -> 106 (180000) first
    const moraTh = getHeaderCell(page, 'Saldo Mora');
    await clickHeaderSort(moraTh);
    await clickHeaderSort(moraTh);
    await expect(moraTh).toContainText('↓');
    await expect(getTableDataRows(page).first().locator('td').first()).toHaveText(/^\s*106\s*$/);

    // Open ClientCCModal from row action button
    await page.locator('button[title="Ver Cuenta Corriente"]').first().click();
    const modal = getClientCCModal(page);
    await expect(modal).toBeVisible();

    // Filter Vto (DD/MM/YYYY) inside modal -> select 28/03/2026 (PARCIAL cuota with detalle_cobranzas)
    const vtoPop = await openHeaderFilterPopover(page, modal, 'Vto');
    await expectWithinViewport(page, vtoPop.popover);
    await clickPopoverOption(vtoPop.popover, '(Seleccionar todos)');
    await expandDateTreeNode(vtoPop.popover, '2026');
    await expandDateTreeNode(vtoPop.popover, '03');
    await clickPopoverOption(vtoPop.popover, '28');
    await vtoPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();

    await expect(modal).toContainText('28/03/2026');
    await expect(modal).toContainText('Cobranza (ANTICIPO)');

    const modalClear = getClearFiltersButton(modal);
    await expect(modalClear).toContainText('(1)');
    await modalClear.click();
    await expect(modal).toContainText('15/04/2026');

    expect(errors).toEqual([]);
  });

  test('T4-J2: ClientListPage unified text + list filters -> BalancesPage Consultar Reporte ungrouped & grouped filtering', async ({ page }) => {
    const errors = trackPageErrors(page);
    await seedAuth(page);
    await installMockApi(page);
    await gotoRoute(page, '/clientes');

    const estPop = await openHeaderFilterPopover(page, page, 'Estado');
    await selectOnlyPopoverOptions(estPop.popover, ['ACTIVO']);
    await estPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
    await applyColumnTextFilter(page, page, 'Apellido', 'Pérez');
    await applyColumnTextFilter(page, page, 'CUIL', '20111');

    await expect(getTableDataRows(page)).toHaveCount(1);
    const clearClients = getClearFiltersButton(page);
    await expect(clearClients).toContainText('(3)');
    await clearClients.click();
    await expect(getTableDataRows(page)).toHaveCount(5);

    // Navigate to BalancesPage
    await gotoRoute(page, '/balances');
    await page.getByRole('button', { name: /Consultar Reporte/i }).click();
    await expect(getTableDataRows(page)).toHaveCount(4);

    // Ungrouped date filter
    const datePop = await openHeaderFilterPopover(page, page, 'Fecha Vencimiento');
    await clickPopoverOption(datePop.popover, '(Seleccionar todos)');
    await expandDateTreeNode(datePop.popover, '2026');
    await expandDateTreeNode(datePop.popover, '03');
    await clickPopoverOption(datePop.popover, '28');
    await datePop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
    await expect(getTableDataRows(page)).toHaveCount(2);

    // Switch to Grouped report ("ID Crédito")
    await page.locator('label').filter({ hasText: 'ID Crédito' }).locator('input[type="checkbox"]').check();
    await page.getByRole('button', { name: /Consultar Reporte/i }).click();
    await expect(getTableDataRows(page)).toHaveCount(3);

    const capPop = await openHeaderFilterPopover(page, page, 'Capital');
    await capPop.popover.locator('input[type="number"]').nth(0).fill('20000');
    await capPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
    await expect(getTableDataRows(page)).toHaveCount(2);
    await expect(page.locator('table tfoot')).toContainText('65.000');

    expect(errors).toEqual([]);
  });

  test('T4-J3: ChequesPage range/date/list + sort -> ComprobantesPage 3-tab standardized filtering', async ({ page }) => {
    const errors = trackPageErrors(page);
    await seedAuth(page);
    await installMockApi(page);
    await gotoRoute(page, '/cheques');

    const emisorPop = await openHeaderFilterPopover(page, page, 'Emisor');
    await selectOnlyPopoverOptions(emisorPop.popover, ['Emisor SRL']);
    await emisorPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();

    const montoPop = await openHeaderFilterPopover(page, page, 'Monto');
    await montoPop.popover.locator('input[type="number"]').nth(0).fill('40000');
    await montoPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();

    const montoTh = getHeaderCell(page, 'Monto');
    await clickHeaderSort(montoTh);
    await clickHeaderSort(montoTh);
    await expect(montoTh).toContainText('↓');
    await expect(getTableDataRows(page)).toHaveCount(2);

    await getClearFiltersButton(page).click();
    await expect(getTableDataRows(page)).toHaveCount(4);

    // Navigate to ComprobantesPage and test Comprobantes, Proveedores, Planes de Pago tabs
    await gotoRoute(page, '/comprobantes');

    await page.getByRole('button', { name: 'Comprobantes', exact: true }).click();
    const provPop = await openHeaderFilterPopover(page, page, 'Proveedor');
    await selectOnlyPopoverOptions(provPop.popover, ['Proveedor Alpha SRL']);
    await provPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
    await expect(getTableDataRows(page)).toHaveCount(2);
    await getClearFiltersButton(page).click();

    await page.getByRole('button', { name: 'Proveedores', exact: true }).click();
    await expect(getClearFiltersButton(page)).toBeVisible();
    await applyColumnTextFilter(page, page, 'Razón Social', 'Alpha');
    await expect(getTableDataRows(page)).toHaveCount(1);

    await page.getByRole('button', { name: 'Planes de Pago', exact: true }).click();
    await expect(getClearFiltersButton(page)).toBeVisible();
    const planProvPop = await openHeaderFilterPopover(page, page, /^Proveedor/i);
    await selectOnlyPopoverOptions(planProvPop.popover, ['Proveedor Beta SA']);
    await planProvPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
    await expect(getTableDataRows(page)).toHaveCount(1);
    await getClearFiltersButton(page).click();
    await expect(getTableDataRows(page)).toHaveCount(3);

    expect(errors).toEqual([]);
  });

  test('T4-J4: AuxiliaryTablesPage multi-table switching & factoresRiesgo -> multiplicadoresRiesgo pre-filtered navigation', async ({ page }) => {
    const errors = trackPageErrors(page);
    await seedAuth(page);
    await installMockApi(page);
    await gotoRoute(page, '/auxiliares');

    const tableSelect = page.locator('select').first();

    // 1. nacionalidades
    await tableSelect.selectOption('nacionalidades');
    const gafiPop = await openHeaderFilterPopover(page, page, /^(lista_gafi|lista gafi)/i);
    await expect(gafiPop.popover.getByText('(Vacíos)')).toBeVisible();
    await gafiPop.popover.getByRole('button', { name: 'Cancelar', exact: true }).click();

    // 2. tasasYComisiones
    await tableSelect.selectOption('tasasYComisiones');
    const estadoPop = await openHeaderFilterPopover(page, page, /^(estado)/i);
    await selectOnlyPopoverOptions(estadoPop.popover, ['ACTIVA']);
    await estadoPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
    await expect(getTableDataRows(page)).toHaveCount(1);
    await getClearFiltersButton(page).click();

    // 3. conceptos with (Vacíos) on clasificacion_id
    await tableSelect.selectOption('conceptos');
    const clasifPop = await openHeaderFilterPopover(page, page, /^(clasificacion_id|clasificaci[oó]n)/i);
    await clickPopoverOption(clasifPop.popover, '(Seleccionar todos)');
    await clickPopoverOption(clasifPop.popover, '(Vacíos)');
    await clasifPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
    await expect(getTableDataRows(page)).toHaveCount(1);
    await getClearFiltersButton(page).click();

    // 4. bancos & politicasCrediticias across other optgroup categories
    await tableSelect.selectOption('bancos');
    await applyColumnTextFilter(page, page, /^(nombre_banco|nombre banco|banco|nombre)/i, 'Galicia');
    await expect(getTableDataRows(page)).toHaveCount(1);
    await getClearFiltersButton(page).click();

    await tableSelect.selectOption('politicasCrediticias');
    await expect(getClearFiltersButton(page)).toBeVisible();
    await expect(getTableDataRows(page)).toHaveCount(3);

    // 5. factoresRiesgo -> Ver Multiplicadores -> multiplicadoresRiesgo pre-filtered with (1)
    await tableSelect.selectOption('factoresRiesgo');
    await page.locator('table tbody tr', { hasText: 'Antigüedad Laboral' }).locator('button[title="Ver Multiplicadores"]').click();

    await expect(tableSelect).toHaveValue('multiplicadoresRiesgo');
    await expect(getClearFiltersButton(page)).toContainText('(1)');
    await expect(getTableDataRows(page)).toHaveCount(2);

    expect(errors).toEqual([]);
  });

  test('T4-J5: PortfolioOperationsPage own table + CarteraPreviewModal (VENTA & COMPRA) 3-tab filtering, clamping & Limpiar Filtros (N)', async ({ page }) => {
    const errors = trackPageErrors(page);
    await seedAuth(page);
    await installMockApi(page);
    await gotoRoute(page, '/operaciones-cartera');

    // Filter PortfolioOperationsPage own table first
    await expect(getTableDataRows(page)).toHaveCount(3);
    const opTipoPop = await openHeaderFilterPopover(page, page, /^Tipo/i);
    await selectOnlyPopoverOptions(opTipoPop.popover, ['VENTA']);
    await opTipoPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
    await expect(getTableDataRows(page)).toHaveCount(2);
    await getClearFiltersButton(page).click();
    await expect(getTableDataRows(page)).toHaveCount(3);

    await page.locator('button[title="Ver Detalles"]').first().click();
    const modal = getCarteraPreviewModal(page);
    await expect(modal).toBeVisible();

    // Tab 1: Vencimientos (default)
    const vaPop = await openHeaderFilterPopover(page, modal, 'Valor Actual');
    await expectWithinViewport(page, vaPop.popover);
    await vaPop.popover.locator('input[type="number"]').nth(0).fill('20000');
    await vaPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
    await expect(getTableDataRows(modal)).toHaveCount(1);

    // Tab 2: Créditos
    await modal.getByRole('button', { name: /Créditos/i }).click();
    const estPop = await openHeaderFilterPopover(page, modal, 'Estado');
    await selectOnlyPopoverOptions(estPop.popover, ['ACTIVO']);
    await estPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
    await expect(getTableDataRows(modal)).toHaveCount(2);
    await expect(getClearFiltersButton(modal)).toContainText('(1)');

    // Tab 3: Cuotas
    await modal.getByRole('button', { name: /Cuotas/i }).click();
    const incPop = await openHeaderFilterPopover(page, modal, 'Incluida');
    await selectOnlyPopoverOptions(incPop.popover, ['Sí']);
    await incPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
    await expect(getTableDataRows(modal)).toHaveCount(3);

    await getClearFiltersButton(modal).click();
    await expect(getTableDataRows(modal)).toHaveCount(4);

    // Close VENTA modal & open COMPRA CarteraPreviewModal
    await modal.locator('button[title="Cerrar"], button:has-text("✕")').first().click();
    await expect(modal).toBeHidden();

    const compraRow = page.locator('table tbody tr', { hasText: 'Cartera Compra Febrero' });
    await compraRow.locator('button[title="Ver Detalles"]').first().click();
    const compraModal = getCarteraPreviewModal(page);
    await expect(compraModal).toBeVisible();
    await expect(compraModal).toContainText(/Compra de Cartera/i);
    await compraModal.getByRole('button', { name: /Créditos/i }).click();
    await expect(getTableDataRows(compraModal)).toHaveCount(3);

    expect(errors).toEqual([]);
  });

  test('T4-J6: Server-Side E2E across CollectionsListPage (2 tabs) and BancosTab (Movimientos por Cuenta)', async ({ page }) => {
    const errors = trackPageErrors(page);
    await seedAuth(page);
    await installMockApi(page);

    // 1. CollectionsListPage -> Cobranzas tab
    await gotoRoute(page, '/cobranzas');
    const tipoPop = await openHeaderFilterPopover(page, page, 'Tipo');
    await selectOnlyPopoverOptions(tipoPop.popover, ['COMUN', 'ANTICIPO']);
    await tipoPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();

    const totalPop = await openHeaderFilterPopover(page, page, 'Total Cobrado');
    await totalPop.popover.locator('input[type="number"]').nth(0).fill('12100');
    await totalPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();

    await expect(page.locator('table tfoot')).toContainText('51.310');
    await expect(getClearFiltersButton(page)).toContainText('(2)');

    // Switch to Procesos de Ingesta tab
    await page.getByRole('button', { name: 'Procesos de Ingesta', exact: true }).click();
    const procTipo = await openHeaderFilterPopover(page, page, 'Tipo');
    await selectOnlyPopoverOptions(procTipo.popover, ['MASIVO_CSV']);
    await procTipo.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
    await expect(getTableDataRows(page)).toHaveCount(1);

    // 2. BancosTab -> Movimientos por Cuenta
    await gotoRoute(page, '/bancos');
    await page.getByRole('button', { name: /Movimientos por Cuenta/i }).click();

    const clasifPop = await openHeaderFilterPopover(page, page, 'Clasificación');
    await selectOnlyPopoverOptions(clasifPop.popover, ['Operativo']);
    await clasifPop.popover.getByRole('button', { name: 'Aceptar', exact: true }).click();

    await applyColumnTextFilter(page, page, 'Descripción', 'di');
    await expect(getTableDataRows(page)).toHaveCount(2);

    const clearBancos = getClearFiltersButton(page);
    await expect(clearBancos).toContainText('(2)');
    await clearBancos.click();
    await page.waitForLoadState('networkidle');
    await expect(getTableDataRows(page)).toHaveCount(5);

    expect(errors).toEqual([]);
  });

  test('T4-J7: Login form flow authenticates and redirects to operational tables', async ({ page }) => {
    const errors = trackPageErrors(page);
    await dismissArcaOnly(page);
    await installMockApi(page);

    await gotoRoute(page, '/login');
    await page.locator('#email').fill('admin@creditmanager.com');
    await page.locator('#password').fill('secret123');
    await page.getByRole('button', { name: 'Iniciar Sesión' }).click();

    await page.waitForURL((url) => !url.pathname.includes('/login'));
    await gotoRoute(page, '/creditos');
    await expect(getHeaderCell(page, 'ID')).toBeVisible();
    await expect(getTableDataRows(page)).toHaveCount(6);

    expect(errors).toEqual([]);
  });

  test('T4-J8: ClientListPage (?cuil=) -> CreditListPage pre-filter & Inversores -> Series journey', async ({ page }) => {
    const errors = trackPageErrors(page);
    await seedAuth(page);
    await installMockApi(page);

    // 1. ClientListPage -> click "Créditos" on first client (20111222334) -> /creditos?cuil=20111222334
    await gotoRoute(page, '/clientes');
    await page.locator('button[title="Créditos"]').first().click();
    await page.waitForURL((url) => url.pathname.includes('/creditos') && url.searchParams.get('cuil') === '20111222334');
    await page.waitForLoadState('networkidle');

    await expect(getClearFiltersButton(page)).toContainText('(1)');
    await expect(getTableDataRows(page)).toHaveCount(1);
    await getClearFiltersButton(page).click();
    await expect(getTableDataRows(page)).toHaveCount(6);

    // 2. InversoresPage -> SeriesPage (+ ResumenModal)
    await gotoRoute(page, '/inversores');
    await applyColumnTextFilter(page, page, /^(Raz[oó]n Social|Nombre)/i, 'Alpha');
    await expect(getTableDataRows(page)).toHaveCount(1);
    await getClearFiltersButton(page).click();
    await expect(getTableDataRows(page)).toHaveCount(4);

    await gotoRoute(page, '/series');
    await expect(getTableDataRows(page)).toHaveCount(3);
    const resumenBtn = page.locator('button[title*="Resumen" i], table tbody button:has-text("Resumen"), table tbody button:has-text("📋")').first();
    await resumenBtn.click();
    const modal = page.locator('.glass-panel, [role="dialog"]').filter({ hasText: /Resumen/i }).last();
    await expect(modal).toBeVisible();
    await expect(getClearFiltersButton(modal)).toBeVisible();

    expect(errors).toEqual([]);
  });
});
