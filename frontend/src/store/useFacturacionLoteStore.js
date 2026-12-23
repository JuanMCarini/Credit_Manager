import { create } from 'zustand';
import axiosClient from '../api/axiosClient';
import { useAuthStore } from './useAuthStore';
import { isExternalUser } from '../utils/roles';

const STORAGE_KEY_PREFIX = 'facturacion_initiated_lote_id_';

const getStorageKey = (userId) => {
  if (userId === null || userId === undefined || userId === '') return null;
  return `${STORAGE_KEY_PREFIX}${userId}`;
};

const readInitiatedLoteId = (userId) => {
  if (typeof sessionStorage === 'undefined') return null;
  const key = getStorageKey(userId);
  if (!key) return null;
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
};

const writeInitiatedLoteId = (userId, loteId) => {
  if (typeof sessionStorage === 'undefined') return;
  const key = getStorageKey(userId);
  if (!key || !loteId) return;
  try {
    sessionStorage.setItem(key, String(loteId));
  } catch {
    // ignore storage quota errors
  }
};

const clearUserInitiatedLoteId = (userId) => {
  if (typeof sessionStorage === 'undefined') return;
  const key = getStorageKey(userId);
  if (!key) return;
  try {
    sessionStorage.removeItem(key);
  } catch {
    // ignore storage errors
  }
};

const clearAllInitiatedLoteStorage = () => {
  if (typeof sessionStorage === 'undefined') return;
  try {
    const keysToRemove = [];
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith('facturacion_initiated_lote_id')) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => sessionStorage.removeItem(k));
  } catch {
    // ignore storage errors
  }
};

let stateEpoch = 0;

