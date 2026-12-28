const ROLE_PRIORITY = {
  'Gerente Externo': 0,
  'Analista Externo': 1,
  Comercializador: 2,
};

const getRolePriority = (rol) =>
  Object.prototype.hasOwnProperty.call(ROLE_PRIORITY, rol) ? ROLE_PRIORITY[rol] : 3;

const isGerente = (node) => node?.rol === 'Gerente Externo';
const isAnalista = (node) => node?.rol === 'Analista Externo';
const isComercializador = (node) => node?.rol === 'Comercializador';

const toNumericId = (id) => {
  const num = Number(id);
  return Number.isNaN(num) ? id : num;
};

const compareIdsAsc = (a, b) => {
  const numA = Number(a);
  const numB = Number(b);
  if (!Number.isNaN(numA) && !Number.isNaN(numB)) {
    return numA - numB;
  }
  return String(a).localeCompare(String(b));
};

const compareTreeNodes = (a, b) => {
  const prioDiff = getRolePriority(a.rol) - getRolePriority(b.rol);
  if (prioDiff !== 0) return prioDiff;
  return compareIdsAsc(a.id, b.id);
};

const normalizeRawNode = (raw) => {
  if (!raw || raw.id == null) return null;

  const rol =
    typeof raw.rol === 'object' && raw.rol !== null
      ? raw.rol.nombre || ''
      : raw.rol || '';

  const socios =
    Array.isArray(raw.socios) && raw.socios.length > 0
      ? raw.socios
      : Array.isArray(raw.socios_asignados)
        ? raw.socios_asignados
        : [];

  const comercializadorNombre =
    raw.comercializador_nombre ?? raw.comercializador?.nombre ?? null;
  const comercializadorId =
    raw.comercializador_id ?? raw.comercializador?.id ?? null;

  const comercializadoresAsignados = Array.isArray(raw.comercializadores_asignados)
    ? raw.comercializadores_asignados
    : [];

  return {
    id: toNumericId(raw.id),
    nombre_completo: raw.nombre_completo || '',
    email: raw.email || '',
    rol,
    is_active: Boolean(raw.is_active),
    supervisor_id: raw.supervisor_id != null ? toNumericId(raw.supervisor_id) : null,
    modo_alcance: raw.modo_alcance ?? null,
    comercializador_id:
      comercializadorId != null ? toNumericId(comercializadorId) : null,
    comercializador_nombre: comercializadorNombre,
    socios: socios.map((s) => ({ ...s })),
    comercializadores_asignados: comercializadoresAsignados.map((c) => ({ ...c })),
    es_compartido: Boolean(raw.es_compartido),
    analistas_compartidos: Array.isArray(raw.analistas_compartidos)
      ? raw.analistas_compartidos.map((a) => ({ ...a }))
      : [],
    hijos: [],
  };
};

const mergeNormalizedNodes = (baseNode, rootNode) => {
  if (!baseNode) return rootNode;
  if (!rootNode) return baseNode;

  return {
    id: rootNode.id ?? baseNode.id,
    nombre_completo: rootNode.nombre_completo || baseNode.nombre_completo || '',
    email: rootNode.email || baseNode.email || '',
    rol: rootNode.rol || baseNode.rol || '',
    is_active:
      rootNode.is_active !== undefined ? Boolean(rootNode.is_active) : baseNode.is_active,
    supervisor_id: rootNode.supervisor_id ?? baseNode.supervisor_id ?? null,
    modo_alcance: rootNode.modo_alcance ?? baseNode.modo_alcance ?? null,
    comercializador_id: rootNode.comercializador_id ?? baseNode.comercializador_id ?? null,
    comercializador_nombre:
      rootNode.comercializador_nombre ?? baseNode.comercializador_nombre ?? null,
    socios: rootNode.socios.length > 0 ? rootNode.socios : baseNode.socios,
    comercializadores_asignados:
      rootNode.comercializadores_asignados.length > 0
        ? rootNode.comercializadores_asignados
        : baseNode.comercializadores_asignados,
    es_compartido: rootNode.es_compartido || baseNode.es_compartido,
    analistas_compartidos:
      rootNode.analistas_compartidos.length > 0
        ? rootNode.analistas_compartidos
        : baseNode.analistas_compartidos,
    hijos: [],
  };
};

