import { expect } from '@playwright/test';

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildHeaderMatcher(headerLabel) {
  if (headerLabel instanceof RegExp) return headerLabel;
  return new RegExp(`^\\s*${escapeRegex(headerLabel)}(?:\\s|[↕↑↓]|$)`, 'i');
}

/**
 * Locate a <th> header cell inside a root container matching the header label text or RegExp.
 */
export function getHeaderCell(root, headerLabel) {
  const matcher = buildHeaderMatcher(headerLabel);
  return root.locator('table thead th').filter({
    hasText: matcher,
  }).first();
}

/**
 * Find the 0-based column index of a <th> matching headerLabel (string or RegExp).
 */
export async function getColumnIndexByHeader(root, headerLabel) {
  const matcher = buildHeaderMatcher(headerLabel);
  const ths = root.locator('table thead th');
  const count = await ths.count();
  for (let i = 0; i < count; i += 1) {
    const text = (await ths.nth(i).innerText()).trim();
    if (matcher.test(text)) {
      return i;
    }
  }
  throw new Error(`Column header not found matching: ${matcher}`);
}

/**
 * Locate the filter trigger element inside a <th>.
 * Prefers `.excel-filter-trigger` directly (fixing active ExcelTextFilter triggers whose text is the filter value),
 * falling back to legacy regex matching only when `.excel-filter-trigger` is absent.
 */
export function getHeaderFilterTrigger(th) {
  const primary = th.locator('button.excel-filter-trigger, .excel-filter-trigger').first();
  const fallback = th
    .locator('button, [role="button"], div')
    .filter({ hasText: /^(Todos|\d+\s+selec\.|Rango:|.*selec\.|Filtrar.*|\(Vacíos\))/i })
    .filter({ has: th.page().locator('svg') })
    .last();
  return primary.or(fallback).first();
}

/**
 * Resolve filter trigger with explicit count check favoring `.excel-filter-trigger`.
 */
async function resolveHeaderFilterTrigger(th) {
  const primary = th.locator('button.excel-filter-trigger, .excel-filter-trigger').first();
  if ((await primary.count()) > 0) {
    return primary;
  }
  return th
    .locator('button, [role="button"], div')
    .filter({ hasText: /^(Todos|\d+\s+selec\.|Rango:|.*selec\.|Filtrar.*|\(Vacíos\))/i })
    .filter({ has: th.page().locator('svg') })
    .last();
}

/**
 * Locate any currently open portal/floating filter popover.
 * Prefers `.excel-filter-popover` so unrelated dialogs/modals are never misidentified.
 */
export function getOpenFilterPopover(page) {
  return page
    .locator('.excel-filter-popover')
    .filter({ has: page.getByRole('button', { name: /Aceptar|Aplicar|Cancelar/i }) })
    .last();
}

async function resolveOpenFilterPopover(page) {
  const primary = getOpenFilterPopover(page);
  if ((await primary.count()) > 0) {
    return primary;
  }
  return page
    .locator('body > div, th div')
    .filter({ has: page.getByRole('button', { name: /Aceptar|Aplicar|Cancelar/i }) })
    .last();
}

/**
 * Open a column's filter popover by clicking its trigger inside <th>.
 */
export async function openHeaderFilterPopover(page, root, headerLabel) {
  const th = getHeaderCell(root, headerLabel);
  await expect(th).toBeVisible();
  const trigger = await resolveHeaderFilterTrigger(th);
  await expect(trigger).toBeVisible();
  await trigger.click();
  const popover = await resolveOpenFilterPopover(page);
  await expect(popover).toBeVisible();
  return { th, trigger, popover };
}

/**
 * Find an option row inside ExcelListFilter / ExcelDateFilter by its visible text or aria-label.
 */
export function getPopoverOptionRow(popover, labelText) {
  const matcher = labelText instanceof RegExp
    ? labelText
    : new RegExp(`^\\s*${escapeRegex(labelText)}\\s*$`);
  return popover.getByRole('checkbox', { name: matcher }).first();
}

/**
 * Check whether an option row inside a filter popover is currently checked.
 */
export async function isPopoverOptionChecked(popover, labelText) {
  const roleRow = getPopoverOptionRow(popover, labelText);
  if ((await roleRow.count()) > 0) {
    const aria = await roleRow.getAttribute('aria-checked');
    return aria === 'true';
  }
  const matcher = labelText instanceof RegExp
    ? labelText
    : new RegExp(`^\\s*${escapeRegex(labelText)}\\s*$`);
  const fallbackRow = popover.locator('div, label').filter({
    has: popover.page().locator('span, label').filter({ hasText: matcher }),
  }).last();
  const nativeCb = fallbackRow.locator('input[type="checkbox"]').first();
  if ((await nativeCb.count()) > 0) {
    return await nativeCb.isChecked();
  }
  return (await fallbackRow.locator('div svg').count()) > 0;
}

/**
 * Click to toggle an option in an open filter popover.
 */
