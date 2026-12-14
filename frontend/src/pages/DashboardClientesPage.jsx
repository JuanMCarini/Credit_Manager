import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import axiosClient from '../api/axiosClient';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, PieChart, Pie, Cell } from 'recharts';
import { Search, User, Briefcase, MapPin, Phone, Mail, FileText, CreditCard } from 'lucide-react';
import ClientCCModal from '../components/ClientCCModal';

const formatCurrency = (value) => {
  if (value === null || value === undefined) return "$ 0";
  return new Intl.NumberFormat('es-AR', { 
    style: 'currency', 
    currency: 'ARS',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  }).format(value);
};

const CHART_COLORS = ['#6366f1', '#14b8a6', '#f59e0b', '#ec4899', '#8b5cf6', '#10b981', '#f43f5e', '#3b82f6'];

const DashboardClientesPage = () => {
  const [searchParams] = useSearchParams();
  const initialCuil = searchParams.get('cuil');
  const initialCreditoId = searchParams.get('credito_id');

  // State for search and clients list
  const [allClients, setAllClients] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [showDropdown, setShowDropdown] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const searchRef = useRef(null);

  // State for selected client data
  const [selectedCuil, setSelectedCuil] = useState(initialCuil || null);
  const [clientData, setClientData] = useState(null);
  const [ccData, setCcData] = useState([]);
  const [riesgoData, setRiesgoData] = useState(null);
  const [bcraData, setBcraData] = useState(null);
  const [loadingBcra, setLoadingBcra] = useState(false);
  const [loadingClient, setLoadingClient] = useState(false);
  const [clientError, setClientError] = useState(null);

  // Dashboard UI state
  const [activeTab, setActiveTab] = useState(initialCreditoId ? 'creditos' : 'genericos');
  const [selectedCreditos, setSelectedCreditos] = useState(initialCreditoId ? [initialCreditoId] : []);

  // 1. Fetch all clients on mount for the search bar
  useEffect(() => {
    const fetchAllClients = async () => {
      setIsSearching(true);
      try {
        const res = await axiosClient.get('/api/v1/clientes', { params: { limit: 5000 } });
        setAllClients(res.data.items || res.data);
      } catch (err) {
        console.error("Error cargando lista de clientes:", err);
      } finally {
        setIsSearching(false);
      }
    };
    fetchAllClients();
  }, []);

  // 2. Fetch specific client data when selected
  useEffect(() => {
    if (!selectedCuil) return;

    const fetchClientDashboardData = async () => {
      setLoadingClient(true);
      setClientError(null);
      try {
        setLoadingBcra(true);
        const [listRes, ccRes, riesgoRes, bcraRes] = await Promise.all([
          axiosClient.get('/api/v1/clientes', { params: { cuil: selectedCuil } }),
          axiosClient.get(`/api/v1/clientes/${selectedCuil}/cuenta_corriente`),
          axiosClient.get(`/api/v1/clientes/${selectedCuil}/riesgo`).catch(() => ({ data: null })),
          axiosClient.get(`/api/v1/clientes/${selectedCuil}/bcra`).catch(() => ({ data: null }))
        ]);
        
        const items = listRes.data.items || listRes.data || [];
        const foundClient = items.find(c => c.CUIL === selectedCuil) || items[0];
        
        setClientData(foundClient);
        setCcData(ccRes.data);
        setRiesgoData(riesgoRes.data);
        setBcraData(bcraRes.data);
        setLoadingBcra(false);
        
        if (initialCreditoId && selectedCuil === initialCuil) {
          setSelectedCreditos([String(initialCreditoId)]);
          setActiveTab('creditos');
        } else {
          setSelectedCreditos([]); // Reset credit filters on new client
          setActiveTab('genericos');
        }
      } catch (err) {
        console.error("Error cargando datos del cliente:", err);
        setClientError("Ocurrió un error al cargar la información del cliente seleccionado.");
      } finally {
        setLoadingClient(false);
      }
    };
    fetchClientDashboardData();
  }, [selectedCuil, initialCreditoId, initialCuil]);

  // Handle outside click for search dropdown
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (searchRef.current && !searchRef.current.contains(event.target)) {
        setShowDropdown(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Filter clients based on search term
  const filteredSearchClients = useMemo(() => {
    if (!searchTerm) return [];
    const term = searchTerm.toLowerCase();
    return allClients.filter(c => {
      const fullName = (c["Apellido y Nombre"] || "").toLowerCase();
      const matchName = fullName.includes(term) || (c.Nombre || "").toLowerCase().includes(term) || (c.Apellido || "").toLowerCase().includes(term);
      const matchCuil = (c.CUIL || "").includes(term);
      const matchDni = (c.Documento || "").includes(term);
      return matchName || matchCuil || matchDni;
    }).slice(0, 10); // Limit to 10 results
  }, [searchTerm, allClients]);

  const handleSelectClient = (cuil) => {
    setSelectedCuil(cuil);
    setSearchTerm('');
    setShowDropdown(false);
    setActiveTab('genericos');
  };

  // --- TAB 2: KPIs CRÉDITOS CALCULATIONS ---
  const uniqueCreditos = useMemo(() => {
    const map = new Map();
    ccData.forEach(quota => {
      if (quota.credito_id && !map.has(quota.credito_id)) {
        map.set(quota.credito_id, {
          tipo: quota.tipo_credito || 'Desconocido',
          estado: quota.estado_credito || 'Desconocido'
        });
      }
    });
    return Array.from(map.entries()).map(([id, info]) => ({ id: String(id), tipo: info.tipo, estado: info.estado }));
  }, [ccData]);

  const activeUniqueCreditos = useMemo(() => {
    return uniqueCreditos.filter(c => (c.estado || '').toUpperCase() !== 'RECHAZADO');
  }, [uniqueCreditos]);

  const filteredCcData = useMemo(() => {
    if (selectedCreditos.length === 0) return ccData;
    const selectedIds = selectedCreditos.map(String);
    return ccData.filter(quota => selectedIds.includes(String(quota.credito_id)));
  }, [ccData, selectedCreditos]);

  const kpisCreditos = useMemo(() => {
    let montoTotal = 0;
    let saldoPendiente = 0;
    let montoEnMora = 0;
    let montoIncobrable = 0;
    let cuotasCanceladas = 0;
    let cuotasEnMora = 0;
    let cuotasPendientes = 0;
    let cuotasIncobrables = 0;
    let activeCuotasCount = 0;

    let capitalAdeudado = 0;
    let interesComunAdeudado = 0;
    let interesPunitorioAdeudado = 0;
    let ivaAdeudado = 0;

    const creditosFirstCuota = {};

    let maxDiasMora = 0;
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    filteredCcData.forEach(quota => {
      const estado = (quota.estado || '').toUpperCase();
      const estadoCredito = (quota.estado_credito || '').toUpperCase();

      if (estado === 'ANULADA' || estadoCredito === 'RECHAZADO') {
        return;
      }

      activeCuotasCount++;

      if (estado !== 'NO COMPRADA') {
        if (!creditosFirstCuota[quota.credito_id] || (quota.nro_cuota && quota.nro_cuota < creditosFirstCuota[quota.credito_id].nro)) {
          creditosFirstCuota[quota.credito_id] = { nro: quota.nro_cuota || 1, val: parseFloat(quota.total_esperado || 0) };
        }
      }

      montoTotal += parseFloat(quota.total_esperado || quota.capital || 0);
      saldoPendiente += parseFloat(quota.saldo_pendiente || 0);

      if (estado === 'CANCELADA') {
        cuotasCanceladas++;
      } else if (estado === 'INCOBRABLE') {
        cuotasIncobrables++;
        montoIncobrable += parseFloat(quota.saldo_pendiente || 0);
      } else if (estado === 'MOROSA') {
        cuotasEnMora++;
        montoEnMora += parseFloat(quota.saldo_pendiente || 0);
      } else if (estado === 'PENDIENTE') {
        cuotasPendientes++;
      }

      if (estado !== 'NO COMPRADA' && estado !== 'CANCELADA') {
        let netCapital = parseFloat(quota.capital || 0);
        let netInteres = parseFloat(quota.interes || 0);
        let netPunitorio = parseFloat(quota.int_punitorio || 0);
        let netIva = parseFloat(quota.iva || 0);
        
        if (quota.detalle_cobranzas && quota.detalle_cobranzas.length > 0) {
          quota.detalle_cobranzas.forEach(cob => {
            netCapital -= parseFloat(cob.capital || 0);
            netInteres -= parseFloat(cob.interes || 0);
            netIva -= parseFloat(cob.iva || 0);
          });
        }
        
        capitalAdeudado += Math.max(0, netCapital);
        interesComunAdeudado += Math.max(0, netInteres);
        interesPunitorioAdeudado += Math.max(0, netPunitorio);
        ivaAdeudado += Math.max(0, netIva);

        if (quota.vencimiento && quota.vencimiento !== '-') {
          const parts = quota.vencimiento.split('/');
          if (parts.length === 3) {
            const vencDate = new Date(parts[2], parts[1] - 1, parts[0]);
            const diffTime = today.getTime() - vencDate.getTime();
            const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
            if (diffDays > maxDiasMora) {
              maxDiasMora = diffDays;
            }
          }
        }
      }
    });

    const valorCuotaTotal = Object.values(creditosFirstCuota).reduce((acc, curr) => acc + curr.val, 0);
    const totalOps = selectedCreditos.length === 0
      ? activeUniqueCreditos.length
      : selectedCreditos.filter(id => activeUniqueCreditos.some(c => c.id === String(id))).length;

    return { 
      totalOps,
      montoTotal, 
      saldoPendiente,
      montoEnMora,
      montoIncobrable,
      cuotasCanceladas,
      cuotasEnMora,
      cuotasPendientes,
      cuotasIncobrables,
      totalCuotas: activeCuotasCount,
      capitalAdeudado,
      interesAdeudado: interesComunAdeudado + interesPunitorioAdeudado,
      interesComunAdeudado,
      interesPunitorioAdeudado,
      ivaAdeudado,
      valorCuotaTotal,
      maxDiasMora
    };
  }, [filteredCcData, selectedCreditos, activeUniqueCreditos]);

  const chartDataEstadoCuotas = useMemo(() => {
    return [
      { name: 'Canceladas', value: kpisCreditos.cuotasCanceladas, fill: '#10b981' },
      { name: 'Pendientes', value: kpisCreditos.cuotasPendientes, fill: '#f59e0b' },
      { name: 'Morosas', value: kpisCreditos.cuotasEnMora, fill: '#ef4444' },
      { name: 'Incobrables', value: kpisCreditos.cuotasIncobrables, fill: '#ff6b6b' }
    ].filter(item => item.value > 0);
  }, [kpisCreditos]);

  return (
    <div className="page-container" style={{ animation: 'fadeIn 0.5s ease', display: 'flex', flexDirection: 'column' }}>
      
      {/* HEADER & SEARCH */}
      <header className="page-header" style={{ marginBottom: '30px', display: 'flex', flexWrap: 'wrap', gap: '20px', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h1 className="page-title">Ficha del Cliente</h1>
          <p className="page-subtitle">Busca un cliente para ver su información detallada y estado crediticio</p>
        </div>

        <div className="search-container" ref={searchRef} style={{ position: 'relative', minWidth: '300px', flex: 1, maxWidth: '500px' }}>
          <div style={{ position: 'relative' }}>
            <Search style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-secondary)' }} size={18} />
            <input 
              type="text" 
              placeholder="Buscar por DNI, CUIL, Nombre..." 
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setShowDropdown(true);
              }}
              onFocus={() => setShowDropdown(true)}
              style={{
                width: '100%',
                padding: '12px 12px 12px 40px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                background: 'var(--bg-panel)',
                color: 'var(--text-primary)',
                fontSize: '1rem',
                outline: 'none',
                boxShadow: '0 4px 6px rgba(0,0,0,0.1)'
              }}
            />
            {isSearching && <div className="loading-spinner" style={{ position: 'absolute', right: '12px', top: '25%', width: '16px', height: '16px' }}></div>}
          </div>

          {/* Search Dropdown */}
          {showDropdown && searchTerm.length > 1 && (
            <div style={{
              position: 'absolute', top: '100%', left: 0, right: 0, marginTop: '8px',
              background: 'var(--surface-color)', border: '1px solid var(--border-color)',
              borderRadius: '8px', boxShadow: '0 10px 25px rgba(0,0,0,0.5)', zIndex: 50,
              maxHeight: '300px', overflowY: 'auto'
            }}>
              {filteredSearchClients.length === 0 ? (
                <div style={{ padding: '12px 16px', color: 'var(--text-secondary)' }}>No se encontraron resultados</div>
              ) : (
                filteredSearchClients.map(c => (
                  <div 
                    key={c.CUIL}
                    onClick={() => handleSelectClient(c.CUIL)}
                    style={{
                      padding: '12px 16px', cursor: 'pointer', borderBottom: '1px solid rgba(255,255,255,0.05)',
                      display: 'flex', flexDirection: 'column', gap: '4px'
                    }}
                    onMouseEnter={(e) => e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.05)'}
                    onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                  >
                    <div style={{ fontWeight: '600' }}>{c.Apellido}, {c.Nombre}</div>
                    <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>CUIL: {c.CUIL} | DNI: {c.Documento}</div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </header>

      {/* CONTENT AREA */}
      {!selectedCuil ? (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: 'var(--text-secondary)', padding: '40px' }}>
          <Search size={64} style={{ opacity: 0.2, marginBottom: '20px' }} />
          <h2>Ningún cliente seleccionado</h2>
          <p>Utiliza el buscador de arriba para encontrar y analizar a un cliente.</p>
        </div>
      ) : loadingClient ? (
        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '100px 0' }}>
          <div className="loading-spinner"></div>
          <span style={{ marginLeft: '10px' }}>Cargando ficha del cliente...</span>
        </div>
      ) : clientError ? (
        <div className="alert error">{clientError}</div>
      ) : clientData ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          
          {/* Client Header Card */}
          <div className="glass-panel" style={{ 
            padding: '24px', 
            borderRadius: '12px', 
            display: 'flex', 
            flexWrap: 'wrap', 
            gap: '24px', 
            alignItems: 'center', 
            borderLeft: `6px solid ${
              (clientData.Estado || '').toUpperCase() === 'ACTIVO' ? '#10b981' : 
              (clientData.Estado || '').toUpperCase() === 'INCOBRABLE' ? '#ff6b6b' : 
              (clientData.Estado || '').toUpperCase() === 'INACTIVO' ? '#94a3b8' : '#ef4444'
            }` 
          }}>
            <div style={{ width: '80px', height: '80px', borderRadius: '50%', background: 'rgba(255,255,255,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <User size={40} color="var(--text-secondary)" />
            </div>
            <div style={{ flex: 1 }}>
              <h2 style={{ fontSize: '2rem', margin: '0 0 8px 0' }}>{clientData.Apellido}, {clientData.Nombre}</h2>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', color: 'var(--text-secondary)' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><FileText size={16} /> CUIL: {clientData.CUIL}</span>
                <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><CreditCard size={16} /> DNI: {clientData.Documento}</span>
              </div>
            </div>
            <div>
              {(() => {
                const est = (clientData.Estado || '').toUpperCase();
                const color = est === 'ACTIVO' ? '#10b981' : est === 'INCOBRABLE' ? '#ff6b6b' : est === 'INACTIVO' ? '#94a3b8' : '#ef4444';
                const bg = est === 'ACTIVO' ? 'rgba(16, 185, 129, 0.2)' : est === 'INCOBRABLE' ? 'rgba(255, 107, 107, 0.2)' : est === 'INACTIVO' ? 'rgba(148, 163, 184, 0.2)' : 'rgba(239, 68, 68, 0.2)';
                return (
                  <span style={{ 
                    padding: '8px 16px', borderRadius: '20px', fontWeight: 'bold', letterSpacing: '1px',
                    background: bg,
                    color: color
                  }}>
                    {clientData.Estado}
                  </span>
                );
              })()}
            </div>
          </div>

          {/* Tabs Menu */}
          <div style={{ display: 'flex', gap: '15px', marginTop: '10px' }}>
            <button 
              onClick={() => setActiveTab('genericos')}
              style={{ 
                padding: '10px 20px', borderRadius: '8px', border: 'none', cursor: 'pointer', fontWeight: '600', transition: 'all 0.2s',
                background: activeTab === 'genericos' ? 'var(--accent-primary)' : 'rgba(255,255,255,0.05)',
                color: activeTab === 'genericos' ? 'white' : 'var(--text-secondary)'
              }}
            >
              Datos del Cliente
            </button>
            <button 
              onClick={() => setActiveTab('creditos')}
              style={{ 
                padding: '10px 20px', borderRadius: '8px', border: 'none', cursor: 'pointer', fontWeight: '600', transition: 'all 0.2s',
                background: activeTab === 'creditos' ? 'var(--accent-primary)' : 'rgba(255,255,255,0.05)',
                color: activeTab === 'creditos' ? 'white' : 'var(--text-secondary)'
              }}
            >
              Créditos y Estado
            </button>
            <button 
              onClick={() => setActiveTab('cuenta_corriente')}
              style={{ 
                padding: '10px 20px', borderRadius: '8px', border: 'none', cursor: 'pointer', fontWeight: '600', transition: 'all 0.2s',
                background: activeTab === 'cuenta_corriente' ? 'var(--accent-primary)' : 'rgba(255,255,255,0.05)',
                color: activeTab === 'cuenta_corriente' ? 'white' : 'var(--text-secondary)'
              }}
            >
              Cuenta Corriente
            </button>
          </div>

          {/* TAB 1: DATOS GENERICOS */}
          {activeTab === 'genericos' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', animation: 'fadeIn 0.3s' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '20px' }}>
              
              <div className="glass-panel" style={{ padding: '24px', borderRadius: '12px' }}>
                <h3 style={{ display: 'flex', alignItems: 'center', gap: '10px', color: 'var(--accent-primary)', marginBottom: '20px' }}>
                  <User size={20} /> Información Personal
                </h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: 'var(--text-secondary)' }}>F. Nacimiento:</span> <span>{clientData["Fecha Nacimiento"] || '-'}</span></div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: 'var(--text-secondary)' }}>Estado Civil:</span> <span>{clientData["Estado Civil"] || '-'}</span></div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: 'var(--text-secondary)' }}>Género:</span> <span>{clientData.Sexo || '-'}</span></div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: 'var(--text-secondary)' }}>Nacionalidad:</span> <span>{clientData.Nacionalidad || '-'}</span></div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: 'var(--text-secondary)' }}>Sujeto Obligado:</span> <span>{clientData['Sujeto Obligado'] || 'No'}</span></div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: 'var(--text-secondary)' }}>PEP:</span> <span>{clientData.PEP || 'No'}</span></div>
                </div>
              </div>

              <div className="glass-panel" style={{ padding: '24px', borderRadius: '12px' }}>
                <h3 style={{ display: 'flex', alignItems: 'center', gap: '10px', color: '#8b5cf6', marginBottom: '20px' }}>
                  <MapPin size={20} /> Contacto y Domicilio
                </h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
                    <Mail size={16} style={{ color: 'var(--text-secondary)', marginTop: '2px' }} />
                    <span style={{ wordBreak: 'break-all' }}>{clientData.Mail !== '-' ? clientData.Mail : 'Sin email registrado'}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
                    <Phone size={16} style={{ color: 'var(--text-secondary)', marginTop: '2px' }} />
                    <span>{clientData["Teléfono"] || '-'}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', marginTop: '10px', paddingTop: '10px', borderTop: '1px solid rgba(255,255,255,0.1)' }}>
                    <MapPin size={16} style={{ color: 'var(--text-secondary)', marginTop: '2px', flexShrink: 0 }} />
                    <div>
                      <div>{clientData.Calle !== '-' ? clientData.Calle : 'Sin calle'} {clientData["Calle Nro"] !== '-' ? clientData["Calle Nro"] : ''} {clientData.Piso !== '-' ? `Piso ${clientData.Piso}` : ''} {clientData.Depto !== '-' ? `Dpto ${clientData.Depto}` : ''}</div>
                      <div style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>{clientData.Localidad !== '-' ? clientData.Localidad : 'Localidad Desconocida'}, {clientData.Provincia !== '-' ? clientData.Provincia : 'Provincia Desconocida'} ({clientData["Código Postal"] !== '-' ? clientData["Código Postal"] : 'CP'})</div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="glass-panel" style={{ padding: '24px', borderRadius: '12px' }}>
                <h3 style={{ display: 'flex', alignItems: 'center', gap: '10px', color: '#f59e0b', marginBottom: '20px' }}>
                  <Briefcase size={20} /> Datos Laborales
                </h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: 'var(--text-secondary)' }}>Empleador:</span> <span style={{ textAlign: 'right' }}>{clientData.Empleador || '-'}</span></div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: 'var(--text-secondary)' }}>Cargo:</span> <span style={{ textAlign: 'right' }}>{clientData.Cargo || '-'}</span></div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: 'var(--text-secondary)' }}>Fecha Ingreso:</span> <span>{clientData["Fecha de Ingreso"] || '-'}</span></div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '10px', paddingTop: '10px', borderTop: '1px solid rgba(255,255,255,0.1)' }}>
                    <span style={{ color: 'var(--text-secondary)', fontWeight: 'bold' }}>Remuneración:</span> 
                    <span style={{ fontWeight: 'bold', color: '#10b981' }}>{formatCurrency(clientData["Remuneración"])}</span>
                  </div>
                </div>
              </div>

              </div>
              
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(450px, 1fr))', gap: '20px' }}>
                {/* Panel de Riesgo UIF */}
                {riesgoData && (
                  <div className="glass-panel" style={{ padding: '24px', borderRadius: '12px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', flexWrap: 'wrap', gap: '10px' }}>
                      <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '10px', color: 'var(--accent-primary)' }}>
                        <FileText size={20} /> Perfil de Riesgo UIF
                      </h3>
                      <div style={{ display: 'flex', gap: '15px', alignItems: 'center' }}>
                        <span style={{ fontSize: '1.1rem', color: 'var(--text-secondary)' }}>Puntaje Total: <strong style={{ color: 'white' }}>{riesgoData.puntaje_total}</strong></span>
                        <span style={{ 
                          padding: '6px 12px', borderRadius: '20px', fontWeight: 'bold', fontSize: '0.9rem',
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
                    </div>
                    
                    {riesgoData.advertencias && riesgoData.advertencias.length > 0 && (
                      <div style={{ marginBottom: '16px', padding: '12px', borderRadius: '6px', background: 'rgba(245, 158, 11, 0.1)', borderLeft: '4px solid #f59e0b' }}>
                        {riesgoData.advertencias.map((adv, idx) => (
                          <div key={idx} style={{ fontSize: '13px', color: '#f59e0b', marginBottom: idx < riesgoData.advertencias.length - 1 ? '6px' : '0' }}>
                            ⚠️ {adv}
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="table-responsive" style={{ maxHeight: '250px', overflowY: 'auto' }}>
                      <table className="data-table" style={{ fontSize: '13px' }}>
                        <thead>
                          <tr>
                            <th>Factor Evaluado</th>
                            <th style={{ textAlign: 'center' }}>Peso Base</th>
                            <th style={{ textAlign: 'center' }}>Mult.</th>
                            <th style={{ textAlign: 'right' }}>Puntaje Resultante</th>
                          </tr>
                        </thead>
                        <tbody>
                          {riesgoData.detalles && riesgoData.detalles.length > 0 ? (
                            riesgoData.detalles.map((d, i) => (
                              <tr key={i}>
                                <td style={{ fontWeight: '500' }}>{d.Factor}</td>
                                <td style={{ textAlign: 'center' }}>
                                  {typeof d["Peso Base"] === 'number' ? `${(d["Peso Base"] * 100).toFixed(0)}%` : d["Peso Base"]}
                                </td>
                                <td style={{ textAlign: 'center' }}>
                                  {d.Multiplicador ? (
                                    <span style={{ 
                                      padding: '2px 8px', borderRadius: '12px', fontSize: '0.85rem',
                                      background: d.Multiplicador > 1 ? 'rgba(244, 63, 94, 0.1)' : 'rgba(16, 185, 129, 0.1)',
                                      color: d.Multiplicador > 1 ? '#f43f5e' : '#10b981'
                                    }}>
                                      x{d.Multiplicador}
                                    </span>
                                  ) : (
                                    '-'
                                  )}
                                </td>
                                <td style={{ textAlign: 'right', fontWeight: 'bold', color: 'var(--accent-primary)' }}>{d.Puntaje}</td>
                              </tr>
                            ))
                          ) : (
                            <tr>
                              <td colSpan="4" className="text-center empty-state">No hay detalles de factores de riesgo disponibles.</td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* BCRA Block */}
                <div className="glass-panel" style={{ padding: '24px', borderRadius: '12px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', flexWrap: 'wrap', gap: '10px' }}>
                    <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '10px', color: 'var(--accent-primary)' }}>
                      🏦 Situación BCRA (Central de Deudores)
                    </h3>
                    {!loadingBcra && bcraData && (
                      <div style={{ display: 'flex', gap: '12px' }}>
                        <span style={{ 
                          padding: '6px 12px', borderRadius: '20px', fontSize: '0.9rem', fontWeight: 'bold',
                          background: bcraData.Estado === 'Sin Deudas' || bcraData.Estado === 'Sin Deudas / Vacio' ? 'rgba(16, 185, 129, 0.2)' : 'rgba(239, 68, 68, 0.2)',
                          color: bcraData.Estado === 'Sin Deudas' || bcraData.Estado === 'Sin Deudas / Vacio' ? '#10b981' : '#ef4444' 
                        }}>
                          {bcraData.Estado}
                          {bcraData.Estado !== 'Sin Deudas' && bcraData.Estado !== 'Sin Deudas / Vacio' && bcraData.Datos_API?.results?.periodos && (
                            ` (Sit. Máx: ${Math.max(...bcraData.Datos_API.results.periodos.flatMap(p => p.entidades.map(e => e.situacion)))})`
                          )}
                        </span>
                      </div>
                    )}
                  </div>
                  {loadingBcra ? (
                    <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '40px 0', color: 'var(--text-secondary)' }}>
                      <div className="loading-spinner" style={{ width: '20px', height: '20px', borderWidth: '3px', marginRight: '10px' }}></div>
                      Consultando situación crediticia...
                    </div>
                  ) : bcraData ? (
                    <div>
                      
                      {bcraData.Datos_API?.results?.periodos && bcraData.Datos_API.results.periodos.length > 0 ? (
                        <div className="table-responsive" style={{ maxHeight: '250px', overflowY: 'auto' }}>
                          <table className="data-table" style={{ fontSize: '13px' }}>
                            <thead>
                              <tr>
                                <th>Período</th>
                                <th>Entidad</th>
                                <th>Situación</th>
                                <th>Monto</th>
                                <th>Días Atraso</th>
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
                                        padding: '2px 8px', borderRadius: '12px', fontSize: '0.85rem',
                                        background: ent.situacion === 1 ? 'rgba(16, 185, 129, 0.1)' : 'rgba(239, 68, 68, 0.1)',
                                        color: ent.situacion === 1 ? '#10b981' : '#ef4444'
                                      }}>
                                        {ent.situacion}
                                      </span>
                                    </td>
                                    <td>
                                      {new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(ent.monto * 1000)}
                                    </td>
                                    <td style={{ textAlign: 'center' }}>{ent.diasAtrasoPago}</td>
                                  </tr>
                                ))
                              )}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <div style={{ padding: '20px', textAlign: 'center', background: 'rgba(0,0,0,0.2)', borderRadius: '8px', color: 'var(--text-secondary)', fontSize: '13px' }}>
                          No se encontraron deudas activas ni historial crediticio reciente.
                        </div>
                      )}
                    </div>
                  ) : (
                    <div style={{ padding: '20px', textAlign: 'center', background: 'rgba(0,0,0,0.2)', borderRadius: '8px', color: 'var(--text-secondary)' }}>
                      No se pudo obtener información del BCRA.
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: CREDITOS Y KPIs */}
          {activeTab === 'creditos' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', animation: 'fadeIn 0.3s' }}>
              
              {/* Filtro de Créditos */}
              <div className="glass-panel" style={{ padding: '20px', borderRadius: '12px' }}>
                <label style={{ color: 'var(--text-secondary)', fontWeight: '500', display: 'block', marginBottom: '10px' }}>
                  Filtrar por Crédito (Múltiple):
                </label>
                {uniqueCreditos.length === 0 ? (
                  <p style={{ color: 'var(--text-muted)' }}>El cliente no posee créditos registrados.</p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
                      {uniqueCreditos.map(cred => {
                        const isSelected = selectedCreditos.length === 0 || selectedCreditos.includes(cred.id);
                        const isIncobrable = (cred.estado || '').toUpperCase() === 'INCOBRABLE';
                        const isRechazado = (cred.estado || '').toUpperCase() === 'RECHAZADO';
                        return (
                          <div 
                            key={cred.id}
                            onClick={() => {
                              if (selectedCreditos.length === 0) {
                                setSelectedCreditos([cred.id]);
                              } else {
                                if (selectedCreditos.includes(cred.id)) {
                                  setSelectedCreditos(selectedCreditos.filter(id => id !== cred.id));
                                } else {
                                  setSelectedCreditos([...selectedCreditos, cred.id]);
                                }
                              }
                            }}
                            style={{
                              padding: '12px 16px',
                              borderRadius: '10px',
                              cursor: 'pointer',
                              border: isSelected 
                                ? (isIncobrable ? '2px solid #ff6b6b' : isRechazado ? '2px solid #ff922b' : '2px solid #3b82f6') 
                                : (isIncobrable ? '1px solid rgba(255, 107, 107, 0.4)' : isRechazado ? '1px solid rgba(255, 146, 43, 0.4)' : '1px solid rgba(255,255,255,0.1)'),
                              background: isSelected 
                                ? (isIncobrable ? 'rgba(255, 107, 107, 0.2)' : isRechazado ? 'rgba(255, 146, 43, 0.15)' : 'rgba(59, 130, 246, 0.15)') 
                                : (isIncobrable ? 'rgba(255, 107, 107, 0.05)' : 'rgba(0,0,0,0.2)'),
                              color: isSelected ? 'white' : 'var(--text-muted)',
                              display: 'flex',
                              flexDirection: 'column',
                              alignItems: 'flex-start',
                              transition: 'all 0.2s ease',
                              minWidth: '160px',
                              userSelect: 'none'
                            }}
                          >
                            <span style={{ fontWeight: 'bold', fontSize: '1.1rem', marginBottom: '4px' }}>Op. #{cred.id}</span>
                            <span style={{ fontSize: '0.85rem', color: isIncobrable ? '#ff6b6b' : isRechazado ? '#ff922b' : 'inherit' }}>
                              {cred.tipo} • {cred.estado}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                    <div>
                      <button className="btn-secondary" onClick={() => setSelectedCreditos([])} style={{ fontSize: '0.9rem', padding: '6px 12px' }}>
                        Restablecer / Seleccionar Todos
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* KPIs de Créditos Principales */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '20px' }}>
                <div className="glass-panel" style={{ padding: '20px', borderRadius: '12px', borderTop: '4px solid #3b82f6', textAlign: 'center' }}>
                  <div style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: '10px' }}>Operaciones Analizadas</div>
                  <div style={{ fontSize: '2rem', fontWeight: 'bold' }}>{kpisCreditos.totalOps} <span style={{fontSize: '1rem', color: 'var(--text-muted)'}}>/ {activeUniqueCreditos.length}</span></div>
                </div>
                <div className="glass-panel" style={{ padding: '20px', borderRadius: '12px', borderTop: '4px solid #14b8a6', textAlign: 'center' }}>
                  <div style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: '10px' }}>Total Esperado (Cap+Int)</div>
                  <div style={{ fontSize: '2rem', fontWeight: 'bold' }}>{formatCurrency(kpisCreditos.montoTotal)}</div>
                </div>
                <div className="glass-panel" style={{ padding: '20px', borderRadius: '12px', borderTop: '4px solid #f59e0b', textAlign: 'center' }}>
                  <div style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: '10px' }}>Saldo Pendiente Total</div>
                  <div style={{ fontSize: '2rem', fontWeight: 'bold' }}>
                    {formatCurrency(kpisCreditos.saldoPendiente)}
                  </div>
                </div>
                <div className="glass-panel" style={{ padding: '20px', borderRadius: '12px', borderTop: '4px solid #ef4444', textAlign: 'center' }}>
                  <div style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: '10px' }}>Monto en Mora</div>
                  <div style={{ fontSize: '2rem', fontWeight: 'bold', color: kpisCreditos.montoEnMora > 0 ? '#ef4444' : 'inherit' }}>
                    {formatCurrency(kpisCreditos.montoEnMora)}
                  </div>
                </div>
                {kpisCreditos.montoIncobrable > 0 && (
                  <div className="glass-panel" style={{ padding: '20px', borderRadius: '12px', borderTop: '4px solid #ff6b6b', textAlign: 'center' }}>
                    <div style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: '10px' }}>Monto Incobrable</div>
                    <div style={{ fontSize: '2rem', fontWeight: 'bold', color: '#ff6b6b' }}>
                      {formatCurrency(kpisCreditos.montoIncobrable)}
                    </div>
                  </div>
                )}
                <div className="glass-panel" style={{ padding: '20px', borderRadius: '12px', borderTop: `4px solid ${kpisCreditos.maxDiasMora > 0 ? '#ef4444' : '#10b981'}`, textAlign: 'center' }}>
                  <div style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: '10px' }}>Días en Mora (Máx)</div>
                  <div style={{ fontSize: '2rem', fontWeight: 'bold', color: kpisCreditos.maxDiasMora > 0 ? '#ef4444' : '#10b981' }}>
                    {kpisCreditos.maxDiasMora}
                  </div>
                </div>
              </div>

              {/* KPIs de Créditos Desglose */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '20px' }}>
                <div className="glass-panel" style={{ padding: '15px', borderRadius: '12px', borderLeft: '3px solid #10b981' }}>
                  <div style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', textTransform: 'uppercase' }}>Capital Adeudado</div>
                  <div style={{ fontSize: '1.4rem', fontWeight: 'bold', marginTop: '5px' }}>{formatCurrency(kpisCreditos.capitalAdeudado)}</div>
                </div>
                <div className="glass-panel" style={{ padding: '15px', borderRadius: '12px', borderLeft: '3px solid #f59e0b' }}>
                  <div style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', textTransform: 'uppercase' }}>Interés Común Adeudado</div>
                  <div style={{ fontSize: '1.4rem', fontWeight: 'bold', marginTop: '5px' }}>{formatCurrency(kpisCreditos.interesComunAdeudado)}</div>
                </div>
                <div className="glass-panel" style={{ padding: '15px', borderRadius: '12px', borderLeft: '3px solid #f97316' }}>
                  <div style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', textTransform: 'uppercase' }}>Interés Punitorio</div>
                  <div style={{ fontSize: '1.4rem', fontWeight: 'bold', marginTop: '5px', color: kpisCreditos.interesPunitorioAdeudado > 0 ? '#f97316' : 'inherit' }}>
                    {formatCurrency(kpisCreditos.interesPunitorioAdeudado)}
                  </div>
                </div>
                <div className="glass-panel" style={{ padding: '15px', borderRadius: '12px', borderLeft: '3px solid #8b5cf6' }}>
                  <div style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', textTransform: 'uppercase' }}>IVA Adeudado</div>
                  <div style={{ fontSize: '1.4rem', fontWeight: 'bold', marginTop: '5px' }}>{formatCurrency(kpisCreditos.ivaAdeudado)}</div>
                </div>
                <div className="glass-panel" style={{ padding: '15px', borderRadius: '12px', borderLeft: '3px solid #ec4899' }}>
                  <div style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', textTransform: 'uppercase' }}>Valor de Cuota (Suma)</div>
                  <div style={{ fontSize: '1.4rem', fontWeight: 'bold', marginTop: '5px', color: '#ec4899' }}>{formatCurrency(kpisCreditos.valorCuotaTotal)}</div>
                </div>
              </div>

              {/* Gráficos */}
              {kpisCreditos.totalCuotas > 0 && (
                <div className="glass-panel" style={{ padding: '24px', borderRadius: '12px' }}>
                  <h3 style={{ marginBottom: '20px', color: 'var(--text-secondary)' }}>Estado de Cuotas</h3>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '30px' }}>
                    
                    <div style={{ flex: '1 1 300px', height: '250px' }}>
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie 
                            data={chartDataEstadoCuotas} 
                            cx="50%" cy="50%" innerRadius={60} outerRadius={90} 
                            paddingAngle={5} dataKey="value"
                            label={({name, percent}) => `${name} ${(percent * 100).toFixed(0)}%`}
                          >
                            {chartDataEstadoCuotas.map((entry, index) => (
                              <Cell key={`cell-${index}`} fill={entry.fill} />
                            ))}
                          </Pie>
                          <Tooltip contentStyle={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-color)', borderRadius: '8px' }} />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>

                    <div style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: '15px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: '10px', borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ width: '12px', height: '12px', borderRadius: '50%', background: '#10b981' }}></span> Canceladas
                        </span>
                        <span style={{ fontWeight: 'bold' }}>{kpisCreditos.cuotasCanceladas} cuotas</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: '10px', borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ width: '12px', height: '12px', borderRadius: '50%', background: '#f59e0b' }}></span> Pendientes
                        </span>
                        <span style={{ fontWeight: 'bold' }}>{kpisCreditos.cuotasPendientes} cuotas</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: kpisCreditos.cuotasIncobrables > 0 ? '10px' : '0', borderBottom: kpisCreditos.cuotasIncobrables > 0 ? '1px solid rgba(255,255,255,0.1)' : 'none' }}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ width: '12px', height: '12px', borderRadius: '50%', background: '#ef4444' }}></span> En Mora
                        </span>
                        <span style={{ fontWeight: 'bold' }}>{kpisCreditos.cuotasEnMora} cuotas</span>
                      </div>
                      {kpisCreditos.cuotasIncobrables > 0 && (
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <span style={{ width: '12px', height: '12px', borderRadius: '50%', background: '#ff6b6b' }}></span> Incobrables
                          </span>
                          <span style={{ fontWeight: 'bold', color: '#ff6b6b' }}>{kpisCreditos.cuotasIncobrables} cuotas</span>
                        </div>
                      )}
                    </div>

                  </div>
                </div>
              )}

            </div>
          )}

          {/* TAB 3: CUENTA CORRIENTE */}
          {activeTab === 'cuenta_corriente' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', animation: 'fadeIn 0.3s' }}>
              <ClientCCModal 
                cuil={selectedCuil} 
                clientName={`${clientData.Apellido}, ${clientData.Nombre}`} 
                isModal={false} 
              />
            </div>
          )}

        </div>
      ) : null}
    </div>
  );
};

export default DashboardClientesPage;
