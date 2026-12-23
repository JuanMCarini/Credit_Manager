import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import axiosClient, { downloadFile } from '../api/axiosClient';
import FacturacionArcaFinanzasPage from './FacturacionArcaFinanzasPage';

vi.mock('../api/axiosClient', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
  },
  downloadFile: vi.fn(),
}));

const sampleTipos = [
  {
    codigo: 1,
    letra: 'A',
    titulo: 'FACTURA',
    nombre: 'Factura A',
    clase: 'Clase A (Responsable Inscripto / Monotributo)',
    discrimina_iva: true,
    requiere_cuit: true,
    es_nota_credito: false,
    es_nota_debito: false,
    es_fce: false,
  },
  {
    codigo: 3,
    letra: 'A',
    titulo: 'NOTA DE CRÉDITO',
    nombre: 'Nota de Crédito A',
    clase: 'Clase A (Responsable Inscripto / Monotributo)',
    discrimina_iva: true,
    requiere_cuit: true,
    es_nota_credito: true,
    es_nota_debito: false,
    es_fce: false,
  },
  {
    codigo: 6,
    letra: 'B',
    titulo: 'FACTURA',
    nombre: 'Factura B',
    clase: 'Clase B (Consumidor Final / Exento / No Alcanzado)',
    discrimina_iva: false,
    requiere_cuit: false,
    es_nota_credito: false,
    es_nota_debito: false,
    es_fce: false,
  },
  {
    codigo: 8,
    letra: 'B',
    titulo: 'NOTA DE CRÉDITO',
    nombre: 'Nota de Crédito B',
    clase: 'Clase B (Consumidor Final / Exento / No Alcanzado)',
    discrimina_iva: false,
    requiere_cuit: false,
    es_nota_credito: true,
    es_nota_debito: false,
    es_fce: false,
  },
];

