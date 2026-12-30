export const EXTERNAL_ROLES = [
  'Gerente Externo',
  'Analista Externo',
  'Comercializador',
];

export const INTERNAL_ROLES = [
  'Administrador',
  'Gerente',
  'Socio / Directorio',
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

// --- Permisos de navegación y operación por dominio ---

export const ROLES_ADMIN_ONLY = ['Administrador'];

export const ROLES_SYSTEM_READ = [
  'Administrador',
  'Socio / Directorio',
];

export const ROLES_USUARIOS = [
  'Administrador',
  'Gerente',
  'Gerente Externo',
  'Socio / Directorio',
];

export const ROLES_USUARIOS_WRITE = [
  'Administrador',
  'Gerente',
  'Gerente Externo',
];

export const ROLES_ARCA_STATUS = [
  'Administrador',
  'Gerente',
  'Socio / Directorio',
  'Auditor / Solo Lectura',
  'Responsable de Finanzas',
];

export const ROLES_DASHBOARD_GLOBAL = [
  'Administrador',
  'Gerente',
  'Socio / Directorio',
  'Auditor / Solo Lectura',
  'Responsable de Finanzas',
];

export const ROLES_SIMULATION = [
  'Administrador',
  'Gerente',
  'Socio / Directorio',
  'Auditor / Solo Lectura',
  'Oficial de Crédito',
  ...EXTERNAL_ROLES,
];

export const ROLES_CLIENTES_INTERNAL_READ = [
  'Administrador',
  'Gerente',
  'Socio / Directorio',
  'Auditor / Solo Lectura',
  'Oficial de Crédito',
  'Operador de Cobranzas',
];

export const ROLES_CLIENTES_READ = [
  ...ROLES_CLIENTES_INTERNAL_READ,
  ...EXTERNAL_ROLES,
];

export const ROLES_CLIENTES_WRITE = [
  'Administrador',
  'Gerente',
  'Oficial de Crédito',
];

export const ROLES_CREDITOS_READ = [
  'Administrador',
  'Gerente',
  'Socio / Directorio',
  'Auditor / Solo Lectura',
  'Oficial de Crédito',
  'Operador de Cobranzas',
  ...EXTERNAL_ROLES,
];

export const ROLES_CREDITOS_ORIGINATION = [
  'Administrador',
  'Gerente',
  'Oficial de Crédito',
  ...EXTERNAL_ROLES,
];

export const ROLES_CREDITOS_PROCESOS = [
  'Administrador',
  'Gerente',
  'Oficial de Crédito',
];

export const ROLES_COBRANZAS_READ = [
  'Administrador',
  'Gerente',
  'Socio / Directorio',
  'Auditor / Solo Lectura',
  'Operador de Cobranzas',
];

export const ROLES_COBRANZAS_WRITE = [
  'Administrador',
  'Gerente',
  'Operador de Cobranzas',
];

export const ROLES_FACTURACION_CREDITOS_READ = [
  'Administrador',
  'Gerente',
  'Socio / Directorio',
  'Auditor / Solo Lectura',
  'Responsable de Finanzas',
];

export const ROLES_FACTURACION_CREDITOS_WRITE = [
  'Administrador',
  'Gerente',
  'Responsable de Finanzas',
];

export const ROLES_CARTERAS_OPERACIONES_READ = [
  'Administrador',
  'Gerente',
  'Socio / Directorio',
  'Auditor / Solo Lectura',
  'Responsable de Finanzas',
];

export const ROLES_CARTERAS_OPERACIONES_WRITE = [
  'Administrador',
  'Gerente',
  'Responsable de Finanzas',
];

export const ROLES_LIQUIDACIONES_READ = [
  'Administrador',
  'Gerente',
  'Socio / Directorio',
  'Auditor / Solo Lectura',
  'Operador de Cobranzas',
  'Responsable de Finanzas',
];

export const ROLES_LIQUIDACIONES_WRITE = [
  'Administrador',
  'Gerente',
  'Operador de Cobranzas',
  'Responsable de Finanzas',
];

export const ROLES_REPORTES_SALDOS = [
  'Administrador',
  'Gerente',
  'Socio / Directorio',
  'Auditor / Solo Lectura',
  'Oficial de Crédito',
  'Operador de Cobranzas',
  'Responsable de Finanzas',
];

export const ROLES_REPORTES_BCRA = [
  'Administrador',
  'Gerente',
  'Socio / Directorio',
  'Auditor / Solo Lectura',
];

export const ROLES_REPORTES_UIF = [
  'Administrador',
  'Gerente',
  'Socio / Directorio',
  'Auditor / Solo Lectura',
  'Responsable de Finanzas',
];

export const ROLES_REPORTES_REGULADOS = [
  'Administrador',
  'Gerente',
  'Socio / Directorio',
  'Auditor / Solo Lectura',
  'Responsable de Finanzas',
];

export const ROLES_CHEQUES_READ = [
  'Administrador',
  'Gerente',
  'Socio / Directorio',
  'Auditor / Solo Lectura',
  'Responsable de Finanzas',
];

export const ROLES_CHEQUES_WRITE = [
  'Administrador',
  'Gerente',
  'Responsable de Finanzas',
];

export const ROLES_INVERSORES_READ = [
  'Administrador',
  'Gerente',
  'Socio / Directorio',
  'Auditor / Solo Lectura',
  'Operador de Inversiones',
  'Responsable de Finanzas',
];

export const ROLES_INVERSORES_WRITE = [
  'Administrador',
  'Gerente',
  'Operador de Inversiones',
];

export const ROLES_FINANZAS_READ = [
  'Administrador',
  'Gerente',
  'Socio / Directorio',
  'Auditor / Solo Lectura',
  'Responsable de Finanzas',
];

export const ROLES_FINANZAS_WRITE = [
  'Administrador',
  'Gerente',
  'Responsable de Finanzas',
];

export const ROLES_AUXILIARES_READ = [
  'Administrador',
  'Gerente',
  'Socio / Directorio',
  'Auditor / Solo Lectura',
  'Responsable de Finanzas',
];

export const FINANZAS_EDITABLE_AUX_TABLES = [
  'bancos',
  'cuentas',
  'conceptos',
  'clasificaciones',
  'operadores',
];

export const ROLES_PAPELERIA_READ = [
  'Administrador',
  'Gerente',
  'Socio / Directorio',
  'Auditor / Solo Lectura',
];

export const ROLES_PAPELERIA_WRITE = [
  'Administrador',
  'Gerente',
];

export const getUserRole = (user) => {
  if (!user) return '';
  if (typeof user.rol === 'object' && user.rol !== null) {
    return user.rol.nombre || '';
  }
  return user.rol || '';
};

export const hasRole = (user, allowedRoles = []) => {
  const role = getUserRole(user);
  if (!role) return false;
  return role === 'Administrador' || allowedRoles.includes(role);
};

export const hasWriteRole = (user, allowedWriteRoles = []) => {
  const role = getUserRole(user);
  if (!role) return true;
  return role === 'Administrador' || allowedWriteRoles.includes(role);
};

export const isSocioUser = (user) => {
  return getUserRole(user) === 'Socio / Directorio';
};

export const isAuditorUser = (user) => {
  const role = getUserRole(user);
  return role === 'Auditor / Solo Lectura' || role === 'Auditor';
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

export const canEditAuxTable = (user, tableKey) => {
  const role = getUserRole(user);
  if (!role) return true;
  if (role === 'Administrador' || role === 'Gerente') return true;
  if (role === 'Responsable de Finanzas') {
    return FINANZAS_EDITABLE_AUX_TABLES.includes(tableKey);
  }
  return false;
};

export const getDefaultHomeRoute = (user, systemModules = {}) => {
  const role = getUserRole(user);
  const creditosOn = systemModules?.creditos !== false;
  const chequesOn = systemModules?.cheques !== false;
  const inversoresOn = systemModules?.inversores !== false;
  const finanzasOn = systemModules?.finanzas !== false;

  if (isExternalUser(user)) {
    if (creditosOn) return '/creditos';
    if (role === 'Gerente Externo') return '/usuarios';
    return null;
  }

  if (role === 'Oficial de Crédito') {
    return creditosOn ? '/creditos' : null;
  }

  if (role === 'Operador de Cobranzas') {
    return creditosOn ? '/cobranzas' : null;
  }

  if (role === 'Operador de Inversiones') {
    return inversoresOn ? '/inversores' : null;
  }

  if (role === 'Responsable de Finanzas') {
    if (creditosOn) return '/dashboard-cartera';
    if (finanzasOn) return '/finanzas';
    if (chequesOn) return '/cheques';
    if (inversoresOn) return '/inversores';
    return '/auxiliares';
  }

  // Administrador, Gerente, Socio / Directorio, Auditor / Solo Lectura
  if (creditosOn) return '/dashboard-cartera';
  if (chequesOn) return '/cheques';
  if (inversoresOn) return '/inversores';
  if (finanzasOn) return '/finanzas';
  return '/auxiliares';
};