const collectRootNodesRecursive = (roots, visitor) => {
  if (!Array.isArray(roots)) return;
  for (const raw of roots) {
    if (!raw || raw.id == null) continue;
    visitor(raw);
    if (Array.isArray(raw.hijos) && raw.hijos.length > 0) {
      collectRootNodesRecursive(raw.hijos, visitor);
    }
  }
};

const createCleanNodeCopy = (node, visibleIdSet = null) => ({
  id: node.id,
  nombre_completo: node.nombre_completo,
  email: node.email,
  rol: node.rol,
  is_active: node.is_active,
  supervisor_id: node.supervisor_id,
  modo_alcance: node.modo_alcance,
  comercializador_id: node.comercializador_id,
  comercializador_nombre: node.comercializador_nombre,
  socios: node.socios.map((s) => ({ ...s })),
  comercializadores_asignados: node.comercializadores_asignados
    .filter(
      (c) =>
        c &&
        c.id != null &&
        (!visibleIdSet || visibleIdSet.has(toNumericId(c.id)))
    )
    .map((c) => ({ ...c })),
  es_compartido: false,
  analistas_compartidos: [],
  hijos: [],
});

const sortTreeRecursively = (nodes, parentId = null) => {
  nodes.sort(compareTreeNodes);
  for (const node of nodes) {
    if (!node.renderKey) {
      node.renderKey = `${parentId ?? 'root'}-${node.id}`;
    }
    if (node.parentNodeId === undefined) {
      node.parentNodeId = parentId;
    }
    if (Array.isArray(node.hijos) && node.hijos.length > 0) {
      sortTreeRecursively(node.hijos, node.id);
    }
  }
};

export function countUniqueOrganigramaNodes(treeData) {
  if (!treeData || typeof treeData !== 'object') return 0;

  const uniqueIds = new Set();
  if (Array.isArray(treeData.nodes)) {
    for (const raw of treeData.nodes) {
      if (raw && raw.id != null) {
        uniqueIds.add(toNumericId(raw.id));
      }
    }
  }
  collectRootNodesRecursive(treeData.roots, (raw) => {
    uniqueIds.add(toNumericId(raw.id));
  });

  return uniqueIds.size;
}

