import { create } from 'zustand';
import axiosClient from '../api/axiosClient';
import { useAuthStore } from './useAuthStore';
import {
  ROLES_CHEQUES_READ,
  ROLES_FINANZAS_READ,
  getUserRole,
  hasRole,
  isExternalUser,
} from '../utils/roles';

const useAppStore = create((set) => ({
  nacionalidades: [],
  provincias: [],
  empleadores: [],
  socios: [],
  operadores: [],
  tasasYComisiones: [],
  relaciones: [],
  comercializadores: [],
  bancos: [],
  cuentas: [],
  conceptos: [],
  clasificaciones: [],
  comisionesDeuda: [],
  factoresRiesgo: [],
  multiplicadoresRiesgo: [],
  reglasPerfilesTransaccionales: [],
  penalties: [],
  politicasCrediticias: [],
  
  isLoadingAuxiliares: false,
  error: null,

  editingCompra: null,
  setEditingCompra: (compra) => set({ editingCompra: compra }),

  fetchAuxiliares: async () => {
    set({ isLoadingAuxiliares: true, error: null });
    const currentUser = useAuthStore.getState().user;
    const isExt = isExternalUser(currentUser);

    try {
      if (isExt) {
        const [provRes, empRes, sociosRes, tasasRes, comerRes, nacRes, reglasRes, politicasRes] = await Promise.all([
          axiosClient.get('/api/v1/auxiliares/provincias').catch(() => ({ data: [] })),
          axiosClient.get('/api/v1/auxiliares/empleadores').catch(() => ({ data: [] })),
          axiosClient.get('/api/v1/auxiliares/socios').catch(() => ({ data: [] })),
          axiosClient.get('/api/v1/auxiliares/tasas_y_comisiones').catch(() => ({ data: [] })),
          axiosClient.get('/api/v1/auxiliares/comercializadores').catch(() => ({ data: [] })),
          axiosClient.get('/api/v1/auxiliares/nacionalidades').catch(() => ({ data: [] })),
          axiosClient.get('/api/v1/auxiliares/reglas_perfiles_transaccionales').catch(() => ({ data: [] })),
          axiosClient.get('/api/v1/auxiliares/politicas_crediticias').catch(() => ({ data: [] })),
        ]);

        set({
          provincias: provRes.data,
          empleadores: empRes.data,
          socios: sociosRes.data,
          tasasYComisiones: tasasRes.data,
          comercializadores: comerRes.data,
          nacionalidades: nacRes.data,
          reglasPerfilesTransaccionales: reglasRes.data,
          politicasCrediticias: politicasRes.data,
          operadores: [],
          relaciones: [],
          bancos: [],
          cuentas: [],
          conceptos: [],
          clasificaciones: [],
          comisionesDeuda: [],
          factoresRiesgo: [],
          multiplicadoresRiesgo: [],
          penalties: [],
          isLoadingAuxiliares: false,
        });
        return;
      }

      const hasUserRole = Boolean(getUserRole(currentUser));
      const canReadCheques = !hasUserRole || hasRole(currentUser, ROLES_CHEQUES_READ);
      const canReadFinanzas = !hasUserRole || hasRole(currentUser, ROLES_FINANZAS_READ);
      const emptyRes = Promise.resolve({ data: [] });

      const [provRes, empRes, sociosRes, operadoresRes, tasasRes, relacionesRes, comerRes, bancosRes, cuentasRes, conceptosRes, subRes, comDeudaRes, nacRes, factoresRes, multsRes, reglasRes, penaltiesRes, politicasRes] = await Promise.all([
        axiosClient.get('/api/v1/auxiliares/provincias').catch(() => ({ data: [] })),
        axiosClient.get('/api/v1/auxiliares/empleadores').catch(() => ({ data: [] })),
        axiosClient.get('/api/v1/auxiliares/socios').catch(() => ({ data: [] })),
        canReadCheques ? axiosClient.get('/api/cheques/operadores').catch(() => ({ data: [] })) : emptyRes,
        axiosClient.get('/api/v1/auxiliares/tasas_y_comisiones').catch(() => ({ data: [] })),
        axiosClient.get('/api/v1/auxiliares/relaciones').catch(() => ({ data: [] })),
        axiosClient.get('/api/v1/auxiliares/comercializadores').catch(() => ({ data: [] })),
        canReadFinanzas ? axiosClient.get('/api/finanzas/bancos').catch(() => ({ data: [] })) : emptyRes,
        canReadFinanzas ? axiosClient.get('/api/finanzas/cuentas').catch(() => ({ data: [] })) : emptyRes,
        canReadFinanzas ? axiosClient.get('/api/finanzas/conceptos').catch(() => ({ data: [] })) : emptyRes,
        canReadFinanzas ? axiosClient.get('/api/finanzas/clasificaciones').catch(() => ({ data: [] })) : emptyRes,
        axiosClient.get('/api/v1/auxiliares/comisiones_deuda').catch(() => ({ data: [] })),
        axiosClient.get('/api/v1/auxiliares/nacionalidades').catch(() => ({ data: [] })),
        axiosClient.get('/api/v1/auxiliares/factores_riesgo').catch(() => ({ data: [] })),
        axiosClient.get('/api/v1/auxiliares/multiplicadores_riesgo').catch(() => ({ data: [] })),
        axiosClient.get('/api/v1/auxiliares/reglas_perfiles_transaccionales').catch(() => ({ data: [] })),
        axiosClient.get('/api/v1/auxiliares/penalties').catch(() => ({ data: [] })),
        axiosClient.get('/api/v1/auxiliares/politicas_crediticias').catch(() => ({ data: [] }))
      ]);

      set({
        provincias: provRes.data,
        empleadores: empRes.data,
        socios: sociosRes.data,
        operadores: operadoresRes.data,
        tasasYComisiones: tasasRes.data,
        relaciones: relacionesRes.data,
        comercializadores: comerRes.data,
        bancos: bancosRes.data,
        cuentas: cuentasRes.data,
        conceptos: conceptosRes.data,
        clasificaciones: subRes.data,
        comisionesDeuda: comDeudaRes.data,
        nacionalidades: nacRes.data,
        factoresRiesgo: factoresRes.data,
        multiplicadoresRiesgo: multsRes.data,
        reglasPerfilesTransaccionales: reglasRes.data,
        penalties: penaltiesRes.data,
        politicasCrediticias: politicasRes.data,
        isLoadingAuxiliares: false,
      });
    } catch (error) {
      set({ error: error.message, isLoadingAuxiliares: false });
    }
  },

  // State to hold global API connection status
  apiStatus: 'Conectando...',
  checkApiStatus: async () => {
    try {
      await axiosClient.get('/api/v1/health'); // Simple ping
      const isLocalHost =
        typeof window !== 'undefined' &&
        (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
      set({ apiStatus: isLocalHost ? 'Conectado (API Local)' : 'Conectado en línea' });
    } catch {
      set({ apiStatus: 'Desconectado' });
    }
  },

  // State to hold system modules activation status
  systemModules: {
    creditos: true,
    cheques: true,
    inversores: true,
    finanzas: true,
  },
  isLoadingModules: false,

  fetchSystemModules: async () => {
    try {
      const res = await axiosClient.get('/api/v1/system/modules');
      if (res.data && res.data.modulos) {
        set({ systemModules: res.data.modulos });
      }
    } catch (error) {
      console.error("Error fetching system modules:", error);
    }
  },

  updateSystemModules: async (newModules) => {
    set({ isLoadingModules: true });
    try {
      const res = await axiosClient.put('/api/v1/system/modules', { modulos: newModules });
      if (res.data && res.data.modulos) {
        set({ systemModules: res.data.modulos, isLoadingModules: false });
        return { success: true, modulos: res.data.modulos };
      }
      set({ isLoadingModules: false });
      return { success: true };
    } catch (error) {
      set({ isLoadingModules: false });
      throw error;
    }
  }
}));

export default useAppStore;
