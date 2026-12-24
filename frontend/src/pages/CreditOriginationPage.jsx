import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import axiosClient from '../api/axiosClient';
import useAppStore from '../store/useAppStore';
import { useAuthStore } from '../store/useAuthStore';
import ClientForm from '../components/ClientForm';
import ClientCCModal from '../components/ClientCCModal';
import TransfersForm from '../components/TransfersForm';
import PerfilTransaccionalForm from '../components/PerfilTransaccionalForm';
import CurrencyInput from '../components/CurrencyInput';
import LegajoModal from '../components/LegajoModal';
import { getLocalDateISO } from '../utils/dates';
import { isExternalUser, isExternalSupervisor } from '../utils/roles';

const formatCurrency = (value) => {
  return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(value);
};

const round2 = (num) => Math.round((Number(num) + Number.EPSILON) * 100) / 100;

const sanitizeFeeRate = (val) => {
  const parsed = parseFloat(val || 0);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

const sanitizeTaxId = (val) => {
  if (val === null || val === undefined) return '';
  const str = String(val).trim();
  return str.toLowerCase() === 'none' || str.toLowerCase() === 'null' ? '' : str;
};

const CreditOriginationPage = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { empleadores, socios, tasasYComisiones } = useAppStore();
  const { user } = useAuthStore();
  const isExternal = isExternalUser(user);
  const isExtSupervisor = isExternalSupervisor(user);

  const searchParams = new URLSearchParams(location.search);
  const editIdParam = searchParams.get('editId') || location.state?.editCredito?.ID || null;

  const [step, setStep] = useState(() => (editIdParam ? 2 : 1)); // 1: Search, 2: ClientForm, 3: PerfilTransaccional, 4: CreditForm, 5: Simulation
  const [searchCuil, setSearchCuil] = useState('');
  const [cliente, setCliente] = useState(null);
  const [isClientNew, setIsClientNew] = useState(false);

  const [loadingSearch, setLoadingSearch] = useState(false);
  const [loadingClient, setLoadingClient] = useState(false);
  const [clientFeedback, setClientFeedback] = useState(null);
  const [loadingSimulation, setLoadingSimulation] = useState(false);
  const [simulation, setSimulation] = useState(null);
  const [transfers, setTransfers] = useState([]);
  const [loadingCredit, setLoadingCredit] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);

  const [bcraData, setBcraData] = useState(null);
  const [loadingBcra, setLoadingBcra] = useState(false);

  const [riesgoData, setRiesgoData] = useState(null);
  const [loadingRiesgo, setLoadingRiesgo] = useState(false);

  const [ccModalData, setCcModalData] = useState(null);

  const [computedCapitalBruto, setComputedCapitalBruto] = useState(0);

  const [cuotaAfectableData, setCuotaAfectableData] = useState(null);
  const [loadingCuotaAfectable, setLoadingCuotaAfectable] = useState(false);

  const [empresaCredits, setEmpresaCredits] = useState(null);
  const [loadingEmpresaCredits, setLoadingEmpresaCredits] = useState(false);

  const [creditoForm, setCreditoForm] = useState({
    capital_neto: '',
    tasa_id: '',
    tipo: 'SISTEMA FRANCES',
    socio_id: '',
    fecha_emision: getLocalDateISO(),
    id_externo: ''
  });

  const [editMeta, setEditMeta] = useState(null);
  const [loadingEditInit, setLoadingEditInit] = useState(false);
  const [createdExternalCredito, setCreatedExternalCredito] = useState(null);
  const [showExternalLegajoModal, setShowExternalLegajoModal] = useState(false);
  const [downloadingPapeleria, setDownloadingPapeleria] = useState(false);
  const [sendingToAnalysis, setSendingToAnalysis] = useState(false);
  const [showRechazoModal, setShowRechazoModal] = useState(false);
  const [loadingRechazo, setLoadingRechazo] = useState(false);
  const [rechazoFeedback, setRechazoFeedback] = useState(null);
  const [rechazoForm, setRechazoForm] = useState({ motivo: '', socio_id: '', capital: '' });

  const initializedEditIdRef = useRef(null);
  const loadedEditCreditRef = useRef(null);
  const resolvedTasaNetoRef = useRef(false);

  const isEditFlow = Boolean(editIdParam || editMeta);
  const canRegisterRechazo = !isEditFlow && !createdExternalCredito && Boolean(cliente?.cuil) && !isClientNew;
  const parsedEditId = editIdParam != null && editIdParam !== '' ? Number(editIdParam) : null;
  const editingCreditoId = editMeta?.id ?? (Number.isFinite(parsedEditId) ? parsedEditId : null);

  useEffect(() => {
    if (isExternal && !isEditFlow && socios.length === 1 && !creditoForm.socio_id) {
      setCreditoForm((prev) => ({ ...prev, socio_id: String(socios[0].id) }));
    }
  }, [isExternal, isEditFlow, socios, creditoForm.socio_id]);

  useEffect(() => {
    const mainContent = document.querySelector('.main-content');
    if (mainContent) {
      mainContent.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [step]);

  const fetchBcraData = async (cuil) => {
    setLoadingBcra(true);
    setBcraData(null);
    try {
      const res = await axiosClient.get(`/api/v1/clientes/${cuil}/bcra`);
      setBcraData(res.data);
    } catch (error) {
      console.error("Error fetching BCRA data", error);
      setBcraData({ Estado: "Error de Conexión", Error: error.message });
    } finally {
      setLoadingBcra(false);
    }
  };

  const fetchRiesgoData = async (cuil) => {
    setLoadingRiesgo(true);
    setRiesgoData(null);
    try {
      const res = await axiosClient.get(`/api/v1/clientes/${cuil}/riesgo`);
      setRiesgoData(res.data);
    } catch (error) {
      console.error("Error fetching Riesgo data", error);
    } finally {
      setLoadingRiesgo(false);
    }
  };

  const fetchEmpresaCredits = useCallback(async (cuil, excludeCreditoId = null) => {
    setLoadingEmpresaCredits(true);
    setEmpresaCredits(null);
    try {
      const resHist =
        excludeCreditoId != null
          ? await axiosClient.get(`/api/v1/clientes/${cuil}/historial-creditos`, {
              params: { exclude_credito_id: excludeCreditoId },
            })
          : await axiosClient.get(`/api/v1/clientes/${cuil}/historial-creditos`);
      const items = resHist.data?.items || [];
      setEmpresaCredits(items);
    } catch (error) {
      console.error("Error fetching empresa credits", error);
      setEmpresaCredits([]);
    } finally {
      setLoadingEmpresaCredits(false);
    }
  }, []);

  useEffect(() => {
    if (!editIdParam) {
      initializedEditIdRef.current = null;
      loadedEditCreditRef.current = null;
      resolvedTasaNetoRef.current = false;
      setEditMeta(null);
      return;
    }
    if (String(initializedEditIdRef.current) === String(editIdParam)) {
      return;
    }
    let cancelled = false;
    const loadForEdit = async () => {
      setLoadingEditInit(true);
      try {
        const resCred = await axiosClient.get('/api/v1/creditos', { params: { id: editIdParam } });
        const cred = (resCred.data?.items || []).find((item) => String(item.ID) === String(editIdParam));
        if (!cred) {
          throw new Error('No se encontró la solicitud a editar.');
        }
        const cuil = cred['Cliente CUIL'];
        const [resCli] = await Promise.all([
          axiosClient.get(`/api/v1/clientes/${cuil}`),
        ]);
        if (cancelled) return;

        const cliData = resCli.data;
        setCliente(cliData);
        setIsClientNew(false);

        const matchedSocio = socios.find((s) => s.razon_social === cred['Socio Originador']);
        const matchedTasa = tasasYComisiones.find((t) => String(t.id) === String(cred['ID Tasa Comision']));

        const g1 = sanitizeFeeRate(matchedTasa?.gasto_1_porcentaje);
        const g2 = sanitizeFeeRate(matchedTasa?.gasto_2_porcentaje);
        const ps = sanitizeFeeRate(matchedTasa?.porcentaje_sellado);
        const capBruto = parseFloat(cred.Capital || 0);
        const estimatedNeto = matchedTasa && (1 - g1 - g2 - ps) > 0
          ? (capBruto * (1 - g1 - g2 - ps)).toFixed(2)
          : String(capBruto);

        setCreditoForm({
          capital_neto: estimatedNeto,
          tasa_id: matchedTasa ? String(matchedTasa.id) : (cred['ID Tasa Comision'] ? String(cred['ID Tasa Comision']) : ''),
          tipo: cred['Tipo Crédito'] || 'SISTEMA FRANCES',
          socio_id: matchedSocio ? String(matchedSocio.id) : (socios.length === 1 ? String(socios[0].id) : ''),
          fecha_emision: cred['Fecha Emisión'] && cred['Fecha Emisión'] !== '-' ? cred['Fecha Emisión'] : getLocalDateISO(),
          id_externo: cred['ID Externo'] && cred['ID Externo'] !== '-' ? cred['ID Externo'] : '',
        });

        setEditMeta({
          id: cred.ID,
          estado: cred.Estado,
          ultimoMotivo: cred['Ultimo Motivo'] || null,
          docsCount: cred['Documentos Count'] ?? 0,
          creadoPorUsuarioId: cred['Creado Por Usuario ID'] ?? null,
        });

        initializedEditIdRef.current = String(editIdParam);
        loadedEditCreditRef.current = cred;
        resolvedTasaNetoRef.current = Boolean(matchedTasa);

        fetchBcraData(cuil);
        fetchRiesgoData(cuil);
        fetchEmpresaCredits(cuil, cred.ID);
        setStep(2);
      } catch (err) {
        if (!cancelled) {
          alert('Error cargando solicitud para edición: ' + (err.response?.data?.detail || err.message));
        }
      } finally {
        if (!cancelled) setLoadingEditInit(false);
      }
    };
    loadForEdit();
    return () => {
      cancelled = true;
    };
  }, [editIdParam, socios, tasasYComisiones, fetchEmpresaCredits]);

  useEffect(() => {
    const cred = loadedEditCreditRef.current;
    if (!editIdParam || !cred || String(initializedEditIdRef.current) !== String(editIdParam)) {
      return;
    }
    const matchedSocio = socios.find((s) => s.razon_social === cred['Socio Originador']);
    const fallbackSocioId = matchedSocio
      ? String(matchedSocio.id)
      : (socios.length === 1 ? String(socios[0].id) : '');
    const matchedTasa = tasasYComisiones.find((t) => String(t.id) === String(cred['ID Tasa Comision']));

    setCreditoForm((prev) => {
      let changed = false;
      const next = { ...prev };

      if (!prev.socio_id && fallbackSocioId) {
        next.socio_id = fallbackSocioId;
        changed = true;
      }

      if (matchedTasa) {
        if (!prev.tasa_id) {
          next.tasa_id = String(matchedTasa.id);
          changed = true;
        }
        if (!resolvedTasaNetoRef.current) {
          const g1 = sanitizeFeeRate(matchedTasa.gasto_1_porcentaje);
          const g2 = sanitizeFeeRate(matchedTasa.gasto_2_porcentaje);
          const ps = sanitizeFeeRate(matchedTasa.porcentaje_sellado);
          const capBruto = parseFloat(cred.Capital || 0);
          if ((1 - g1 - g2 - ps) > 0 && prev.capital_neto === String(capBruto)) {
            next.capital_neto = (capBruto * (1 - g1 - g2 - ps)).toFixed(2);
            changed = true;
          }
          resolvedTasaNetoRef.current = true;
        }
      }

      return changed ? next : prev;
    });
  }, [editIdParam, socios, tasasYComisiones]);

  useEffect(() => {
    const fetchCuota = async () => {
      if (!creditoForm.socio_id || !cliente) {
        setCuotaAfectableData(null);
        return;
      }
      setLoadingCuotaAfectable(true);
      try {
        const excludeParam =
          isEditFlow && editingCreditoId != null ? `&exclude_credito_id=${editingCreditoId}` : '';
        const res = await axiosClient.get(
          `/api/v1/clientes/${cliente.cuil}/cuota_afectable?socio_id=${creditoForm.socio_id}${excludeParam}`
        );
        setCuotaAfectableData(res.data);
      } catch (error) {
        console.error("Error fetching cuota afectable", error);
        setCuotaAfectableData({ error: 'Error al calcular cuota afectable' });
      } finally {
        setLoadingCuotaAfectable(false);
      }
    };

    if (step === 4) {
      fetchCuota();
    }
  }, [creditoForm.socio_id, cliente, step, isEditFlow, editingCreditoId]);

  const handleSearch = async (e) => {
    e.preventDefault();
    if (!searchCuil) return;
    setLoadingSearch(true);
    setClientFeedback(null);
    try {
      const res = await axiosClient.get(`/api/v1/clientes/${searchCuil}`);
      setCliente(res.data);
      setIsClientNew(false);
      setStep(2);
    } catch (error) {
      if (error.response?.status === 404) {
        // Asumimos que puede ser DNI o CUIL
        const isDNI = searchCuil.length <= 8;
        setCliente({ cuil: isDNI ? '' : searchCuil, documento: isDNI ? searchCuil : '' });
        setIsClientNew(true);
        setStep(2);
      } else {
        alert("Error al buscar cliente.");
      }
    } finally {
      setLoadingSearch(false);
    }
  };

  const handleClientSubmit = async (formData) => {
    setLoadingClient(true);
    setClientFeedback(null);
    try {
      // Clean up empty strings to null for foreign keys and optional fields
      const cleanData = { ...formData };
      ['id_provincia', 'empleador_id', 'id_nacionalidad', 'calle_nro'].forEach(key => {
        if (cleanData[key] === '' || cleanData[key] === null || cleanData[key] === undefined) {
          cleanData[key] = null;
        } else {
          const parsed = parseInt(cleanData[key], 10);
          cleanData[key] = Number.isNaN(parsed) ? null : parsed;
        }
      });
      ['fecha_ingreso', 'fecha_nacimiento', 'sexo'].forEach(key => {
        if (cleanData[key] === '') cleanData[key] = null;
      });
      if (cleanData.remuneracion === '') cleanData.remuneracion = 0;

      let res;
      if (isClientNew) {
        res = await axiosClient.post('/api/v1/clientes', cleanData);
        setIsClientNew(false);
      } else {
        res = await axiosClient.put(`/api/v1/clientes/${cliente.cuil}`, cleanData);
      }

      cleanData.repet = res.data.repet;
      setCliente((prev) => ({ ...(prev || {}), ...cleanData, repet: res.data.repet }));

      if (res.data.repet) {
        throw new Error("Operación denegada: El cliente se encuentra registrado en el RePET.");
      }

      // Auto-select Socio Originador if Empleador has one, or single external socio
      let defaultSocioId = '';
      if (cleanData.empleador_id) {
        const emp = empleadores.find(e => e.id === cleanData.empleador_id);
        if (emp && emp.socio_comercial_id) {
          defaultSocioId = String(emp.socio_comercial_id);
        }
      }
      if (!defaultSocioId && isExternal && socios.length === 1) {
        defaultSocioId = String(socios[0].id);
      }

      const effectiveSocioId = isEditFlow ? (creditoForm.socio_id || defaultSocioId) : defaultSocioId;

      if (isEditFlow) {
        if (!creditoForm.socio_id && defaultSocioId) {
          setCreditoForm(prev => ({
            ...prev,
            socio_id: defaultSocioId,
          }));
        }
      } else {
        setCreditoForm(prev => ({
          ...prev,
          socio_id: defaultSocioId,
          tasa_id: '' // reset selected tasa
        }));
      }

      // Validate Credit Policies before moving to Step 3
      const targetCuil = cleanData.cuil || cleanData.documento;
      const url = `/api/v1/clientes/${targetCuil}/validar_politicas`;
      const params = effectiveSocioId ? `?socio_id=${effectiveSocioId}` : '';
      await axiosClient.get(url + params);

      fetchBcraData(targetCuil);
      fetchRiesgoData(targetCuil);
      fetchEmpresaCredits(targetCuil, isEditFlow ? editingCreditoId : null);
      setStep(3);
    } catch (error) {
      let errorMsg = "Error al procesar el cliente o validar las políticas.";
      if (error.response?.data?.detail) {
        if (Array.isArray(error.response.data.detail)) {
          errorMsg = error.response.data.detail.map(e => e.msg || JSON.stringify(e)).join(', ');
        } else {
          errorMsg = error.response.data.detail;
        }
      } else if (error.message) {
        errorMsg = error.message;
      }
      setClientFeedback({ type: 'error', message: errorMsg });
    } finally {
      setLoadingClient(false);
    }
  };

  const handleSimulateCredit = async (e) => {
    e.preventDefault();
    const selectedTasa = tasasYComisiones.find(t => t.id === parseInt(creditoForm.tasa_id));
    if (!selectedTasa) {
      alert("Debe seleccionar una tasa.");
      return;
    }
    setLoadingSimulation(true);
    try {
      const g1 = sanitizeFeeRate(selectedTasa.gasto_1_porcentaje);
      const g2 = sanitizeFeeRate(selectedTasa.gasto_2_porcentaje);
      const ps = sanitizeFeeRate(selectedTasa.porcentaje_sellado);
      const capitalNeto = round2(parseFloat(creditoForm.capital_neto));

      if (1 - g1 - g2 - ps <= 0) {
        throw new Error("Los gastos superan o igualan el 100% del capital. Ajuste la tasa seleccionada.");
      }

      const rawCapitalBruto = capitalNeto / (1 - g1 - g2 - ps);
      const montoG1 = g1 > 0 ? round2(rawCapitalBruto * g1) : 0;
      const montoG2 = g2 > 0 ? round2(rawCapitalBruto * g2) : 0;
      const montoSellado = ps > 0 ? round2(rawCapitalBruto * ps) : 0;
      const capitalBruto = round2(capitalNeto + montoG1 + montoG2 + montoSellado);
      setComputedCapitalBruto(capitalBruto);

      const socioObj = socios.find(s => String(s.id) === String(creditoForm.socio_id));
      const params = new URLSearchParams({
        credito_id: 0,
        capital: capitalBruto,
        tna_c_iva: selectedTasa.tna_c_iva,
        plazo: selectedTasa.plazo,
        gracia: selectedTasa.gracia ?? 2,
        dia_corte: socioObj?.dia_corte ?? 28,
        fecha_emision: creditoForm.fecha_emision || null
      });
      const res = await axiosClient.get(`/api/v1/creditos/simular-cuotas?${params.toString()}`);
      setSimulation(res.data);

      const newTransfers = [];
      newTransfers.push({
        cbu: cliente.cbu || '',
        cuit: sanitizeTaxId(cliente.cuil),
        razon_social: `${cliente.nombre} ${cliente.apellido}`,
        monto: capitalNeto
      });

      if (montoG1 > 0) {
        const socio1 =
          selectedTasa.gasto_1_socio ||
          (selectedTasa.gasto_1_socio_id
            ? socios.find((s) => Number(s.id) === Number(selectedTasa.gasto_1_socio_id))
            : null);
        newTransfers.push({
          cbu: socio1?.cbu || '',
          cuit: sanitizeTaxId(socio1?.cuit),
          razon_social: socio1?.razon_social || 'Gasto de Otorgamiento 1',
          monto: montoG1
        });
      }

      if (montoG2 > 0) {
        const socio2 =
          selectedTasa.gasto_2_socio ||
          (selectedTasa.gasto_2_socio_id
            ? socios.find((s) => Number(s.id) === Number(selectedTasa.gasto_2_socio_id))
            : null);
        newTransfers.push({
          cbu: socio2?.cbu || '',
          cuit: sanitizeTaxId(socio2?.cuit),
          razon_social: socio2?.razon_social || 'Gasto de Otorgamiento 2',
          monto: montoG2
        });
      }

      if (montoSellado > 0) {
        newTransfers.push({
          cbu: '',
          cuit: '',
          razon_social: 'Sellado',
          monto: montoSellado
        });
      }

      setTransfers(newTransfers);
      setStep(5);
    } catch (error) {
      alert("Error al simular crédito: " + (error.response?.data?.detail || error.message));
    } finally {
      setLoadingSimulation(false);
    }
  };

  const handlePreviewLegajo = async () => {
    const selectedTasa = tasasYComisiones.find(t => t.id == creditoForm.tasa_id);
    if (!selectedTasa) return;

    setLoadingPreview(true);
    try {
      const payload = {
        cliente_cuil: cliente.cuil,
        capital: computedCapitalBruto,
        tna_c_iva: parseFloat(selectedTasa.tna_c_iva),
        plazo: selectedTasa.plazo,
        tipo_credito: creditoForm.tipo,
        socio_originador_id: creditoForm.socio_id ? parseInt(creditoForm.socio_id) : null,
        comision_id: selectedTasa.id,
        fecha_emision: creditoForm.fecha_emision || null,
        id_externo: creditoForm.id_externo || null,
        transferencias: transfers
      };

      const res = await axiosClient.post('/api/v1/creditos/originacion/preview_legajo', payload, { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `Preview_Legajo_${cliente.cuil}.pdf`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (error) {
      console.error("Error preview legajo:", error);
      alert("Error al generar previsualización. " + (error.response?.data?.detail || error.message || ""));
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleConfirmCredit = async () => {
    const selectedTasa = tasasYComisiones.find(t => t.id === parseInt(creditoForm.tasa_id));
    if (!selectedTasa) return;

    const currentTotal = transfers.reduce((sum, t) => sum + parseFloat(t.monto || 0), 0);

    if (Math.abs(computedCapitalBruto - currentTotal) > 0.05) {
      alert("La suma de las transferencias debe ser igual al capital bruto a otorgar.");
      return;
    }

    setLoadingCredit(true);
    try {
      const payload = {
        cliente_cuil: cliente.cuil,
        capital: computedCapitalBruto,
        tna_c_iva: parseFloat(selectedTasa.tna_c_iva),
        plazo: selectedTasa.plazo,
        tipo_credito: creditoForm.tipo,
        socio_originador_id: creditoForm.socio_id ? parseInt(creditoForm.socio_id) : null,
        comision_id: selectedTasa.id,
        fecha_emision: creditoForm.fecha_emision || null,
        id_externo: creditoForm.id_externo || null,
        transferencias: transfers
      };

      if (editMeta) {
        const updatePayload = {
          capital: computedCapitalBruto,
          tna_c_iva: parseFloat(selectedTasa.tna_c_iva),
          plazo: selectedTasa.plazo,
          tipo_credito: creditoForm.tipo,
          socio_originador_id: creditoForm.socio_id ? parseInt(creditoForm.socio_id, 10) : null,
          comision_id: selectedTasa.id,
          fecha_emision: creditoForm.fecha_emision || null,
          id_externo: creditoForm.id_externo || null,
          transferencias: transfers,
        };
        const resUpd = await axiosClient.put(`/api/v1/creditos/${editMeta.id}/solicitud`, updatePayload);
        const updatedEstado = resUpd.data?.estado || editMeta.estado;
        if (isExternal) {
          const docsRes = await axiosClient.get(`/api/v1/creditos/${editMeta.id}/documentos`).catch(() => ({ data: [] }));
          setCreatedExternalCredito({
            id: editMeta.id,
            estado: updatedEstado,
            clienteNombre: `${cliente.nombre} ${cliente.apellido}`,
            docsCount: Array.isArray(docsRes.data) ? docsRes.data.length : (editMeta.docsCount ?? 0),
            creadoPorUsuarioId: editMeta.creadoPorUsuarioId ?? null,
          });
        } else {
          alert(`Solicitud #${editMeta.id} actualizada con éxito.`);
          navigate('/creditos');
        }
        return;
      }

      const res = await axiosClient.post('/api/v1/creditos/originacion', payload);
      if (isExternal) {
        setCreatedExternalCredito({
          id: res.data.credito_id,
          estado: res.data.estado || 'CARGANDO',
          clienteNombre: `${cliente.nombre} ${cliente.apellido}`,
          docsCount: 0,
        });
      } else {
        alert(`Crédito originado con éxito.`);
        setCcModalData({ cuil: cliente.cuil, clientName: `${cliente.nombre} ${cliente.apellido}`, creditoId: res.data.credito_id });
      }

      setStep(1);
      setCliente(null);
      setSearchCuil('');
      setCreditoForm({
        capital_neto: '',
        tasa_id: '',
        tipo: 'SISTEMA FRANCES',
        socio_id: isExternal && socios.length === 1 ? String(socios[0].id) : '',
        fecha_emision: getLocalDateISO(),
        id_externo: ''
      });
      setComputedCapitalBruto(0);
      setSimulation(null);
      setTransfers([]);
    } catch (error) {
      alert("Error al originar crédito: " + (error.response?.data?.detail || error.message));
    } finally {
      setLoadingCredit(false);
    }
  };

  const refreshExternalDocsCount = async (credId) => {
    try {
      const res = await axiosClient.get(`/api/v1/creditos/${credId}/documentos`);
      const docs = Array.isArray(res.data) ? res.data : [];
      setCreatedExternalCredito((prev) =>
        prev && prev.id === credId ? { ...prev, docsCount: docs.length } : prev
      );
      const credRes = await axiosClient.get('/api/v1/creditos', { params: { id: credId } }).catch(() => null);
      const row = (credRes?.data?.items || []).find((r) => r.ID === credId);
      if (row) {
        setCreatedExternalCredito((prev) =>
          prev && prev.id === credId ? { ...prev, estado: row.Estado } : prev
        );
      }
    } catch {
      // ignore refresh errors
    }
  };

  const handleDownloadPapeleriaCreated = async (credId) => {
    setDownloadingPapeleria(true);
    try {
      const response = await axiosClient.post(
        `/api/v1/papeleria/generar_por_credito/${credId}`,
        {},
        { responseType: 'blob' }
      );
      const url = window.URL.createObjectURL(new Blob([response.data], { type: 'application/pdf' }));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `Papeleria_Credito_${credId}.pdf`);
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (err) {
      alert('Error al descargar papelería PDF: ' + (err.response?.data?.detail || err.message));
    } finally {
      setDownloadingPapeleria(false);
    }
  };

  const handleEnviarAnalisisCreated = async () => {
    if (!createdExternalCredito) return;
    setSendingToAnalysis(true);
    try {
      const res = await axiosClient.post(`/api/v1/creditos/${createdExternalCredito.id}/enviar-analisis`);
      setCreatedExternalCredito((prev) =>
        prev ? { ...prev, estado: res.data?.estado || 'PENDIENTE_ANALISIS' } : prev
      );
      alert(`Solicitud #${createdExternalCredito.id} enviada a análisis (${res.data?.estado || 'OK'}).`);
    } catch (err) {
      alert('Error al enviar a análisis: ' + (err.response?.data?.detail || err.message));
    } finally {
      setSendingToAnalysis(false);
    }
  };

  const openRechazoModal = () => {
    let defaultSocioId = creditoForm.socio_id || '';
    if (!defaultSocioId && cliente?.empleador_id) {
      const emp = empleadores.find((e) => Number(e.id) === Number(cliente.empleador_id));
      if (emp?.socio_comercial_id) {
        defaultSocioId = String(emp.socio_comercial_id);
      }
    }
    if (!defaultSocioId && isExternal && socios.length === 1) {
      defaultSocioId = String(socios[0].id);
    }
    const defaultCapital =
      computedCapitalBruto > 0
        ? String(computedCapitalBruto)
        : creditoForm.capital_neto
          ? String(creditoForm.capital_neto)
          : '';
    const defaultMotivo =
      step === 2 && clientFeedback?.type === 'error' && clientFeedback?.message
        ? clientFeedback.message
        : '';

    setRechazoForm({
      motivo: defaultMotivo,
      socio_id: defaultSocioId,
      capital: defaultCapital,
    });
    setRechazoFeedback(null);
    setShowRechazoModal(true);
  };

  const handleConfirmRechazo = async (e) => {
    e.preventDefault();
    const motivoTrim = (rechazoForm.motivo || '').trim();
    if (!motivoTrim) {
      setRechazoFeedback('Debe ingresar un motivo obligatorio para registrar el rechazo.');
      return;
    }
    if (isExternal && !rechazoForm.socio_id) {
      setRechazoFeedback('Debe seleccionar un Socio Originador.');
      return;
    }
    setLoadingRechazo(true);
    setRechazoFeedback(null);
    try {
      const selectedTasa = tasasYComisiones.find(
        (t) => String(t.id) === String(creditoForm.tasa_id)
      );
      const parsedCapital =
        rechazoForm.capital !== '' && rechazoForm.capital !== null && rechazoForm.capital !== undefined
          ? parseFloat(rechazoForm.capital) || 0
          : 0;
      const payload = {
        cliente_cuil: cliente.cuil,
        motivo: motivoTrim,
        socio_originador_id: rechazoForm.socio_id ? parseInt(rechazoForm.socio_id, 10) : null,
        capital: parsedCapital,
        tna_c_iva: selectedTasa ? parseFloat(selectedTasa.tna_c_iva) : 0,
        plazo: selectedTasa ? parseInt(selectedTasa.plazo, 10) : 0,
        comision_id: selectedTasa ? selectedTasa.id : null,
        fecha_emision: creditoForm.fecha_emision || null,
        id_externo: creditoForm.id_externo || null,
      };
      const res = await axiosClient.post('/api/v1/creditos/originacion/rechazo', payload);
      setShowRechazoModal(false);
      alert(
        `Solicitud rechazada #${res.data.credito_id} registrada en el historial del cliente.`
      );
      setStep(1);
      setCliente(null);
      setIsClientNew(false);
      setClientFeedback(null);
      setSearchCuil('');
      setCreditoForm({
        capital_neto: '',
        tasa_id: '',
        tipo: 'SISTEMA FRANCES',
        socio_id: isExternal && socios.length === 1 ? String(socios[0].id) : '',
        fecha_emision: getLocalDateISO(),
        id_externo: '',
      });
      setComputedCapitalBruto(0);
      setSimulation(null);
      setTransfers([]);
      setRechazoForm({ motivo: '', socio_id: '', capital: '' });
      setRechazoFeedback(null);
    } catch (err) {
      setRechazoFeedback(err.response?.data?.detail || err.message || 'Error al registrar el rechazo.');
    } finally {
      setLoadingRechazo(false);
    }
  };

  const visibleEmpresaCredits = useMemo(() => {
    if (!Array.isArray(empresaCredits)) return [];
    if (editingCreditoId == null) return empresaCredits;
    return empresaCredits.filter((cred) => String(cred.id) !== String(editingCreditoId));
  }, [empresaCredits, editingCreditoId]);

  const createdIsCreator =
    user?.id != null && createdExternalCredito?.creadoPorUsuarioId != null
      ? Number(user.id) === Number(createdExternalCredito.creadoPorUsuarioId)
      : true;
  const createdLegajoReadOnly = createdExternalCredito
    ? createdExternalCredito.estado === 'FIRMADO' ||
      (isExternal &&
        !(
          (createdExternalCredito.estado === 'CARGANDO' && createdIsCreator) ||
          createdExternalCredito.estado === 'OBSERVADO' ||
          (isExtSupervisor && ['PENDIENTE_ANALISIS', 'ANALIZADO'].includes(createdExternalCredito.estado))
        ))
    : false;
  const createdLegajoAllowUploadOnly = Boolean(
    createdExternalCredito &&
      isExternal &&
      isExtSupervisor &&
      ['PENDIENTE_ANALISIS', 'ANALIZADO'].includes(createdExternalCredito.estado)
  );

  return (
    <section className="tab-content active" style={{ animation: 'fadeIn 0.4s ease' }}>
      <header className="section-header">
        <h2>{editMeta ? `Edición de Solicitud #${editMeta.id}` : 'Originación de Crédito'}</h2>
        <p>
          {isEditFlow
            ? 'Actualice los datos del cliente, su perfil transaccional y las condiciones de la solicitud.'
            : 'Busque un cliente, confirme o actualice sus datos y proceda a dar de alta un nuevo crédito.'}
        </p>
      </header>

      {editMeta && (
        <div
          role="status"
          className="glass-panel"
          style={{
            padding: '14px 18px',
            marginBottom: '20px',
            borderLeft: '4px solid #f59e0b',
            background: 'rgba(245, 158, 11, 0.1)',
          }}
        >
          <div style={{ fontWeight: 600 }}>
            Editando Solicitud #{editMeta.id} (Estado: {editMeta.estado})
          </div>
          {editMeta.ultimoMotivo && (
            <div style={{ marginTop: '4px', fontSize: '0.9em', color: '#fbbf24' }}>
              Motivo / Observación: {editMeta.ultimoMotivo}
            </div>
          )}
        </div>
      )}

      {loadingEditInit && (
        <div className="glass-panel" style={{ padding: '24px', marginBottom: '20px' }}>
          Cargando datos de la solicitud #{editIdParam}...
        </div>
      )}

      {createdExternalCredito && (
        <div className="glass-panel fade-in" style={{ padding: '24px', marginBottom: '24px' }}>
          <h3 style={{ marginTop: 0, fontFamily: 'var(--font-heading)' }}>
            Solicitud #{createdExternalCredito.id} — {createdExternalCredito.clienteNombre}
          </h3>
          <p style={{ color: 'var(--text-secondary)', marginBottom: '16px' }}>
            Estado actual:{' '}
            <span className={`status-badge status-${String(createdExternalCredito.estado || 'cargando').toLowerCase()}`}>
              {createdExternalCredito.estado}
            </span>
            {' · '}Documentos cargados en legajo: <strong>{createdExternalCredito.docsCount}</strong>
          </p>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => handleDownloadPapeleriaCreated(createdExternalCredito.id)}
              disabled={downloadingPapeleria}
            >
              {downloadingPapeleria ? 'Generando PDF...' : '🖨️ Descargar Papelería PDF'}
            </button>

            <button
              type="button"
              className="btn-secondary"
              onClick={() => setShowExternalLegajoModal(true)}
            >
              📁 Cargar Documentos del Legajo ({createdExternalCredito.docsCount})
            </button>

            {['CARGANDO', 'OBSERVADO'].includes(createdExternalCredito.estado) && (
              <button
                type="button"
                className="btn-primary"
                onClick={handleEnviarAnalisisCreated}
                disabled={createdExternalCredito.docsCount < 1 || sendingToAnalysis}
                title={
                  createdExternalCredito.docsCount < 1
                    ? 'Subí al menos 1 documento en el legajo antes de enviar a análisis'
                    : 'Enviar solicitud a análisis'
                }
              >
                {sendingToAnalysis ? 'Enviando...' : '📤 Enviar a Análisis'}
              </button>
            )}

            <button
              type="button"
              className="btn-secondary"
              onClick={() => navigate('/creditos')}
            >
              Ir al Listado de Créditos
            </button>
          </div>
        </div>
      )}

      <div className="content-grid" style={{ gridTemplateColumns: '1fr' }}>

        {!isEditFlow && step === 1 && !createdExternalCredito && (
          <div className="glass-panel" style={{ padding: '20px', marginBottom: '24px' }}>
            <h3 style={{ marginBottom: '12px', fontFamily: 'var(--font-heading)', fontSize: '16px' }}>Paso 1: Buscar Cliente</h3>
            <form onSubmit={handleSearch} style={{ display: 'flex', gap: '12px', alignItems: 'flex-end' }}>
              <div className="form-group" style={{ flexGrow: 1, maxWidth: '300px', marginBottom: 0 }}>
                <label>CUIL o Documento</label>
                <input type="text" value={searchCuil} onChange={(e) => setSearchCuil(e.target.value)} placeholder="Ingrese DNI o CUIL" required />
              </div>
              <button type="submit" className="btn-primary" disabled={loadingSearch} style={{ height: '42px', width: 'auto' }}>
                {loadingSearch ? "Buscando..." : "🔍 Buscar"}
              </button>
            </form>
          </div>
        )}

        {step === 2 && !createdExternalCredito && (!isEditFlow || (!loadingEditInit && cliente)) && (
          <div className="glass-panel fade-in" style={{ padding: '20px', marginBottom: '24px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '8px' }}>
              <h3 style={{ fontFamily: 'var(--font-heading)', fontSize: '16px', margin: 0 }}>
                Paso 2: {isClientNew ? "Alta de Nuevo Cliente" : `Actualización Obligatoria: ${cliente?.nombre} ${cliente?.apellido}`}
              </h3>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {canRegisterRechazo && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={openRechazoModal}
                    style={{ color: '#fb923c', borderColor: 'rgba(251, 146, 60, 0.4)' }}
                  >
                    🚫 Registrar Solicitud Rechazada
                  </button>
                )}
                {!isEditFlow && (
                  <button type="button" className="btn-secondary" onClick={() => setStep(1)}>Volver a la búsqueda</button>
                )}
              </div>
            </div>
            {isClientNew && (
              <div style={{ padding: '12px', background: 'rgba(255,255,255,0.05)', borderLeft: '4px solid var(--accent-secondary)', marginBottom: '20px', fontSize: '14px' }}>
                No se encontró ningún cliente con ese documento/CUIL. Por favor, complete sus datos para darlo de alta y continuar.
              </div>
            )}
            {!isClientNew && (
              <div style={{ padding: '12px', background: 'rgba(255,255,255,0.05)', borderLeft: '4px solid var(--accent-secondary)', marginBottom: '20px', fontSize: '14px' }}>
                Verifique y actualice los datos del cliente si es necesario. Debe guardar los cambios para proceder al paso 3.
              </div>
            )}
            <ClientForm
              initialData={cliente}
              isEditMode={!isClientNew}
              onSubmit={handleClientSubmit}
              loading={loadingClient}
              feedback={clientFeedback}
              buttonText={isClientNew ? "Crear Cliente y Continuar" : "Actualizar Datos y Continuar"}
            />
          </div>
        )}

        {step === 3 && cliente && !createdExternalCredito && (
          <div className="glass-panel fade-in" style={{ padding: '20px', marginBottom: '24px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '8px' }}>
              <h3 style={{ fontFamily: 'var(--font-heading)', fontSize: '16px', margin: 0 }}>
                Paso 3: Perfil Transaccional de {cliente.nombre} {cliente.apellido}
              </h3>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {canRegisterRechazo && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={openRechazoModal}
                    style={{ color: '#fb923c', borderColor: 'rgba(251, 146, 60, 0.4)' }}
                  >
                    🚫 Registrar Solicitud Rechazada
                  </button>
                )}
                <button type="button" className="btn-secondary" onClick={() => setStep(2)}>Volver a los datos</button>
              </div>
            </div>
            <div style={{ padding: '12px', background: 'rgba(255,255,255,0.05)', borderLeft: '4px solid var(--accent-secondary)', marginBottom: '20px', fontSize: '14px' }}>
              Complete o verifique el perfil transaccional (sueldos y descuentos) antes de calcular las condiciones del crédito.
            </div>
            <PerfilTransaccionalForm
              cuil={cliente.cuil}
              onComplete={() => setStep(4)}
            />
          </div>
        )}

        {step === 4 && cliente && !createdExternalCredito && (
          <div className="form-container glass-panel fade-in">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '8px' }}>
              <h3 style={{ fontFamily: 'var(--font-heading)', fontSize: '16px', margin: 0 }}>
                Paso 4: Condiciones del Crédito para {cliente.nombre} {cliente.apellido}
              </h3>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {canRegisterRechazo && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={openRechazoModal}
                    style={{ color: '#fb923c', borderColor: 'rgba(251, 146, 60, 0.4)' }}
                  >
                    🚫 Registrar Solicitud Rechazada
                  </button>
                )}
                <button type="button" className="btn-secondary" onClick={() => setStep(3)}>Volver al perfil transaccional</button>
              </div>
            </div>

            {/* Context Blocks (BCRA & Riesgo & Cuota Afectable & Empresa) */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '20px', marginBottom: '24px' }}>

              {/* BCRA Block */}
              <div style={{ padding: '16px', background: 'rgba(0,0,0,0.2)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                <h4 style={{ margin: '0 0 12px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  🏦 Situación BCRA (Central de Deudores)
                </h4>
                {loadingBcra ? (
                  <div style={{ fontSize: '14px', color: 'var(--text-color)' }}>Consultando situación crediticia... ⏳</div>
                ) : bcraData ? (
                  <div>
                    <div style={{ display: 'flex', gap: '12px', marginBottom: '12px', flexWrap: 'wrap' }}>
                      <span style={{
                        padding: '4px 8px', borderRadius: '4px', fontSize: '12px', fontWeight: 'bold',
                        background: bcraData.Estado === 'Sin Deudas' || bcraData.Estado === 'Sin Deudas / Vacio' ? 'rgba(0, 200, 83, 0.2)' : 'rgba(255, 61, 0, 0.2)',
                        color: bcraData.Estado === 'Sin Deudas' || bcraData.Estado === 'Sin Deudas / Vacio' ? '#00e676' : '#ff5252'
                      }}>
                        {bcraData.Estado}
                      </span>
                      {bcraData.Datos_API?.results?.denominacion && (
                        <span style={{ fontSize: '13px', alignSelf: 'center' }}>
                          Titular: <strong>{bcraData.Datos_API.results.denominacion}</strong>
                        </span>
                      )}
                    </div>

                    {bcraData.Datos_API?.results?.periodos && bcraData.Datos_API.results.periodos.length > 0 && (
                      <div className="table-responsive" style={{ maxHeight: '200px', overflowY: 'auto' }}>
                        <table className="data-table" style={{ fontSize: '12px' }}>
                          <thead>
                            <tr>
                              <th style={{ textAlign: 'center' }}>Período</th>
                              <th style={{ textAlign: 'center' }}>Entidad</th>
                              <th style={{ textAlign: 'center' }}>Situación</th>
                              <th style={{ textAlign: 'center' }}>Monto</th>
                              <th style={{ textAlign: 'center' }}>Días Atraso</th>
                            </tr>
                          </thead>
                          <tbody>
                            {bcraData.Datos_API.results.periodos.flatMap(p =>
                              p.entidades.map((ent, idx) => (
                                <tr key={`${p.periodo}-${idx}`}>
                                  <td>{p.periodo}</td>
                                  <td>{ent.entidad}</td>
                                  <td>
                                    <span style={{
                                      padding: '2px 6px', borderRadius: '4px',
                                      background: ent.situacion === 1 ? 'rgba(0, 200, 83, 0.2)' : 'rgba(255, 61, 0, 0.2)',
                                      color: ent.situacion === 1 ? '#00e676' : '#ff5252'
                                    }}>
                                      {ent.situacion}
                                    </span>
                                  </td>
                                  <td>{formatCurrency(ent.monto * 1000)}</td>
                                  <td>{ent.diasAtrasoPago}</td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                ) : (
                  <div style={{ fontSize: '14px', color: 'var(--text-color)' }}>No se pudo obtener información del BCRA.</div>
                )}
              </div>

              {/* Riesgo Block */}
              <div style={{ padding: '16px', background: 'rgba(0,0,0,0.2)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                <h4 style={{ margin: '0 0 12px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  📋 Perfil de Riesgo UIF
                </h4>
                {loadingRiesgo ? (
                  <div style={{ fontSize: '14px', color: 'var(--text-color)' }}>Calculando perfil de riesgo... ⏳</div>
                ) : riesgoData ? (
                  <div>
                    <div style={{ display: 'flex', gap: '12px', marginBottom: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
                      <span style={{ fontSize: '13px', alignSelf: 'center' }}>Puntaje Total: <strong>{riesgoData.puntaje_total}</strong></span>
                      <span style={{
                        padding: '4px 8px', borderRadius: '4px', fontSize: '12px', fontWeight: 'bold',
                        background: riesgoData.nivel_riesgo.toUpperCase() === 'BAJO' ? 'rgba(16, 185, 129, 0.2)' :
                          riesgoData.nivel_riesgo.toUpperCase() === 'MEDIO' ? 'rgba(245, 158, 11, 0.2)' :
                            riesgoData.nivel_riesgo.toUpperCase() === 'ALTO' ? 'rgba(244, 63, 94, 0.2)' : 'rgba(239, 68, 68, 0.2)',
                        color: riesgoData.nivel_riesgo.toUpperCase() === 'BAJO' ? '#10b981' :
                          riesgoData.nivel_riesgo.toUpperCase() === 'MEDIO' ? '#f59e0b' :
                            riesgoData.nivel_riesgo.toUpperCase() === 'ALTO' ? '#f43f5e' : '#ef4444'
                      }}>
                        RIESGO {riesgoData.nivel_riesgo}
                      </span>
                    </div>

                    {riesgoData.advertencias && riesgoData.advertencias.length > 0 && (
                      <div style={{ marginBottom: '12px', padding: '8px', borderRadius: '4px', background: 'rgba(245, 158, 11, 0.1)', borderLeft: '3px solid #f59e0b' }}>
                        {riesgoData.advertencias.map((adv, idx) => (
                          <div key={idx} style={{ fontSize: '12px', color: '#f59e0b', marginBottom: idx < riesgoData.advertencias.length - 1 ? '4px' : '0' }}>
                            ⚠️ {adv}
                          </div>
                        ))}
                      </div>
                    )}

                    {riesgoData.detalles && riesgoData.detalles.length > 0 && (
                      <div className="table-responsive" style={{ maxHeight: '200px', overflowY: 'auto' }}>
                        <table className="data-table" style={{ fontSize: '12px' }}>
                          <thead>
                            <tr>
                              <th style={{ textAlign: 'center' }}>Factor</th>
                              <th style={{ textAlign: 'center' }}>Peso Base</th>
                              <th style={{ textAlign: 'center' }}>Mult.</th>
                              <th style={{ textAlign: 'center' }}>Puntaje</th>
                            </tr>
                          </thead>
                          <tbody>
                            {riesgoData.detalles.map((d, i) => (
                              <tr key={i}>
                                <td>{d.Factor}</td>
                                <td style={{ textAlign: 'center' }}>
                                  {typeof d["Peso Base"] === 'number' ? `${(d["Peso Base"] * 100).toFixed(0)}%` : d["Peso Base"]}
                                </td>
                                <td style={{ textAlign: 'center' }}>
                                  {d.Multiplicador ? (
                                    <span style={{
                                      padding: '2px 6px', borderRadius: '4px', fontSize: '11px',
                                      background: d.Multiplicador > 1 ? 'rgba(244, 63, 94, 0.1)' : 'rgba(16, 185, 129, 0.1)',
                                      color: d.Multiplicador > 1 ? '#f43f5e' : '#10b981'
                                    }}>
                                      x{d.Multiplicador}
                                    </span>
                                  ) : '-'}
                                </td>
                                <td style={{ textAlign: 'right', fontWeight: 'bold', color: 'var(--accent-primary)' }}>{d.Puntaje}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                ) : (
                  <div style={{ fontSize: '14px', color: 'var(--text-color)' }}>No se pudo obtener el perfil de riesgo.</div>
                )}
              </div>

              {/* Cuota Afectable Block */}
              <div style={{ padding: '16px', background: 'rgba(0,0,0,0.2)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                <h4 style={{ margin: '0 0 12px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  💰 Cuota Afectable
                </h4>
                {!creditoForm.socio_id ? (
                  <div style={{ fontSize: '14px', color: 'var(--text-color)' }}>Seleccione un Socio Originador abajo para calcular la cuota afectable.</div>
                ) : loadingCuotaAfectable ? (
                  <div style={{ fontSize: '14px', color: 'var(--text-color)' }}>Calculando cuota afectable... ⏳</div>
                ) : cuotaAfectableData ? (
                  cuotaAfectableData.error ? (
                    <div style={{ fontSize: '14px', color: 'var(--danger-color)' }}>{cuotaAfectableData.error}</div>
                  ) : (
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '14px' }}>
                        <span>Sueldo Base (Afectable):</span>
                        <strong>{formatCurrency(cuotaAfectableData.base)}</strong>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '15px' }}>
                        <span>Cupo Máximo:</span>
                        <strong style={{ color: 'var(--success-color)' }}>{formatCurrency(cuotaAfectableData.cupo)}</strong>
                      </div>

                      {cuotaAfectableData.maximos && cuotaAfectableData.maximos.length > 0 && (
                        <div className="table-responsive" style={{ marginTop: '12px', maxHeight: '150px', overflowY: 'auto' }}>
                          <table className="data-table" style={{ fontSize: '11px', minWidth: '100%' }}>
                            <thead>
                              <tr>
                                <th style={{ textAlign: 'center' }}>Plazo</th>
                                <th style={{ textAlign: 'center' }}>Gracia</th>
                                <th style={{ textAlign: 'center' }}>TNA</th>
                                <th style={{ textAlign: 'center' }}>Cap. Neto Máx</th>
                              </tr>
                            </thead>
                            <tbody>
                              {cuotaAfectableData.maximos.map((row, idx) => (
                                <tr key={idx}>
                                  <td>{row.plazo} m</td>
                                  <td>{row.gracia ?? 2} m</td>
                                  <td>{(row.tna_c_iva * 100).toFixed(2)}%</td>
                                  <td style={{ color: 'var(--success-color)', fontWeight: 'bold' }}>{formatCurrency(row.cap_neto_max)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}

                      {cuotaAfectableData.cupo === 0 && (
                        <div style={{ marginTop: '12px', fontSize: '12px', color: '#f59e0b', padding: '8px', background: 'rgba(245, 158, 11, 0.1)', borderLeft: '3px solid #f59e0b' }}>
                          ⚠️ No se encontraron reglas de perfil transaccional para este socio, o el sueldo base es cero.
                        </div>
                      )}
                    </div>
                  )
                ) : null}
              </div>

              {/* Situación Crediticia Empresa Block */}
              <div style={{ padding: '16px', background: 'rgba(0,0,0,0.2)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                <h4 style={{ margin: '0 0 12px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  🏢 Situación Crediticia con la Empresa
                </h4>
                {loadingEmpresaCredits ? (
                  <div style={{ fontSize: '14px', color: 'var(--text-color)' }}>Consultando situación crediticia interna... ⏳</div>
                ) : visibleEmpresaCredits.length > 0 ? (
                  <div className="table-responsive" style={{ maxHeight: '200px', overflowY: 'auto', overflowX: 'hidden' }}>
                    <table className="data-table" style={{ fontSize: '10px', width: '100%', tableLayout: 'fixed' }}>
                      <thead>
                        <tr>
                          <th style={{ width: '9%', padding: '4px', textAlign: 'center' }}>Crédito</th>
                          <th style={{ width: '15%', padding: '4px', textAlign: 'center' }}>Tipo</th>
                          <th style={{ width: '13%', padding: '4px', textAlign: 'center' }}>Emisión</th>
                          <th style={{ width: '8%', padding: '4px', textAlign: 'center' }}>Plazo</th>
                          <th style={{ width: '15%', padding: '4px', textAlign: 'center' }}>Estado</th>
                          <th style={{ width: '12%', padding: '4px', textAlign: 'center' }}>Cuotas Ad.</th>
                          <th style={{ width: '13%', padding: '4px', textAlign: 'center' }}>Cap. Ad.</th>
                          <th style={{ width: '15%', padding: '4px', textAlign: 'center' }}>Total Deuda</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleEmpresaCredits.map(cred => (
                          <tr key={cred.id}>
                            <td style={{ padding: '4px' }}>#{cred.id}</td>
                            <td style={{ padding: '4px' }}>{cred.tipo_credito}</td>
                            <td style={{ padding: '4px' }}>{cred.fecha_emision}</td>
                            <td style={{ padding: '4px' }}>{cred.plazo} m</td>
                            <td style={{ padding: '4px' }}>
                              <span style={{
                                padding: '2px 4px', borderRadius: '4px', fontSize: '10px', whiteSpace: 'nowrap',
                                background: cred.estado === 'ACTIVO' || cred.estado === 'NORMAL'
                                  ? 'rgba(0, 200, 83, 0.2)'
                                  : cred.estado === 'CANCELADO'
                                    ? 'rgba(255, 255, 255, 0.1)'
                                    : cred.estado === 'RECHAZADO'
                                      ? 'rgba(255, 146, 43, 0.2)'
                                      : 'rgba(245, 158, 11, 0.2)',
                                color: cred.estado === 'ACTIVO' || cred.estado === 'NORMAL'
                                  ? '#00e676'
                                  : cred.estado === 'CANCELADO'
                                    ? '#aaa'
                                    : cred.estado === 'RECHAZADO'
                                      ? '#ff922b'
                                      : '#f59e0b'
                              }}>
                                {cred.estado}
                              </span>
                            </td>
                            <td style={{ padding: '4px', textAlign: 'center', fontWeight: 'bold', color: cred.cuotas_adeudadas > 0 ? '#ff5252' : '#00e676' }}>
                              {cred.cuotas_adeudadas}
                            </td>
                            <td style={{ padding: '4px', textAlign: 'right', fontWeight: 'bold', color: cred.capital_adeudado > 0 ? '#ff5252' : '#00e676' }}>
                              {formatCurrency(cred.capital_adeudado)}
                            </td>
                            <td style={{ padding: '4px', textAlign: 'right', fontWeight: 'bold', color: cred.monto_total > 0 ? '#ff5252' : '#00e676' }}>
                              {formatCurrency(cred.monto_total)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div style={{ fontSize: '14px', color: 'var(--text-color)' }}>No se encontraron créditos registrados con la empresa para este cliente.</div>
                )}
              </div>
            </div>

            <form onSubmit={handleSimulateCredit}>
              <div className="form-row">
                <div className="form-group">
                  <label>Socio Originador</label>
                  <select value={creditoForm.socio_id} onChange={(e) => setCreditoForm({ ...creditoForm, socio_id: e.target.value, tasa_id: '' })}>
                    <option value="">(Ninguno / Directo)</option>
                    {socios.map(s => <option key={s.id} value={s.id}>{s.razon_social}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label>Capital Neto (Mano) *</label>
                  <CurrencyInput
                    value={creditoForm.capital_neto}
                    onChange={(val) => setCreditoForm({ ...creditoForm, capital_neto: val })}
                    required={true}
                  />
                </div>
                <div className="form-group" style={{ gridColumn: 'span 2' }}>
                  <label>Condiciones (Plazo y TNA) *</label>
                  <select value={creditoForm.tasa_id} onChange={(e) => setCreditoForm({ ...creditoForm, tasa_id: e.target.value })} required>
                    <option value="">Seleccione una opción...</option>
                    {tasasYComisiones
                      .filter(t => {
                        if (String(t.estado).toUpperCase() !== 'ACTIVA') return false;
                        if (creditoForm.socio_id ? String(t.socio_originador_id) !== String(creditoForm.socio_id) : !!t.socio_originador_id) return false;

                        // Filter by max capital neto if available
                        if (creditoForm.capital_neto && cuotaAfectableData?.maximos) {
                          const capNetoRequested = parseFloat(creditoForm.capital_neto);
                          const maxData = cuotaAfectableData.maximos.find(m => m.id === t.id);
                          if (maxData && !isNaN(capNetoRequested) && capNetoRequested > maxData.cap_neto_max) {
                            return false;
                          }
                        }
                        return true;
                      })
                      .sort((a, b) => a.plazo - b.plazo || (a.gracia ?? 2) - (b.gracia ?? 2))
                      .map(t => (
                        <option key={t.id} value={t.id}>{t.plazo} meses - TNA: {(t.tna_c_iva * 100).toFixed(2)}% - Gracia: {t.gracia ?? 2} m</option>
                      ))}
                  </select>
                </div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label>Tipo de Crédito *</label>
                  <select value={creditoForm.tipo} onChange={(e) => setCreditoForm({ ...creditoForm, tipo: e.target.value })} required>
                    <option value="SISTEMA FRANCES">Sistema Francés</option>
                  </select>
                </div>
                <div className="form-group">
                  <label>Fecha de Emisión</label>
                  <input type="date" value={creditoForm.fecha_emision} onChange={(e) => setCreditoForm({ ...creditoForm, fecha_emision: e.target.value })} required />
                </div>
                <div className="form-group">
                  <label>ID Externo</label>
                  <input type="text" value={creditoForm.id_externo} onChange={(e) => setCreditoForm({ ...creditoForm, id_externo: e.target.value })} placeholder="Opcional" />
                </div>
              </div>
              <div className="form-actions" style={{ marginTop: '24px' }}>
                <button type="submit" className="btn-primary" disabled={loadingSimulation} style={{ width: '100%', fontSize: '16px', padding: '14px' }}>
                  {loadingSimulation ? "Simulando..." : "Simular Crédito"}
                </button>
              </div>
            </form>
          </div>
        )}

        {step === 5 && simulation && !createdExternalCredito && (
          <div className="form-container glass-panel fade-in">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '8px' }}>
              <h3 style={{ fontFamily: 'var(--font-heading)', fontSize: '16px', margin: 0 }}>
                Paso 5: Simulación y Transferencias
              </h3>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {canRegisterRechazo && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={openRechazoModal}
                    style={{ color: '#fb923c', borderColor: 'rgba(251, 146, 60, 0.4)' }}
                  >
                    🚫 Registrar Solicitud Rechazada
                  </button>
                )}
                <button type="button" className="btn-secondary" onClick={() => setStep(4)}>Volver a condiciones</button>
              </div>
            </div>

            <div className="table-responsive" style={{ marginBottom: '24px', maxHeight: '300px', overflowY: 'auto' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Cuota</th>
                    <th>Vencimiento</th>
                    <th>Capital</th>
                    <th>Interés</th>
                    <th>IVA</th>
                    <th>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {simulation.map((c, idx) => {
                    const totalCuota = parseFloat(c.capital) + parseFloat(c.interes) + parseFloat(c.iva);
                    return (
                      <tr key={idx}>
                        <td>{c.nro_cuota}</td>
                        <td>{c.fecha_vencimiento}</td>
                        <td>{formatCurrency(c.capital)}</td>
                        <td>{formatCurrency(c.interes)}</td>
                        <td>{formatCurrency(c.iva)}</td>
                        <td><strong>{formatCurrency(totalCuota)}</strong></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <TransfersForm
              transfers={transfers}
              onChange={setTransfers}
              totalRequired={computedCapitalBruto}
            />

            {isExternal && !editMeta && (
              <div
                style={{
                  marginTop: '20px',
                  padding: '12px 14px',
                  borderRadius: '8px',
                  background: 'rgba(59, 130, 246, 0.12)',
                  border: '1px solid rgba(59, 130, 246, 0.35)',
                  fontSize: '0.9em',
                }}
              >
                La solicitud se creará en estado <strong>CARGANDO</strong> para que puedas descargar la papelería, adjuntar los documentos del legajo y enviarla a análisis.
              </div>
            )}

            <div className="form-actions" style={{ marginTop: '24px', display: 'flex', gap: '15px' }}>
              <button
                type="button"
                className="btn-secondary"
                onClick={handlePreviewLegajo}
                disabled={loadingPreview || loadingCredit || Math.abs(computedCapitalBruto - transfers.reduce((sum, t) => sum + parseFloat(t.monto || 0), 0)) > 0.05}
                style={{ flex: 1, fontSize: '16px', padding: '14px', backgroundColor: 'var(--border-color)', color: 'var(--text-color)' }}
              >
                {loadingPreview ? "Generando..." : "Descargar Legajo (Borrador)"}
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={handleConfirmCredit}
                disabled={loadingCredit || loadingPreview || Math.abs(computedCapitalBruto - transfers.reduce((sum, t) => sum + parseFloat(t.monto || 0), 0)) > 0.05}
                style={{ flex: 1, fontSize: '16px', padding: '14px' }}
              >
                {loadingCredit
                  ? (editMeta ? "Guardando Solicitud..." : "Procesando Originación...")
                  : (editMeta ? "Guardar Cambios en Solicitud" : isExternal ? "Crear Solicitud (CARGANDO)" : "Confirmar y Originar")}
              </button>
            </div>
          </div>
        )}
      </div>

      {showExternalLegajoModal && createdExternalCredito && (
        <LegajoModal
          creditoId={createdExternalCredito.id}
          creditoEstado={createdExternalCredito.estado}
          readOnly={createdLegajoReadOnly}
          allowUploadOnly={createdLegajoAllowUploadOnly}
          onDocumentsChanged={() => refreshExternalDocsCount(createdExternalCredito.id)}
          onClose={() => {
            setShowExternalLegajoModal(false);
            refreshExternalDocsCount(createdExternalCredito.id);
          }}
        />
      )}

      {ccModalData && (
        <ClientCCModal
          cuil={ccModalData.cuil}
          clientName={ccModalData.clientName}
          initialFilterCredito={ccModalData.creditoId}
          onClose={() => setCcModalData(null)}
        />
      )}

      {showRechazoModal && cliente && (
        <div
          className="modal-overlay"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.65)',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            zIndex: 1000,
          }}
        >
          <div
            className="glass-panel"
            role="dialog"
            aria-modal="true"
            style={{ width: '95%', maxWidth: '520px', padding: '24px' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h3 style={{ margin: 0, fontFamily: 'var(--font-heading)' }}>
                Registrar Solicitud Rechazada
              </h3>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setShowRechazoModal(false)}
                disabled={loadingRechazo}
                style={{ width: 'auto', padding: '4px 10px' }}
              >
                ✕
              </button>
            </div>

            <div
              style={{
                padding: '10px 12px',
                borderRadius: '6px',
                background: 'rgba(251, 146, 60, 0.12)',
                border: '1px solid rgba(251, 146, 60, 0.35)',
                color: '#fed7aa',
                fontSize: '13px',
                marginBottom: '16px',
              }}
            >
              Se registrará una solicitud en estado <strong>RECHAZADO</strong> para{' '}
              <strong>{cliente.nombre} {cliente.apellido} ({cliente.cuil})</strong> sin generar cuotas ni transferencias.
              Este antecedente quedará protegido y solo un Administrador podrá eliminarlo.
            </div>

            <form onSubmit={handleConfirmRechazo}>
              <div className="form-group">
                <label htmlFor="rechazo-socio-select">
                  Socio Originador {isExternal ? '*' : '(Opcional)'}
                </label>
                <select
                  id="rechazo-socio-select"
                  aria-label="Socio Originador del Rechazo"
                  value={rechazoForm.socio_id}
                  onChange={(e) => setRechazoForm((prev) => ({ ...prev, socio_id: e.target.value }))}
                >
                  <option value="">(Ninguno / Directo)</option>
                  {socios.map((s) => (
                    <option key={s.id} value={s.id}>{s.razon_social}</option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label>Capital Solicitado Referencial ($) (Opcional)</label>
                <CurrencyInput
                  value={rechazoForm.capital}
                  onChange={(val) => setRechazoForm((prev) => ({ ...prev, capital: val }))}
                />
              </div>

              <div className="form-group">
                <label htmlFor="rechazo-motivo-textarea">Motivo del Rechazo *</label>
                <textarea
                  id="rechazo-motivo-textarea"
                  aria-label="Motivo del Rechazo"
                  rows="3"
                  value={rechazoForm.motivo}
                  onChange={(e) => setRechazoForm((prev) => ({ ...prev, motivo: e.target.value }))}
                  placeholder="Ej: Situación 4 en BCRA, antigüedad laboral insuficiente, alerta RePET..."
                />
              </div>

              {rechazoFeedback && (
                <div
                  role="alert"
                  style={{
                    padding: '10px 12px',
                    borderRadius: '6px',
                    background: 'rgba(244, 63, 94, 0.15)',
                    border: '1px solid rgba(244, 63, 94, 0.4)',
                    color: '#fda4af',
                    fontSize: '13px',
                    marginBottom: '16px',
                  }}
                >
                  {rechazoFeedback}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setShowRechazoModal(false)}
                  disabled={loadingRechazo}
                  style={{ width: 'auto' }}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={loadingRechazo}
                  style={{ width: 'auto', backgroundColor: '#ea580c' }}
                >
                  {loadingRechazo ? 'Registrando...' : 'Confirmar Rechazo'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};

export default CreditOriginationPage;
