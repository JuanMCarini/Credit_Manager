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