export async function clickPopoverOption(popover, labelText) {
  const roleRow = getPopoverOptionRow(popover, labelText);
  if ((await roleRow.count()) > 0) {
    await expect(roleRow).toBeVisible();
    await roleRow.click();
    return;
  }
  const matcher = labelText instanceof RegExp
    ? labelText
    : new RegExp(`^\\s*${escapeRegex(labelText)}\\s*$`);
  const target = popover.locator('span, label').filter({ hasText: matcher }).first();
  await expect(target).toBeVisible();
  await target.click();
}

/**
 * Ensure "(Seleccionar todos)" is unchecked, then check only the specified option labels.
 */
export async function selectOnlyPopoverOptions(popover, optionLabels) {
  const selectAllText = popover.locator('span, label').filter({ hasText: /\(Seleccionar todos\)/i }).first();
  await expect(selectAllText).toBeVisible();
  const checked = await isPopoverOptionChecked(popover, /\(Seleccionar todos\)/i);
  if (checked) {
    await selectAllText.click();
  } else {
    // Toggle on then off to clear partial selection
    await selectAllText.click();
    await selectAllText.click();
  }
  for (const label of optionLabels) {
    await clickPopoverOption(popover, label);
  }
}

/**
 * Expand a year or month node in ExcelDateFilter's tree by clicking its expand button.
 */
export async function expandDateTreeNode(popover, nodeLabel) {
  const expandBtn = popover.getByRole('button', {
    name: new RegExp(`^Expandir\\s+${escapeRegex(nodeLabel)}$`, 'i'),
  }).first();
  if ((await expandBtn.count()) > 0) {
    await expect(expandBtn).toBeVisible();
    await expandBtn.click();
    return;
  }
  // Fallback for pre-M1 TreeNode structure
  const matcher = new RegExp(`^\\s*${escapeRegex(nodeLabel)}\\s*$`);
  const textEl = popover.locator('span').filter({ hasText: matcher }).first();
  await expect(textEl).toBeVisible();
  const row = textEl.locator('xpath=..');
  await row.locator('div').first().click();
}

/**
 * Apply text filter on a column via unified ExcelTextFilter popover.
 * Rejects ExcelListFilter popovers (which contain "(Seleccionar todos)").
 */
export async function applyColumnTextFilter(page, root, headerLabel, value) {
  const th = getHeaderCell(root, headerLabel);
  await expect(th).toBeVisible();
  const trigger = await resolveHeaderFilterTrigger(th);
  await expect(trigger).toBeVisible();
  await trigger.click();
  const popover = await resolveOpenFilterPopover(page);
  await expect(popover).toBeVisible();
  await expect(popover.getByText('(Seleccionar todos)')).toHaveCount(0);
  const popInput = popover.locator('input[type="text"], input:not([type])').first();
  await expect(popInput).toBeVisible();
  await popInput.fill(value);
  await popover.getByRole('button', { name: 'Aceptar', exact: true }).click();
}

/**
 * Locate the unified "Limpiar Filtros" button (with optional `(N)` counter).
 */
export function getClearFiltersButton(root) {
  return root.getByRole('button', { name: /Limpiar Filtros/i }).first();
}

/**
 * Return visible data rows in tbody (excluding empty-state rows and child detail rows).
 */
export function getTableDataRows(root) {
  return root.locator('table tbody tr').filter({
    hasNot: root.locator('td.empty-state, td[colspan]'),
  });
}

/**
 * Locate ClientCCModal container.
 */
export function getClientCCModal(page) {
  return page.locator('.glass-panel').filter({ hasText: /Cuenta Corriente Unificada:/i }).last();
}

/**
 * Locate CarteraPreviewModal container.
 */
export function getCarteraPreviewModal(page) {
  return page.locator('.glass-panel').filter({ hasText: /Simulación de (Venta|Compra) de Cartera/i }).last();
}

/**
 * Assert that a locator's boundingBox fits inside the current viewport with zero clipping.
 */
export async function expectWithinViewport(page, locator) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  const vp = page.viewportSize();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(vp.width + 1);
  expect(box.y + box.height).toBeLessThanOrEqual(vp.height + 1);
  return box;
}

/**
 * Click the top-left header label region to trigger column sorting without hitting the embedded filter trigger.
 */
export async function clickHeaderSort(th) {
  await expect(th).toBeVisible();
  await th.click({ position: { x: 10, y: 10 } });
}

/**
 * Assert no ad-hoc header filters remain inside table thead (R2 compliance).
 */
export async function expectNoAdHocHeaderFilters(root) {
  await expect(root.locator('table thead th select')).toHaveCount(0);
  await expect(root.locator('table thead th details')).toHaveCount(0);
  await expect(root.locator('table thead th input:not([type="checkbox"])')).toHaveCount(0);
}

/**
 * Attach pageerror listener and return the collected array.
 */
export function trackPageErrors(page) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  return errors;
}

/**
 * Navigate to a route and wait until network settles.
 */
export async function gotoRoute(page, path) {
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle');
}
