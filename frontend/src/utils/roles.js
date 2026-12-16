export const EXTERNAL_ROLES = [
  'Gerente Externo',
  'Analista Externo',
  'Comercializador',
];

export const INTERNAL_ROLES = [
  'Administrador',
  'Gerente',
  'Auditor / Solo Lectura',
  'Operador de Cobranzas',
  'Oficial de Crédito',
  'Operador de Inversiones',
  'Responsable de Finanzas',
];

export const INTERNAL_APPROVER_ROLES = [
  'Administrador',
  'Gerente',
  'Oficial de Crédito',
];

export const EXTERNAL_SUPERVISOR_ROLES = [
  'Gerente Externo',
  'Analista Externo',
];

export const ESTADOS_TRAMITE_EXTERNO = [
  'CARGANDO',
  'PENDIENTE_ANALISIS',
  'OBSERVADO',
  'ANALIZADO',
];

export const ESTADOS_PRE_APROBACION = [
  'CARGANDO',
  'PENDIENTE_ANALISIS',
  'OBSERVADO',
  'ANALIZADO',
  'FIRMADO',
];

export const getUserRole = (user) => {
  if (!user) return '';
  if (typeof user.rol === 'object' && user.rol !== null) {
    return user.rol.nombre || '';
  }
  return user.rol || '';
};

export const isExternalUser = (user) => {
  if (!user) return false;
  if (user.es_externo === true) return true;
  return EXTERNAL_ROLES.includes(getUserRole(user));
};

export const isExternalSupervisor = (user) => {
  return EXTERNAL_SUPERVISOR_ROLES.includes(getUserRole(user));
};

export const isInternalApprover = (user) => {
  return INTERNAL_APPROVER_ROLES.includes(getUserRole(user));
};