describe('FacturacionArcaFinanzasPage automatic ARCA rules and manual override', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/v1/facturacion/tipos-comprobante') {
        return Promise.resolve({ data: sampleTipos });
      }
      if (url === '/api/v1/facturacion/receptores') {
        return Promise.resolve({ data: { receptores: [], provincias: [] } });
      }
      if (url === '/api/v1/system/arca/status') {
        return Promise.resolve({
          data: {
            environment: 'produccion',
            punto_venta_default: 4,
            condicion_iva_emisor: 'RESPONSABLE_INSCRIPTO',
            condicion_iva_emisor_label: 'IVA Responsable Inscripto',
          },
        });
      }
      if (url === '/api/v1/facturacion/emitidas') {
        return Promise.resolve({
          data: {
            items: [],
            kpis: {
              total_facturado_neto: 0,
              total_iva_debito: 0,
              total_notas_credito: 0,
              cantidad_comprobantes: 0,
            },
          },
        });
      }
      if (url === '/api/v1/facturacion/consultar-cuit/20123456786') {
        return Promise.resolve({
          data: {
            cuit: '20123456786',
            razon_social: 'CARINI JUAN MARTIN',
            condicion_iva: 'Monotributista',
            estado_clave: 'ACTIVO',
            domicilio_fiscal: 'D ORBIGNY 312',
            localidad: 'BAHIA BLANCA',
            provincia: 'BUENOS AIRES',
          },
        });
      }
      if (url === '/api/v1/facturacion/consultar-cuit/30717558142') {
        return Promise.resolve({
          data: {
            cuit: '30717558142',
            razon_social: 'ENTIDAD EXENTA SA',
            condicion_iva: 'IVA Exento',
            estado_clave: 'ACTIVO',
          },
        });
      }
      return Promise.resolve({ data: {} });
    });
  });

  const openModal = async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <FacturacionArcaFinanzasPage />
      </MemoryRouter>
    );
    const btn = await screen.findByRole('button', { name: /Emitir Comprobante ARCA/i });
    await user.click(btn);
    return user;
  };

  it('renders Datos del Receptor before Datos del Comprobante inside the modal', async () => {
    await openModal();

    const receptorHeading = await screen.findByRole('heading', { name: /Datos del Receptor/i });
    const comprobanteSelect = screen.getByLabelText(/Tipo de Comprobante ARCA/i);

    const rel = receptorHeading.compareDocumentPosition(comprobanteSelect);
    expect(rel & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('auto-queries Padron ARCA on valid 11-digit CUIT and selects Factura A for Monotributista or Factura B for IVA Exento', async () => {
    await openModal();

    const cuitInput = screen.getByLabelText(/Nro\. Documento/i);
    fireEvent.change(cuitInput, { target: { value: '30717558142' } });

    await waitFor(
      () => {
        expect(axiosClient.get).toHaveBeenCalledWith('/api/v1/facturacion/consultar-cuit/30717558142');
      },
      { timeout: 2000 }
    );

    const tipoSelect = screen.getByLabelText(/Tipo de Comprobante ARCA/i);
    const condSelect = screen.getByLabelText(/Condición frente al IVA/i);

    await waitFor(() => {
      expect(condSelect.value).toBe('IVA Exento');
      expect(tipoSelect.value).toBe('6');
    });

    fireEvent.change(cuitInput, { target: { value: '20123456786' } });

    await waitFor(
      () => {
        expect(axiosClient.get).toHaveBeenCalledWith('/api/v1/facturacion/consultar-cuit/20123456786');
      },
      { timeout: 2000 }
    );

    await waitFor(() => {
      expect(condSelect.value).toBe('Monotributista');
      expect(tipoSelect.value).toBe('1');
    });
  });

  it('allows manual override from Factura A + Monotributista to Factura B while adjusting IVA condition and preserving unit price', async () => {
    await openModal();

    const cuitInput = screen.getByLabelText(/Nro\. Documento/i);
    fireEvent.change(cuitInput, { target: { value: '20123456786' } });

    const tipoSelect = screen.getByLabelText(/Tipo de Comprobante ARCA/i);
    const condSelect = screen.getByLabelText(/Condición frente al IVA/i);

    await waitFor(() => {
      expect(condSelect.value).toBe('Monotributista');
      expect(tipoSelect.value).toBe('1');
    });

    const priceInput = screen.getAllByPlaceholderText('$ 0,00')[0];
    fireEvent.focus(priceInput);
    fireEvent.change(priceInput, { target: { value: '1000' } });
    fireEvent.blur(priceInput);

    expect(priceInput.value).toMatch(/1\.000,00/);

    // Manual override: switch to Factura B (6)
    fireEvent.change(tipoSelect, { target: { value: '6' } });

    expect(tipoSelect.value).toBe('6');
    expect(condSelect.value).toBe('Consumidor Final');
    expect(screen.getByRole('status')).toHaveTextContent(/Consumidor Final/i);
    expect(priceInput.value).toMatch(/1\.000,00/);
  });

  it('automatically switches back to Factura A when user manually changes Condicion IVA to Monotributista', async () => {
    await openModal();

    const tipoSelect = screen.getByLabelText(/Tipo de Comprobante ARCA/i);
    const condSelect = screen.getByLabelText(/Condición frente al IVA/i);

    fireEvent.change(tipoSelect, { target: { value: '6' } });
    expect(tipoSelect.value).toBe('6');
    expect(condSelect.value).toBe('Consumidor Final');

    fireEvent.change(condSelect, { target: { value: 'Monotributista' } });
    expect(condSelect.value).toBe('Monotributista');
    expect(tipoSelect.value).toBe('1');
  });

  it('displays green online pill when ARCA is online, red offline pill and disables emission when ARCA is down, and recovers on refresh', async () => {
    let isOnline = false;
    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/v1/facturacion/tipos-comprobante') {
        return Promise.resolve({ data: sampleTipos });
      }
      if (url === '/api/v1/facturacion/receptores') {
        return Promise.resolve({ data: { receptores: [], provincias: [] } });
      }
      if (url === '/api/v1/system/arca/status') {
        return Promise.resolve({
          data: {
            environment: 'produccion',
            punto_venta_default: 4,
            condicion_iva_emisor: 'RESPONSABLE_INSCRIPTO',
            arca_online: isOnline,
            arca_estado_conexion: isOnline ? 'ONLINE' : 'OFFLINE',
            arca_detalle_conexion: isOnline
              ? 'Servidores ARCA operativos'
              : 'Timeout conectando con WSFEv1',
          },
        });
      }
      if (url === '/api/v1/facturacion/emitidas') {
        return Promise.resolve({
          data: {
            items: [],
            kpis: {
              total_facturado_neto: 0,
              total_iva_debito: 0,
              total_notas_credito: 0,
              cantidad_comprobantes: 0,
            },
          },
        });
      }
      return Promise.resolve({ data: {} });
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <FacturacionArcaFinanzasPage />
      </MemoryRouter>
    );

    const pill = await screen.findByTestId('arca-online-status-pill');
    await waitFor(() => {
      expect(pill).toHaveTextContent(/ARCA Caído · Producción/i);
    });
    expect(screen.getByRole('alert')).toHaveTextContent(/ARCA no se encuentra disponible/i);

    const emitBtn = screen.getByRole('button', { name: /Emitir Comprobante ARCA/i });
    expect(emitBtn).toBeDisabled();

    // Simulate ARCA coming back online and user clicking refresh
    isOnline = true;
    const refreshBtn = screen.getByRole('button', { name: /Actualizar estado de conexión ARCA/i });
    await user.click(refreshBtn);

    await waitFor(() => {
      expect(pill).toHaveTextContent(/ARCA En Línea · Producción/i);
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(emitBtn).toBeEnabled();
  });
});

describe('FacturacionArcaFinanzasPage Contabilium CSV export modal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    downloadFile.mockResolvedValue();
    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/v1/facturacion/tipos-comprobante') {
        return Promise.resolve({ data: sampleTipos });
      }
      if (url === '/api/v1/facturacion/receptores') {
        return Promise.resolve({ data: { receptores: [], provincias: [] } });
      }
      if (url === '/api/v1/system/arca/status') {
        return Promise.resolve({
          data: {
            environment: 'produccion',
            punto_venta_default: 4,
            condicion_iva_emisor: 'RESPONSABLE_INSCRIPTO',
            arca_online: true,
            arca_estado_conexion: 'ONLINE',
            contabilium_cuenta_contable_default: '4.1.2.05',
            contabilium_forma_pago_default: 'Transferencia',
          },
        });
      }
      if (url === '/api/v1/facturacion/emitidas') {
        return Promise.resolve({
          data: {
            items: [],
            kpis: {
              total_facturado_neto: 0,
              total_iva_debito: 0,
              total_notas_credito: 0,
              cantidad_comprobantes: 0,
            },
          },
        });
      }
      return Promise.resolve({ data: {} });
    });
  });

  it('shows Descargar CSV (Contabilium) next to Libro IVA Ventas and ZIP, preloads defaults, allows manual editing, and forwards exact params', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <MemoryRouter>
        <FacturacionArcaFinanzasPage />
      </MemoryRouter>
    );

    const libroBtn = await screen.findByRole('button', { name: /Libro IVA Ventas/i });
    const zipBtn = screen.getByRole('button', { name: /Descargar PDFs \(ZIP\)/i });
    const csvBtn = screen.getByRole('button', { name: /Descargar CSV \(Contabilium\)/i });

    expect(libroBtn).toBeInTheDocument();
    expect(zipBtn).toBeInTheDocument();
    expect(csvBtn).toBeInTheDocument();

    // Set specific active date range
    const dateInputs = container.querySelectorAll('input[type="date"]');
    fireEvent.change(dateInputs[0], { target: { value: '2026-12-01' } });
    fireEvent.change(dateInputs[1], { target: { value: '2026-12-18' } });

    await waitFor(() => {
      expect(axiosClient.get).toHaveBeenCalledWith(
        '/api/v1/system/arca/status',
        expect.anything()
      );
    });

    await user.click(csvBtn);

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/Exportar CSV para Contabilium/i);

    const cuentaInput = screen.getByLabelText(/Código Cuenta Contable/i);
    const formaPagoInput = screen.getByLabelText(/Forma de Pago/i);

    expect(cuentaInput.value).toBe('4.1.2.05');
    expect(formaPagoInput.value).toBe('Transferencia');

    await user.clear(cuentaInput);
    await user.type(cuentaInput, '1.1.2.99');
    await user.clear(formaPagoInput);
    await user.type(formaPagoInput, 'Deposito');

    const confirmBtn = screen.getByRole('button', { name: /Confirmar y Descargar CSV/i });
    await user.click(confirmBtn);

    await waitFor(() => {
      expect(downloadFile).toHaveBeenCalledWith(
        '/api/v1/facturacion/contabilium-csv',
        {
          fecha_desde: '2026-12-01',
          fecha_hasta: '2026-12-18',
          codigo_cuenta_contable: '1.1.2.99',
          forma_pago: 'Deposito',
        },
        'facturas_contabilium.csv'
      );
    });

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('keeps the modal open and displays an inline error when downloadFile rejects', async () => {
    downloadFile.mockRejectedValueOnce(new Error('Error de red al exportar CSV'));

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <FacturacionArcaFinanzasPage />
      </MemoryRouter>
    );

    const csvBtn = await screen.findByRole('button', { name: /Descargar CSV \(Contabilium\)/i });
    await user.click(csvBtn);

    const confirmBtn = await screen.findByRole('button', { name: /Confirmar y Descargar CSV/i });
    await user.click(confirmBtn);

    const alertEl = await screen.findByRole('alert');
    expect(alertEl).toHaveTextContent(/Error de red al exportar CSV/i);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(confirmBtn).toBeEnabled();
  });
});

