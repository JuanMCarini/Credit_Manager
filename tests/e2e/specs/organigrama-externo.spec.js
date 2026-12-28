import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { seedAuth } from '../fixtures/auth.js';
import { installMockApi } from '../fixtures/mockApi.js';
import { gotoRoute, trackPageErrors } from '../helpers/tableHelpers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ROLES_MOCK = [
  { id: 1, nombre: 'Administrador' },
  { id: 4, nombre: 'Gerente Externo' },
  { id: 5, nombre: 'Analista Externo' },
  { id: 6, nombre: 'Comercializador' },
];

const SOCIOS_MOCK = [
  { id: 1, razon_social: 'Socio Alpha SA', cuit: '30711111111' },
  { id: 2, razon_social: 'Socio Beta SRL', cuit: '30722222222' },
];

const USERS_MOCK = [
  {
    id: 10,
    nombre_completo: 'Roberto Gerente Externo',
    email: 'gerente@amuf.com',
    rol: { id: 4, nombre: 'Gerente Externo' },
    is_active: true,
    supervisor_id: null,
    supervisor: null,
    modo_alcance: 'TODO_SOCIO',
    comercializador_id: null,
    comercializador: null,
    socios_asignados: [SOCIOS_MOCK[0], SOCIOS_MOCK[1]],
    comercializadores_asignados: [],
    es_externo: true,
  },
  {
    id: 20,
    nombre_completo: 'Ana Analista Externa',
    email: 'ana@amuf.com',
    rol: { id: 5, nombre: 'Analista Externo' },
    is_active: true,
    supervisor_id: 10,
    supervisor: { id: 10, nombre_completo: 'Roberto Gerente Externo', email: 'gerente@amuf.com', rol_nombre: 'Gerente Externo' },
    modo_alcance: 'SUBGRUPO',
    comercializador_id: null,
    comercializador: null,
    socios_asignados: [SOCIOS_MOCK[0], SOCIOS_MOCK[1]],
    comercializadores_asignados: [
      { id: 30, nombre_completo: 'Diego Exclusivo', email: 'diego@amuf.com', rol_nombre: 'Comercializador' },
      { id: 31, nombre_completo: 'Sofia Compartida', email: 'sofia@amuf.com', rol_nombre: 'Comercializador' },
    ],
    es_externo: true,
  },
  {
    id: 21,
    nombre_completo: 'Bruno Analista Externo',
    email: 'bruno@amuf.com',
    rol: { id: 5, nombre: 'Analista Externo' },
    is_active: true,
    supervisor_id: 10,
    supervisor: { id: 10, nombre_completo: 'Roberto Gerente Externo', email: 'gerente@amuf.com', rol_nombre: 'Gerente Externo' },
    modo_alcance: 'SUBGRUPO',
    comercializador_id: null,
    comercializador: null,
    socios_asignados: [SOCIOS_MOCK[0]],
    comercializadores_asignados: [
      { id: 31, nombre_completo: 'Sofia Compartida', email: 'sofia@amuf.com', rol_nombre: 'Comercializador' },
    ],
    es_externo: true,
  },
  {
    id: 30,
    nombre_completo: 'Diego Exclusivo',
    email: 'diego@amuf.com',
    rol: { id: 6, nombre: 'Comercializador' },
    is_active: true,
    supervisor_id: 20,
    supervisor: { id: 20, nombre_completo: 'Ana Analista Externa', email: 'ana@amuf.com', rol_nombre: 'Analista Externo' },
    modo_alcance: 'PROPIO',
    comercializador_id: 300,
    comercializador: { id: 300, nombre: 'Comercializador Diego' },
    socios_asignados: [SOCIOS_MOCK[0]],
    comercializadores_asignados: [],
    es_externo: true,
  },
  {
    id: 31,
    nombre_completo: 'Sofia Compartida',
    email: 'sofia@amuf.com',
    rol: { id: 6, nombre: 'Comercializador' },
    is_active: true,
    // Caso clave R1: supervisor_id apunta al Gerente, pero está asignada a ambos Analistas
    supervisor_id: 10,
    supervisor: { id: 10, nombre_completo: 'Roberto Gerente Externo', email: 'gerente@amuf.com', rol_nombre: 'Gerente Externo' },
    modo_alcance: 'PROPIO',
    comercializador_id: 301,
    comercializador: { id: 301, nombre: 'Comercializador Sofia' },
    socios_asignados: [SOCIOS_MOCK[0], SOCIOS_MOCK[1]],
    comercializadores_asignados: [],
    es_externo: true,
  },
  {
    id: 32,
    nombre_completo: 'Lucia Sin Analista',
    email: 'lucia@amuf.com',
    rol: { id: 6, nombre: 'Comercializador' },
    is_active: true,
    supervisor_id: 10,
    supervisor: { id: 10, nombre_completo: 'Roberto Gerente Externo', email: 'gerente@amuf.com', rol_nombre: 'Gerente Externo' },
    modo_alcance: 'PROPIO',
    comercializador_id: 302,
    comercializador: { id: 302, nombre: 'Comercializador Lucia' },
    socios_asignados: [SOCIOS_MOCK[0]],
    comercializadores_asignados: [],
    es_externo: true,
  },
];