export function buildOrganigramaHierarchy(treeData) {
  const socios = Array.isArray(treeData?.socios) ? treeData.socios : [];
  if (!treeData || typeof treeData !== 'object') {
    return { roots: [], nodes: [], socios, totalUniqueNodes: 0 };
  }

  const normalizedById = new Map();

  if (Array.isArray(treeData.nodes)) {
    for (const raw of treeData.nodes) {
      const normalized = normalizeRawNode(raw);
      if (normalized) {
        normalizedById.set(normalized.id, normalized);
      }
    }
  }

  collectRootNodesRecursive(treeData.roots, (raw) => {
    const normalized = normalizeRawNode(raw);
    if (!normalized) return;
    const existing = normalizedById.get(normalized.id);
    normalizedById.set(normalized.id, mergeNormalizedNodes(existing, normalized));
  });

  const visibleUsers = Array.from(normalizedById.values()).sort((a, b) =>
    compareIdsAsc(a.id, b.id)
  );
  const visibleIdSet = new Set(visibleUsers.map((user) => user.id));

  const nodeById = new Map();
  for (const user of visibleUsers) {
    nodeById.set(user.id, createCleanNodeCopy(user, visibleIdSet));
  }

  const createsCycle = (parentId, childId) => {
    if (parentId === childId) return true;
    const visited = new Set();
    let curr = parentId;
    while (curr != null && !visited.has(curr)) {
      if (curr === childId) return true;
      visited.add(curr);
      const parentNode = nodeById.get(curr);
      curr = parentNode ? parentNode.supervisor_id : null;
    }
    return false;
  };

  const roots = [];

  // Step 1: Hierarchy of Gerentes and Analistas (Gerente -> Analista)
  for (const user of visibleUsers) {
    if (isComercializador(user)) continue;

    const node = nodeById.get(user.id);
    const supId = node.supervisor_id;
    const sup = supId != null ? nodeById.get(supId) : null;

    if (
      sup &&
      sup.id !== node.id &&
      !isComercializador(sup) &&
      !createsCycle(sup.id, node.id)
    ) {
      sup.hijos.push(node);
    } else {
      roots.push(node);
    }
  }

  const sharedMetaByComId = new Map();

  // Step 2: Associate each Comercializador with visible Analistas or fallback Gerentes
  for (const user of visibleUsers) {
    if (!isComercializador(user)) continue;

    const baseCom = nodeById.get(user.id);

    const assignedAnalysts = visibleUsers
      .filter(
        (candidate) =>
          isAnalista(candidate) &&
          (user.supervisor_id === candidate.id ||
            candidate.comercializadores_asignados.some(
              (assigned) => toNumericId(assigned.id) === user.id
            ))
      )
      .sort((a, b) => compareIdsAsc(a.id, b.id));

    if (assignedAnalysts.length > 0) {
      const isShared = assignedAnalysts.length > 1;
      const sharedAnalystsSummary = isShared
        ? assignedAnalysts.map((a) => ({
            id: a.id,
            nombre_completo: a.nombre_completo,
            email: a.email,
            rol_nombre: a.rol,
          }))
        : [];

      sharedMetaByComId.set(user.id, {
        es_compartido: isShared,
        analistas_compartidos: sharedAnalystsSummary,
      });

      for (const analyst of assignedAnalysts) {
        const clone = {
          ...createCleanNodeCopy(baseCom, visibleIdSet),
          es_compartido: isShared,
          analistas_compartidos: sharedAnalystsSummary.map((s) => ({ ...s })),
          renderKey: `${analyst.id}-${user.id}`,
          parentNodeId: analyst.id,
        };
        nodeById.get(analyst.id).hijos.push(clone);
      }
      continue;
    }

    // Case B: No visible Analista assigned -> deterministic Gerente fallback
    const managerById = new Map();
    const gSup = user.supervisor_id != null ? nodeById.get(user.supervisor_id) : null;
    if (gSup && isGerente(gSup)) {
      managerById.set(gSup.id, gSup);
    }

    const managersByNm = visibleUsers
      .filter(
        (candidate) =>
          isGerente(candidate) &&
          candidate.comercializadores_asignados.some(
            (assigned) => toNumericId(assigned.id) === user.id
          )
      )
      .sort((a, b) => compareIdsAsc(a.id, b.id));

    for (const mgr of managersByNm) {
      if (!managerById.has(mgr.id)) {
        managerById.set(mgr.id, nodeById.get(mgr.id));
      }
    }

    const assignedManagers = Array.from(managerById.values());

    if (assignedManagers.length > 0) {
      const isSharedMgr = assignedManagers.length > 1;
      sharedMetaByComId.set(user.id, {
        es_compartido: isSharedMgr,
        analistas_compartidos: [],
      });

      for (const mgr of assignedManagers) {
        const clone = {
          ...createCleanNodeCopy(baseCom, visibleIdSet),
          es_compartido: isSharedMgr,
          analistas_compartidos: [],
          renderKey: `${mgr.id}-${user.id}`,
          parentNodeId: mgr.id,
        };
        mgr.hijos.push(clone);
      }
    } else {
      sharedMetaByComId.set(user.id, {
        es_compartido: false,
        analistas_compartidos: [],
      });
      roots.push({
        ...createCleanNodeCopy(baseCom, visibleIdSet),
        es_compartido: false,
        analistas_compartidos: [],
        renderKey: `root-${user.id}`,
        parentNodeId: null,
      });
    }
  }

  sortTreeRecursively(roots, null);

  const flatNodes = visibleUsers.map((user) => {
    const meta = sharedMetaByComId.get(user.id);
    return {
      ...createCleanNodeCopy(user, visibleIdSet),
      es_compartido: meta ? meta.es_compartido : false,
      analistas_compartidos: meta
        ? meta.analistas_compartidos.map((a) => ({ ...a }))
        : [],
    };
  });

  return {
    roots,
    nodes: flatNodes,
    socios,
    totalUniqueNodes: flatNodes.length,
  };
}