export const useFacturacionLoteStore = create((set, get) => ({
  activo: false,
  isLocked: false,
  lote: null,
  summaryLote: null,
  initiatedLoteId: null,
  lastObservedActiveLoteId: null,
  completionToast: null,
  lastCompletedSeq: 0,
  isCancelling: false,
  cancelError: null,

  startBatchLote: (lote) => {
    stateEpoch += 1;
    const user = useAuthStore.getState().user;
    const loteId = lote?.id ?? null;
    if (loteId && user?.id != null) {
      writeInitiatedLoteId(user.id, loteId);
    }
    set({
      activo: true,
      isLocked: true,
      lote: lote || null,
      summaryLote: null,
      initiatedLoteId: loteId,
      lastObservedActiveLoteId: loteId,
      completionToast: null,
      isCancelling: false,
      cancelError: null,
    });
  },

  triggerLockFrom423: () => {
    stateEpoch += 1;
    set({
      isLocked: true,
      summaryLote: null,
      completionToast: null,
    });
    const user = useAuthStore.getState().user;
    const pathname =
      typeof window !== 'undefined' ? window.location.pathname : '/';
    return get().pollActiveLote({ user, pathname });
  },

  pollActiveLote: async ({ user, pathname } = {}) => {
    const effectiveUser =
      user !== undefined ? user : useAuthStore.getState().user;
    if (!effectiveUser) return;

    const effectivePathname =
      pathname !== undefined
        ? pathname
        : typeof window !== 'undefined'
          ? window.location.pathname
          : '/';

    const startEpoch = stateEpoch;
    let res;
    try {
      res = await axiosClient.get('/api/v1/facturacion/lotes/activo');
    } catch (error) {
      console.error('Error al consultar lote de facturación activo:', error);
      // Preserve current isLocked / activo on transient polling errors
      return;
    }

    if (startEpoch !== stateEpoch) {
      return;
    }

    if (
      !res?.data ||
      typeof res.data !== 'object' ||
      typeof res.data.activo !== 'boolean'
    ) {
      return;
    }

    const external = isExternalUser(effectiveUser);
    const isOnFacturacion = effectivePathname.startsWith('/facturacion');

    if (res.data.activo === true) {
      const activeLote = res.data.lote;
      if (!activeLote) {
        set({
          activo: true,
          isLocked: true,
          summaryLote: null,
          completionToast: null,
        });
        return;
      }
      const isInitiator =
        effectiveUser?.id != null &&
        activeLote.iniciado_por_usuario_id === effectiveUser.id;

      if (!external && (isInitiator || isOnFacturacion) && effectiveUser?.id != null) {
        writeInitiatedLoteId(effectiveUser.id, activeLote.id);
      }

      set((state) => ({
        activo: true,
        isLocked: true,
        lote: activeLote,
        summaryLote: null,
        lastObservedActiveLoteId: activeLote.id ?? state.lastObservedActiveLoteId,
        initiatedLoteId: isInitiator ? activeLote.id : state.initiatedLoteId,
        completionToast: null,
      }));
      return;
    }

    // res.data.activo === false
    const currentState = get();
    const storedLoteId = readInitiatedLoteId(effectiveUser?.id);
    const prevLoteId =
      currentState.lote?.id ?? currentState.lastObservedActiveLoteId ?? null;
    const targetLoteId =
      prevLoteId ?? currentState.initiatedLoteId ?? storedLoteId;
    const wasTracking = Boolean(
      currentState.isLocked ||
        currentState.activo ||
        prevLoteId ||
        currentState.initiatedLoteId ||
        storedLoteId
    );

    if (!wasTracking) {
      return;
    }

    const isInitiatorCandidate = Boolean(
      currentState.initiatedLoteId ||
        storedLoteId ||
        (currentState.lote?.iniciado_por_usuario_id != null &&
          currentState.lote.iniciado_por_usuario_id === effectiveUser?.id)
    );

    // Advance epoch and clear active-tracking state synchronously to prevent
    // concurrent polls from double-fetching terminal summary details.
    stateEpoch += 1;
    const transitionEpoch = stateEpoch;
    const prevTipoLote = currentState.lote?.tipo_lote ?? null;
    clearUserInitiatedLoteId(effectiveUser?.id);

    set({
      activo: false,
      isLocked: false,
      lote: null,
      initiatedLoteId: null,
      lastObservedActiveLoteId: null,
      isCancelling: false,
      cancelError: null,
    });

    const showGenericCompletion = (estado = 'FINALIZADO', tipoLote = prevTipoLote) => {
      const message =
        !external && tipoLote === 'ANULACION_NC'
          ? 'El proceso de anulación masiva con Notas de Crédito ha finalizado. La aplicación ya está disponible.'
          : 'El proceso de facturación masiva ha finalizado. La aplicación ya está disponible.';
      set({
        completionToast: {
          message,
          estado,
        },
      });
    };

    if (external) {
      showGenericCompletion('FINALIZADO', null);
      return;
    }

    if (targetLoteId && (isOnFacturacion || isInitiatorCandidate)) {
      try {
        const detailRes = await axiosClient.get(
          `/api/v1/facturacion/lotes/${targetLoteId}`
        );
        if (transitionEpoch !== stateEpoch) return;

        const detail = detailRes?.data;
        if (detail && typeof detail === 'object' && detail.id) {
          const isConfirmedInitiator =
            effectiveUser?.id != null &&
            detail.iniciado_por_usuario_id === effectiveUser.id;
          if (!detail.es_externo && (isConfirmedInitiator || isOnFacturacion)) {
            set({
              summaryLote: detail,
              completionToast: null,
            });
            return;
          }
          showGenericCompletion(
            detail.estado || 'FINALIZADO',
            detail.tipo_lote || prevTipoLote
          );
          return;
        }
      } catch (err) {
        console.error('Error al obtener detalle del lote finalizado:', err);
        if (transitionEpoch !== stateEpoch) return;
      }
    }

    showGenericCompletion('FINALIZADO', prevTipoLote);
  },

  requestCancel: async (loteId) => {
    if (!loteId) return null;
    set({ isCancelling: true, cancelError: null });
    try {
      const res = await axiosClient.post(
        `/api/v1/facturacion/lotes/${loteId}/cancelar`
      );
      set((state) => ({
        isCancelling: false,
        cancelError: null,
        lote:
          res?.data && typeof res.data === 'object' && res.data.id
            ? res.data
            : state.lote
              ? { ...state.lote, cancelacion_solicitada: true }
              : state.lote,
      }));
      return res?.data || null;
    } catch (error) {
      const detail =
        error.response?.data?.detail ||
        error.message ||
        'No se pudo solicitar la cancelación del lote.';
      set({ isCancelling: false, cancelError: detail });
      throw error;
    }
  },

  dismissSummary: () => {
    const user = useAuthStore.getState().user;
    clearUserInitiatedLoteId(user?.id);
    set((state) => ({
      summaryLote: null,
      lote: null,
      initiatedLoteId: null,
      lastObservedActiveLoteId: null,
      lastCompletedSeq: state.lastCompletedSeq + 1,
    }));
  },

  dismissToast: () => {
    set({ completionToast: null });
  },

  resetAll: ({ clearStorage = true } = {}) => {
    stateEpoch += 1;
    if (clearStorage) {
      clearAllInitiatedLoteStorage();
    }
    set({
      activo: false,
      isLocked: false,
      lote: null,
      summaryLote: null,
      initiatedLoteId: null,
      lastObservedActiveLoteId: null,
      completionToast: null,
      lastCompletedSeq: 0,
      isCancelling: false,
      cancelError: null,
    });
  },
}));

export default useFacturacionLoteStore;