function buildMockOrganigramaResponse(socioId = null) {
  const visible = socioId
    ? USERS_MOCK.filter((u) => u.socios_asignados.some((s) => Number(s.id) === Number(socioId)))
    : USERS_MOCK;
  const visibleIds = new Set(visible.map((u) => u.id));
  const analysts = visible.filter((u) => u.rol.nombre === 'Analista Externo');

  const toFlatNode = (u) => {
    let esCompartido = false;
    let analistasCompartidos = [];
    if (u.rol.nombre === 'Comercializador') {
      const assigned = analysts.filter(
        (a) =>
          u.supervisor_id === a.id ||
          (a.comercializadores_asignados || []).some((c) => c.id === u.id)
      );
      if (assigned.length > 1) {
        esCompartido = true;
        analistasCompartidos = assigned
          .map((a) => ({ id: a.id, nombre_completo: a.nombre_completo, email: a.email, rol_nombre: a.rol.nombre }))
          .sort((a, b) => a.id - b.id);
      }
    }
    return {
      id: u.id,
      nombre_completo: u.nombre_completo,
      email: u.email,
      rol: u.rol.nombre,
      is_active: u.is_active,
      supervisor_id: u.supervisor_id,
      modo_alcance: u.modo_alcance,
      comercializador_id: u.comercializador_id,
      comercializador_nombre: u.comercializador?.nombre || null,
      socios: u.socios_asignados,
      comercializadores_asignados: (u.comercializadores_asignados || []).filter((c) => visibleIds.has(c.id)),
      es_compartido: esCompartido,
      analistas_compartidos: analistasCompartidos,
      hijos: [],
    };
  };

  const nodes = visible.map(toFlatNode);
  const byId = new Map(nodes.map((n) => [n.id, { ...n, hijos: [] }]));
  const roots = [];

  for (const u of visible) {
    if (u.rol.nombre === 'Comercializador') continue;
    const node = byId.get(u.id);
    if (u.supervisor_id && byId.has(u.supervisor_id)) {
      byId.get(u.supervisor_id).hijos.push(node);
    } else {
      roots.push(node);
    }
  }

  for (const u of visible) {
    if (u.rol.nombre !== 'Comercializador') continue;
    const base = byId.get(u.id);
    const assignedAnalysts = analysts
      .filter(
        (a) =>
          u.supervisor_id === a.id ||
          (a.comercializadores_asignados || []).some((c) => c.id === u.id)
      )
      .sort((a, b) => a.id - b.id);

    if (assignedAnalysts.length > 0) {
      for (const a of assignedAnalysts) {
        byId.get(a.id).hijos.push({ ...base, hijos: [] });
      }
    } else if (u.supervisor_id && byId.has(u.supervisor_id)) {
      byId.get(u.supervisor_id).hijos.push({ ...base, hijos: [] });
    } else {
      roots.push({ ...base, hijos: [] });
    }
  }

  return { socios: SOCIOS_MOCK, nodes, roots };
}

