import { describe, it, expect } from 'vitest';
import {
  buildOrganigramaHierarchy,
  countUniqueOrganigramaNodes,
} from './organigramaTree';

describe('organigramaTree utilities', () => {
  it('normaliza formas mixtas UsuarioResponse (nodes) y OrganigramaNodeResponse (roots) preservando compatibilidad', () => {
    const mixedFixture = {
      socios: [{ id: 10, razon_social: 'Mutual AMUF' }],
      nodes: [
        {
          id: 50,
          nombre_completo: 'Roberto Gerente Ext',
          email: 'gerext@amuf.com',
          rol: { id: 4, nombre: 'Gerente Externo' },
          is_active: true,
          supervisor_id: null,
          modo_alcance: 'TODO_SOCIO',
          comercializador_id: null,
          comercializador: null,
          socios_asignados: [{ id: 10, razon_social: 'Mutual AMUF' }],
          comercializadores_asignados: [],
        },
        {
          id: 51,
          nombre_completo: 'Ana Analista',
          email: 'ana@amuf.com',
          rol: { id: 5, nombre: 'Analista Externo' },
          is_active: true,
          supervisor_id: 50,
          modo_alcance: 'SUBGRUPO',
          comercializador_id: null,
          comercializador: null,
          socios_asignados: [{ id: 10, razon_social: 'Mutual AMUF' }],
          comercializadores_asignados: [
            { id: 52, nombre_completo: 'Carlos Vendedor', email: 'carlos@amuf.com', rol_nombre: 'Comercializador' },
          ],
        },
        {
          id: 52,
          nombre_completo: 'Carlos Vendedor',
          email: 'carlos@amuf.com',
          rol: { id: 6, nombre: 'Comercializador' },
          is_active: false,
          supervisor_id: 51,
          modo_alcance: 'PROPIO',
          comercializador_id: 100,
          comercializador: { id: 100, nombre: 'Vendedor Uno' },
          socios_asignados: [{ id: 10, razon_social: 'Mutual AMUF' }],
          comercializadores_asignados: [],
        },
      ],
      roots: [
        {
          id: 50,
          nombre_completo: 'Roberto Gerente Ext',
          email: 'gerext@amuf.com',
          rol: 'Gerente Externo',
          is_active: true,
          supervisor_id: null,
          modo_alcance: 'TODO_SOCIO',
          comercializador_id: null,
          comercializador_nombre: null,
          socios: [{ id: 10, razon_social: 'Mutual AMUF' }],
          comercializadores_asignados: [],
          hijos: [],
        },
      ],
    };

    const { roots, nodes, totalUniqueNodes } = buildOrganigramaHierarchy(mixedFixture);
    expect(roots).toHaveLength(1);
    expect(roots[0].id).toBe(50);
    expect(roots[0].rol).toBe('Gerente Externo');
    expect(roots[0].hijos).toHaveLength(1);
    expect(roots[0].hijos[0].id).toBe(51);
    expect(roots[0].hijos[0].hijos).toHaveLength(1);
    expect(roots[0].hijos[0].hijos[0]).toMatchObject({
      id: 52,
      rol: 'Comercializador',
      comercializador_nombre: 'Vendedor Uno',
      is_active: false,
      es_compartido: false,
    });
    expect(nodes).toHaveLength(3);
    expect(nodes.every((n) => n.hijos.length === 0)).toBe(true);
    expect(totalUniqueNodes).toBe(3);
    expect(countUniqueOrganigramaNodes(mixedFixture)).toBe(3);
  });

  it('construye Gerente -> Analista -> Comercializador incluso si Comercializador.supervisor_id apunta al Gerente', () => {
    const treeData = {
      nodes: [
        {
          id: 10,
          nombre_completo: 'Gerente AMUF',
          email: 'gerente@amuf.com',
          rol: 'Gerente Externo',
          is_active: true,
          supervisor_id: null,
          modo_alcance: 'TODO_SOCIO',
          socios: [{ id: 1, razon_social: 'AMUF' }],
          comercializadores_asignados: [],
          hijos: [],
        },
        {
          id: 20,
          nombre_completo: 'Analista Uno',
          email: 'an1@amuf.com',
          rol: 'Analista Externo',
          is_active: true,
          supervisor_id: 10,
          modo_alcance: 'SUBGRUPO',
          socios: [{ id: 1, razon_social: 'AMUF' }],
          comercializadores_asignados: [
            { id: 30, nombre_completo: 'Comercializador Asignado', email: 'c1@amuf.com', rol_nombre: 'Comercializador' },
          ],
          hijos: [],
        },
        {
          id: 30,
          nombre_completo: 'Comercializador Asignado',
          email: 'c1@amuf.com',
          rol: 'Comercializador',
          is_active: true,
          supervisor_id: 10,
          modo_alcance: 'PROPIO',
          socios: [{ id: 1, razon_social: 'AMUF' }],
          comercializadores_asignados: [],
          hijos: [],
        },
        {
          id: 31,
          nombre_completo: 'Comercializador Sin Analista',
          email: 'c2@amuf.com',
          rol: 'Comercializador',
          is_active: true,
          supervisor_id: 10,
          modo_alcance: 'PROPIO',
          socios: [{ id: 1, razon_social: 'AMUF' }],
          comercializadores_asignados: [],
          hijos: [],
        },
      ],
      roots: [],
    };

    const { roots, totalUniqueNodes } = buildOrganigramaHierarchy(treeData);
    expect(roots).toHaveLength(1);
    const gerente = roots[0];
    expect(gerente.id).toBe(10);

    // Bajo Gerente solo quedan Analista Uno y Comercializador Sin Analista (en orden Analista -> Comercializador)
    expect(gerente.hijos.map((h) => h.id)).toEqual([20, 31]);

    const analista = gerente.hijos[0];
    expect(analista.hijos).toHaveLength(1);
    expect(analista.hijos[0].id).toBe(30);
    expect(analista.hijos[0].es_compartido).toBe(false);
    expect(totalUniqueNodes).toBe(4);
    expect(countUniqueOrganigramaNodes(treeData)).toBe(4);
  });

  it('duplica comercializador compartido bajo cada analista con es_compartido=true, analistas_compartidos ordenados y cuenta nodos únicos', () => {
    const treeData = {
      nodes: [
        {
          id: 10,
          nombre_completo: 'Gerente',
          email: 'g@test.com',
          rol: 'Gerente Externo',
          is_active: true,
          supervisor_id: null,
          socios: [],
          comercializadores_asignados: [],
          hijos: [],
        },
        {
          id: 22,
          nombre_completo: 'Analista Dos',
          email: 'a2@test.com',
          rol: 'Analista Externo',
          is_active: true,
          supervisor_id: 10,
          socios: [],
          comercializadores_asignados: [
            { id: 31, nombre_completo: 'Vend Compartido', email: 'vsh@test.com', rol_nombre: 'Comercializador' },
          ],
          hijos: [],
        },
        {
          id: 21,
          nombre_completo: 'Analista Uno',
          email: 'a1@test.com',
          rol: 'Analista Externo',
          is_active: true,
          supervisor_id: 10,
          socios: [],
          comercializadores_asignados: [
            { id: 31, nombre_completo: 'Vend Compartido', email: 'vsh@test.com', rol_nombre: 'Comercializador' },
          ],
          hijos: [],
        },
        {
          id: 31,
          nombre_completo: 'Vend Compartido',
          email: 'vsh@test.com',
          rol: 'Comercializador',
          is_active: true,
          supervisor_id: 10,
          socios: [],
          comercializadores_asignados: [],
          hijos: [],
        },
      ],
      roots: [],
    };

    const { roots, nodes, totalUniqueNodes } = buildOrganigramaHierarchy(treeData);
    expect(roots).toHaveLength(1);
    const gerente = roots[0];
    // Orden determinista por rol + id ascendente -> Analista 21, Analista 22
    expect(gerente.hijos.map((a) => a.id)).toEqual([21, 22]);

    const childUnder21 = gerente.hijos[0].hijos[0];
    const childUnder22 = gerente.hijos[1].hijos[0];

    expect(childUnder21).not.toBe(childUnder22);
    expect(childUnder21.id).toBe(31);
    expect(childUnder22.id).toBe(31);
    expect(childUnder21.renderKey).not.toBe(childUnder22.renderKey);
    expect(childUnder21.parentNodeId).toBe(21);
    expect(childUnder22.parentNodeId).toBe(22);

    expect(childUnder21.es_compartido).toBe(true);
    expect(childUnder22.es_compartido).toBe(true);
    expect(childUnder21.analistas_compartidos.map((a) => a.id)).toEqual([21, 22]);
    expect(childUnder22.analistas_compartidos.map((a) => a.id)).toEqual([21, 22]);

    const flatShared = nodes.find((n) => n.id === 31);
    expect(flatShared.es_compartido).toBe(true);
    expect(flatShared.hijos).toEqual([]);

    // Total de usuarios únicos = 4 (no 5 tarjetas)
    expect(totalUniqueNodes).toBe(4);
    expect(countUniqueOrganigramaNodes(treeData)).toBe(4);
  });

  it('ubica comercializador sin analista ni gerente en roots y evita ciclos de supervisor_id', () => {
    const cyclicAndOrphan = {
      nodes: [],
      roots: [
        {
          id: 10,
          nombre_completo: 'Gerente A',
          email: 'ga@test.com',
          rol: 'Gerente Externo',
          is_active: true,
          supervisor_id: 20,
          socios: [],
          comercializadores_asignados: [],
          hijos: [
            {
              id: 20,
              nombre_completo: 'Analista B',
              email: 'ab@test.com',
              rol: 'Analista Externo',
              is_active: true,
              supervisor_id: 10,
              socios: [],
              comercializadores_asignados: [],
              hijos: [],
            },
          ],
        },
        {
          id: 40,
          nombre_completo: 'Comercializador Huérfano',
          email: 'orphan@test.com',
          rol: 'Comercializador',
          is_active: true,
          supervisor_id: null,
          socios: [],
          comercializadores_asignados: [],
          hijos: [],
        },
      ],
    };

    const { roots, totalUniqueNodes } = buildOrganigramaHierarchy(cyclicAndOrphan);
    // Ciclo roto determinísticamente sin bucle infinito y comercializador huérfano en roots
    const rootIds = roots.map((r) => r.id);
    expect(rootIds).toContain(40);
    expect(totalUniqueNodes).toBe(3);
    expect(countUniqueOrganigramaNodes(cyclicAndOrphan)).toBe(3);

    // Recolecta todos los IDs renderizados para asegurar que nadie se perdió
    const visited = new Set();
    const walk = (node) => {
      visited.add(node.id);
      (node.hijos || []).forEach(walk);
    };
    roots.forEach(walk);
    expect(visited).toEqual(new Set([10, 20, 40]));
  });

  it('filtra comercializadores_asignados fuera del conjunto visible V en roots y nodes', () => {
    const filteredData = {
      nodes: [
        {
          id: 10,
          nombre_completo: 'Gerente',
          email: 'g@test.com',
          rol: 'Gerente Externo',
          is_active: true,
          supervisor_id: null,
          socios: [{ id: 2, razon_social: 'Socio B' }],
          comercializadores_asignados: [],
          hijos: [],
        },
        {
          id: 20,
          nombre_completo: 'Analista',
          email: 'a@test.com',
          rol: 'Analista Externo',
          is_active: true,
          supervisor_id: 10,
          socios: [{ id: 2, razon_social: 'Socio B' }],
          comercializadores_asignados: [
            { id: 30, nombre_completo: 'Vend Visible', email: 'vv@test.com', rol_nombre: 'Comercializador' },
            { id: 99, nombre_completo: 'Vend Fuera de Filtro', email: 'vf@test.com', rol_nombre: 'Comercializador' },
          ],
          hijos: [],
        },
        {
          id: 30,
          nombre_completo: 'Vend Visible',
          email: 'vv@test.com',
          rol: 'Comercializador',
          is_active: true,
          supervisor_id: 20,
          socios: [{ id: 2, razon_social: 'Socio B' }],
          comercializadores_asignados: [],
          hijos: [],
        },
      ],
      roots: [],
    };

    const { roots, nodes } = buildOrganigramaHierarchy(filteredData);
    const analistaInTree = roots[0].hijos[0];
    expect(analistaInTree.comercializadores_asignados.map((c) => c.id)).toEqual([30]);
    const analistaFlat = nodes.find((n) => n.id === 20);
    expect(analistaFlat.comercializadores_asignados.map((c) => c.id)).toEqual([30]);
  });

  it('mantiene subordinados bajo un Gerente Externo con self-supervision (supervisor_id === id)', () => {
    const selfSupData = {
      nodes: [
        {
          id: 10,
          nombre_completo: 'Gerente SelfSup',
          email: 'gs@test.com',
          rol: 'Gerente Externo',
          is_active: true,
          supervisor_id: 10,
          socios: [],
          comercializadores_asignados: [],
          hijos: [],
        },
        {
          id: 20,
          nombre_completo: 'Analista Sub',
          email: 'as@test.com',
          rol: 'Analista Externo',
          is_active: true,
          supervisor_id: 10,
          socios: [],
          comercializadores_asignados: [],
          hijos: [],
        },
        {
          id: 30,
          nombre_completo: 'Comerc Sub',
          email: 'cs@test.com',
          rol: 'Comercializador',
          is_active: true,
          supervisor_id: 20,
          socios: [],
          comercializadores_asignados: [],
          hijos: [],
        },
      ],
      roots: [],
    };

    const { roots, totalUniqueNodes } = buildOrganigramaHierarchy(selfSupData);
    expect(roots.map((r) => r.id)).toEqual([10]);
    expect(roots[0].hijos.map((h) => h.id)).toEqual([20]);
    expect(roots[0].hijos[0].hijos.map((h) => h.id)).toEqual([30]);
    expect(totalUniqueNodes).toBe(3);
  });
});