describe('FacturacionArcaFinanzasPage exact NC preload (M3)', () => {
  const extendedTipos = [
    ...sampleTipos,
    {
      codigo: 11,
      letra: 'C',
      titulo: 'FACTURA',
      nombre: 'Factura C',
      clase: 'Clase C',
      discrimina_iva: false,
      requiere_cuit: false,
      es_nota_credito: false,
      es_nota_debito: false,
      es_fce: false,
    },
    {
      codigo: 13,
      letra: 'C',
      titulo: 'NOTA DE CRÉDITO',
      nombre: 'Nota de Crédito C',
      clase: 'Clase C',
      discrimina_iva: false,
      requiere_cuit: false,
      es_nota_credito: true,
      es_nota_debito: false,
      es_fce: false,
    },
    {
      codigo: 51,
      letra: 'M',
      titulo: 'FACTURA',
      nombre: 'Factura M',
      clase: 'Clase M',
      discrimina_iva: true,
      requiere_cuit: true,
      es_nota_credito: false,
      es_nota_debito: false,
      es_fce: false,
    },
    {
      codigo: 53,
      letra: 'M',
      titulo: 'NOTA DE CRÉDITO',
      nombre: 'Nota de Crédito M',
      clase: 'Clase M',
      discrimina_iva: true,
      requiere_cuit: true,
      es_nota_credito: true,
      es_nota_debito: false,
      es_fce: false,
    },
  ];

  const setupEmitidasAndRender = async (facturaList) => {
    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/v1/facturacion/tipos-comprobante') {
        return Promise.resolve({ data: extendedTipos });
      }
      if (url === '/api/v1/facturacion/receptores') {
        return Promise.resolve({ data: { receptores: [], provincias: [] } });
      }
      if (url === '/api/v1/system/arca/status') {
        return Promise.resolve({
          data: {
            environment: 'mock',
            punto_venta_default: 3,
            condicion_iva_emisor: 'RESPONSABLE_INSCRIPTO',
            arca_online: true,
          },
        });
      }
      if (url === '/api/v1/facturacion/emitidas') {
        return Promise.resolve({
          data: {
            items: facturaList,
            kpis: {
              total_facturado_neto: 0,
              total_iva_debito: 0,
              total_notas_credito: 0,
              cantidad_comprobantes: facturaList.length,
            },
          },
        });
      }
      return Promise.resolve({ data: {} });
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <FacturacionArcaFinanzasPage />
      </MemoryRouter>
    );

    const ncButtons = await screen.findAllByTitle(/Emitir Nota de Crédito/i);
    return { user, ncButtons };
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  const parseCurrencyText = (str) => {
    const cleaned = String(str)
      .replace(/\s+/g, '')
      .replace('$', '')
      .replace(/\./g, '')
      .replace(',', '.');
    return Number(cleaned);
  };

  it('preloads Factura B (100% cobranza) with separated NO_GRAVADO + gross 21% line, domicilio_receptor, CbtesAsoc, and exact total', async () => {
    const facturaB = {
      id: 501,
      origen: 'COBRANZA',
      punto_venta: 3,
      tipo_comprobante: 6,
      tipo_comprobante_nombre: 'Factura B',
      letra: 'B',
      es_nota_credito: false,
      nro_comprobante: 6446,
      comprobante_formateado: '0003-00006446',
      fecha_emision: '2026-12-12',
      tipo_doc_receptor: 'DNI',
      cuit_cliente: '17129477',
      razon_social_receptor: 'LATORRE VIVIANA',
      domicilio_receptor: 'Av. Fontana 450, Rawson',
      condicion_iva_receptor: 'Consumidor Final',
      provincia_id: '',
      importe_no_gravado: 84568.11,
      importe_exento: 0,
      neto_gravado_0: 0,
      neto_gravado_21: 35755.73,
      iva_21: 7508.7,
      neto_gravado_105: 0,
      iva_105: 0,
      neto_gravado_27: 0,
      iva_27: 0,
      percepcion_iva: 0,
      percepcion_iibb: 0,
      otros_impuestos: 0,
      neto_gravado: 35755.73,
      iva_total: 7508.7,
      importe_total: 127832.54,
      saldo_pendiente_nc: 127832.54,
    };

    const { user, ncButtons } = await setupEmitidasAndRender([facturaB]);
    await user.click(ncButtons[0]);

    expect(screen.getByLabelText(/Tipo de Comprobante ARCA/i).value).toBe('8');
    expect(screen.getByPlaceholderText(/Calle, número, localidad/i).value).toBe(
      'Av. Fontana 450, Rawson'
    );
    expect(screen.getByPlaceholderText(/Ej: Factura A 0001-00000125/i).value).toBe(
      'Factura B 0003-00006446'
    );

    const descInputs = screen.getAllByPlaceholderText(/Descripción del servicio o concepto/i);
    const priceInputs = screen.getAllByPlaceholderText('$ 0,00');
    expect(descInputs).toHaveLength(2);
    expect(descInputs[0].value).toMatch(/Capital \/ No Gravado/i);
    expect(descInputs[1].value).toMatch(/Gravados IVA 21%/i);

    // Line 1 = 84568.11 (NO_GRAVADO); Line 2 = 35755.73 + 7508.70 = 43264.43 (gross 21%)
    expect(parseCurrencyText(priceInputs[0].value)).toBeCloseTo(84568.11, 2);
    expect(parseCurrencyText(priceInputs[1].value)).toBeCloseTo(43264.43, 2);

    const totalEl = screen.getByText(/TOTAL A AUTORIZAR/i).parentElement;
    expect(parseCurrencyText(totalEl.textContent.replace(/TOTAL A AUTORIZAR/i, ''))).toBeCloseTo(
      127832.54,
      2
    );
  });

  it('preloads partial Factura A with net prices across buckets + cent reconciliation matching saldo_pendiente_nc', async () => {
    // Total = 100 (no grav) + 50 (exento) + 200 (neto 21) + 42 (iva 21) + 100 (neto 10.5) + 10.50 (iva 10.5) + 10 (perc iibb) = 512.50
    // Partial saldo_pendiente_nc = 256.26 (50% + 1 cent rounding challenge)
    const facturaA = {
      id: 502,
      origen: 'FINANZAS',
      punto_venta: 1,
      tipo_comprobante: 1,
      tipo_comprobante_nombre: 'Factura A',
      letra: 'A',
      es_nota_credito: false,
      nro_comprobante: 100,
      comprobante_formateado: '0001-00000100',
      fecha_emision: '2026-12-10',
      tipo_doc_receptor: 'CUIT',
      cuit_cliente: '30711122233',
      razon_social_receptor: 'EMPRESA RI SA',
      domicilio_receptor: 'San Martín 500',
      condicion_iva_receptor: 'Responsable Inscripto',
      importe_no_gravado: 100.0,
      importe_exento: 50.0,
      neto_gravado_0: 0,
      neto_gravado_21: 200.0,
      iva_21: 42.0,
      neto_gravado_105: 100.0,
      iva_105: 10.5,
      neto_gravado_27: 0,
      iva_27: 0,
      percepcion_iva: 0,
      percepcion_iibb: 10.0,
      otros_impuestos: 0,
      neto_gravado: 300.0,
      iva_total: 52.5,
      importe_total: 512.5,
      saldo_pendiente_nc: 256.26,
      tiene_nc_parcial: true,
    };

    const { user, ncButtons } = await setupEmitidasAndRender([facturaA]);
    await user.click(ncButtons[0]);

    expect(screen.getByLabelText(/Tipo de Comprobante ARCA/i).value).toBe('3');
    const descInputs = screen.getAllByPlaceholderText(/Descripción del servicio o concepto/i);
    expect(descInputs).toHaveLength(4);

    // Total A Autorizar must match saldo_pendiente_nc (256.26) to the exact cent
    const totalEl = screen.getByText(/TOTAL A AUTORIZAR/i).parentElement;
    expect(parseCurrencyText(totalEl.textContent.replace(/TOTAL A AUTORIZAR/i, ''))).toBeCloseTo(
      256.26,
      2
    );
  });

  it('preloads Factura C as NC C (EXENTO) and Factura M single-line unreachable cent <= saldoTotal without overshoot', async () => {
    const facturaC = {
      id: 503,
      origen: 'FINANZAS',
      punto_venta: 2,
      tipo_comprobante: 11,
      tipo_comprobante_nombre: 'Factura C',
      letra: 'C',
      es_nota_credito: false,
      nro_comprobante: 22,
      comprobante_formateado: '0002-00000022',
      fecha_emision: '2026-12-11',
      tipo_doc_receptor: 'CUIT',
      cuit_cliente: '20123456786',
      razon_social_receptor: 'MONO TEST',
      domicilio_receptor: 'Mitre 10',
      condicion_iva_receptor: 'Monotributista',
      importe_no_gravado: 0,
      importe_exento: 1500.0,
      neto_gravado_0: 0,
      neto_gravado_21: 0,
      iva_21: 0,
      neto_gravado_105: 0,
      iva_105: 0,
      neto_gravado_27: 0,
      iva_27: 0,
      percepcion_iva: 0,
      percepcion_iibb: 0,
      otros_impuestos: 0,
      neto_gravado: 0,
      iva_total: 0,
      importe_total: 1500.0,
      saldo_pendiente_nc: 750.0,
      tiene_nc_parcial: true,
    };

    // Factura M single 21% line: total 10.08, partial saldo_pendiente_nc = 5.04
    // (unreachable under Math.round(neto * 0.21 * 100)/100: 4.16 -> 5.03, 4.17 -> 5.05)
    const facturaM = {
      id: 504,
      origen: 'FINANZAS',
      punto_venta: 1,
      tipo_comprobante: 51,
      tipo_comprobante_nombre: 'Factura M',
      letra: 'M',
      es_nota_credito: false,
      nro_comprobante: 9,
      comprobante_formateado: '0001-00000009',
      fecha_emision: '2026-12-11',
      tipo_doc_receptor: 'CUIT',
      cuit_cliente: '30711122233',
      razon_social_receptor: 'EMPRESA M SA',
      domicilio_receptor: 'Belgrano 20',
      condicion_iva_receptor: 'Responsable Inscripto',
      importe_no_gravado: 0,
      importe_exento: 0,
      neto_gravado_0: 0,
      neto_gravado_21: 8.33,
      iva_21: 1.75,
      neto_gravado_105: 0,
      iva_105: 0,
      neto_gravado_27: 0,
      iva_27: 0,
      percepcion_iva: 0,
      percepcion_iibb: 0,
      otros_impuestos: 0,
      neto_gravado: 8.33,
      iva_total: 1.75,
      importe_total: 10.08,
      saldo_pendiente_nc: 5.04,
      tiene_nc_parcial: true,
    };

    const { user, ncButtons } = await setupEmitidasAndRender([facturaC, facturaM]);

    // 1. Factura C -> NC C (13) with 750.00
    await user.click(ncButtons[0]);
    expect(screen.getByLabelText(/Tipo de Comprobante ARCA/i).value).toBe('13');
    let totalEl = screen.getByText(/TOTAL A AUTORIZAR/i).parentElement;
    expect(parseCurrencyText(totalEl.textContent.replace(/TOTAL A AUTORIZAR/i, ''))).toBeCloseTo(
      750.0,
      2
    );
    await user.click(screen.getByRole('button', { name: /^Cancelar$/i }));

    // 2. Factura M -> NC M (53) must pick <= 5.04 (5.03), never overshooting 5.04
    const updatedNcBtns = await screen.findAllByTitle(/Emitir Nota de Crédito/i);
    await user.click(updatedNcBtns[1]);
    expect(screen.getByLabelText(/Tipo de Comprobante ARCA/i).value).toBe('53');
    totalEl = screen.getByText(/TOTAL A AUTORIZAR/i).parentElement;
    const totalM = parseCurrencyText(totalEl.textContent.replace(/TOTAL A AUTORIZAR/i, ''));
    expect(totalM).toBeLessThanOrEqual(5.04);
    expect(totalM).toBeCloseTo(5.03, 2);
  });
});