function boxesOverlap(a, b) {
  const tolerance = 2;
  return (
    a.x < b.x + b.width - tolerance &&
    a.x + a.width > b.x + tolerance &&
    a.y < b.y + b.height - tolerance &&
    a.y + a.height > b.y + tolerance
  );
}

test.describe('Organigrama Externo — Jerarquía Gerente -> Analista -> Comercializador y Diagrama de Árbol', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await seedAuth(page);
    await installMockApi(page);

    await page.route((url) => url.pathname.startsWith('/api/usuarios'), async (route) => {
      const url = new URL(route.request().url());
      const json = (body, status = 200) =>
        route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

      if (url.pathname === '/api/usuarios') return json(USERS_MOCK);
      if (url.pathname === '/api/usuarios/roles') return json(ROLES_MOCK);
      if (url.pathname === '/api/usuarios/organigrama') {
        const socioParam = url.searchParams.get('socio_id');
        return json(buildMockOrganigramaResponse(socioParam ? Number(socioParam) : null));
      }
      return route.fallback();
    });
  });

  test('renderiza niveles Gerente -> Analista -> Comercializador sin solapamientos, con compartido en ambos analistas, filtros y Editar', async ({ page }) => {
    const errors = trackPageErrors(page);
    await gotoRoute(page, '/usuarios');

    await page.getByRole('tab', { name: 'Organigrama Externo' }).click();
    await expect(page.locator('[data-testid="org-node-10"]')).toBeVisible();

    // 1. Verificar contador de usuarios únicos (6 usuarios aunque Sofia se renderice en 2 ramas)
    await expect(page.getByText(/Total nodos visibles:/i)).toContainText('6');

    // 2. Verificar ubicación jerárquica en DOM mediante data-parent-id y consultas acotadas
    const sofiaInstances = page.locator('[data-testid="org-node-31"]');
    await expect(sofiaInstances).toHaveCount(2);
    await expect(page.locator('[data-testid="org-node-31"][data-parent-id="10"]')).toHaveCount(0);

    const sofiaUnderAna = page.locator('[data-testid="org-node-31"][data-parent-id="20"]');
    const sofiaUnderBruno = page.locator('[data-testid="org-node-31"][data-parent-id="21"]');
    await expect(sofiaUnderAna).toBeVisible();
    await expect(sofiaUnderBruno).toBeVisible();
    await expect(sofiaUnderAna).toHaveAttribute('data-shared', 'true');
    await expect(sofiaUnderBruno).toHaveAttribute('data-shared', 'true');
    await expect(sofiaUnderAna).toContainText(/Compartido/i);
    await expect(sofiaUnderBruno).toContainText(/Compartido/i);

    const luciaUnderGerente = page.locator('[data-testid="org-node-32"][data-parent-id="10"]');
    await expect(luciaUnderGerente).toBeVisible();

    // 3. Verificar geometría de árbol top-down (Gerente.y < Analista.y < Comercializador.y)
    const gerenteCard = page.locator('[data-testid="org-node-10"] > .org-node-card, [data-testid="org-node-10"] > div').first();
    const anaCard = page.locator('[data-testid="org-node-20"] > .org-node-card, [data-testid="org-node-20"] > div').first();
    const brunoCard = page.locator('[data-testid="org-node-21"] > .org-node-card, [data-testid="org-node-21"] > div').first();
    const diegoCard = page.locator('[data-testid="org-node-30"] > .org-node-card, [data-testid="org-node-30"] > div').first();
    const sofiaAnaCard = sofiaUnderAna.locator('> .org-node-card, > div').first();
    const sofiaBrunoCard = sofiaUnderBruno.locator('> .org-node-card, > div').first();
    const luciaCard = luciaUnderGerente.locator('> .org-node-card, > div').first();

    const gerenteBox = await gerenteCard.boundingBox();
    const anaBox = await anaCard.boundingBox();
    const brunoBox = await brunoCard.boundingBox();
    const diegoBox = await diegoCard.boundingBox();
    const sofiaAnaBox = await sofiaAnaCard.boundingBox();
    const sofiaBrunoBox = await sofiaBrunoCard.boundingBox();
    const luciaBox = await luciaCard.boundingBox();

    expect(gerenteBox.y + gerenteBox.height).toBeLessThan(anaBox.y);
    expect(gerenteBox.y + gerenteBox.height).toBeLessThan(brunoBox.y);
    expect(gerenteBox.y + gerenteBox.height).toBeLessThan(luciaBox.y);
    expect(anaBox.y + anaBox.height).toBeLessThan(diegoBox.y);
    expect(anaBox.y + anaBox.height).toBeLessThan(sofiaAnaBox.y);
    expect(brunoBox.y + brunoBox.height).toBeLessThan(sofiaBrunoBox.y);

    // 4. Verificar cero solapamientos entre todas las tarjetas visibles
    const allBoxes = [
      gerenteBox,
      anaBox,
      brunoBox,
      diegoBox,
      sofiaAnaBox,
      sofiaBrunoBox,
      luciaBox,
    ];
    for (let i = 0; i < allBoxes.length; i += 1) {
      for (let j = i + 1; j < allBoxes.length; j += 1) {
        expect(boxesOverlap(allBoxes[i], allBoxes[j])).toBe(false);
      }
    }

    // 5. Verificar cero recortes horizontales de texto en tarjetas y canvas sin recorte izquierdo
    const cardsClipped = await page.locator('[data-testid^="org-node-"] > div:first-child').evaluateAll((els) =>
      els
        .map((el) => ({ text: el.innerText.slice(0, 40), scrollW: el.scrollWidth, clientW: el.clientWidth }))
        .filter((item) => item.scrollW > item.clientW + 2)
    );
    expect(cardsClipped).toEqual([]);

    const canvasMetrics = await page.locator('.org-tree-canvas').evaluate((el) => ({
      scrollLeft: el.scrollLeft,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    expect(canvasMetrics.scrollLeft).toBe(0);
    expect(canvasMetrics.clientWidth).toBeGreaterThan(0);

    // Captura visual completa del árbol para verificación independiente contra la rúbrica de 4 puntos
    await page.setViewportSize({ width: 1720, height: 1280 });
    const screenshotPath = path.resolve(__dirname, '../test-results/organigrama-externo-preview.png');
    await page.screenshot({ path: screenshotPath, fullPage: true });
    await page.setViewportSize({ width: 1440, height: 900 });

    // 6. Probar botón Editar desde instancia compartida de Sofia
    await sofiaBrunoCard.getByRole('button', { name: 'Editar' }).click();
    await expect(page.getByRole('heading', { name: 'Editar Usuario' })).toBeVisible();
    await expect(page.getByLabel('Email')).toHaveValue('sofia@amuf.com');
    await page.getByRole('button', { name: 'Cancelar' }).click();

    // 7. Probar filtro "Filtrar por Socio Originador" -> Socio Beta SRL (id 2)
    await page.locator('#organigrama-socio-filter').selectOption('2');
    await expect(page.getByText(/Total nodos visibles:/i)).toContainText('3');
    await expect(page.locator('[data-testid="org-node-31"]')).toHaveCount(1);
    await expect(page.locator('[data-testid="org-node-31"]')).toHaveAttribute('data-shared', 'false');
    await expect(page.locator('[data-testid="org-node-21"]')).toHaveCount(0);

    expect(errors).toEqual([]);
  });
});
