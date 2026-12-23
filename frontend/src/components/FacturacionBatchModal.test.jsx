import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import * as XLSX from 'xlsx';
import FacturacionBatchModal from './FacturacionBatchModal';
import axiosClient from '../api/axiosClient';
import { useAuthStore } from '../store/useAuthStore';
import { useFacturacionLoteStore } from '../store/useFacturacionLoteStore';

vi.mock('xlsx', () => ({
  utils: {
    json_to_sheet: vi.fn(() => ({})),
    book_new: vi.fn(() => ({})),
    book_append_sheet: vi.fn(),
  },
  writeFile: vi.fn(),
}));

describe('FacturacionBatchModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    useFacturacionLoteStore.getState().resetAll();
    useAuthStore.setState({
      user: {
        id: 1,
        nombre_completo: 'Admin Principal',
        rol: { nombre: 'Administrador' },
        es_externo: false,
      },
      token: 'test-token',
    });
  });

  it('renders nothing when modal is closed', () => {
    const { container } = render(<FacturacionBatchModal />);
    expect(container.firstChild).toBeNull();
  });

  it('renders safe loading state when isLocked is true and lote is null', () => {
    useFacturacionLoteStore.setState({
      isLocked: true,
      activo: false,
      lote: null,
      summaryLote: null,
    });

    render(<FacturacionBatchModal />);

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(
      screen.getByText(/Sincronizando estado de facturación en curso/i)
    ).toBeInTheDocument();
  });

  it('blocks Escape key in capture phase and ignores backdrop click', () => {
    useFacturacionLoteStore.setState({
      isLocked: true,
      activo: true,
      lote: {
        id: 10,
        estado: 'PROCESANDO',
        es_externo: false,
        environment: 'produccion',
        total_items: 100,
        procesadas: 40,
        emitidas_count: 40,
        fallidas_count: 0,
        porcentaje: 40,
        iniciado_por_nombre: 'Admin Principal',
        puede_cancelar: false,
      },
    });

    render(<FacturacionBatchModal />);

    const overlay = screen.getByTestId('facturacion-batch-overlay');
    fireEvent.click(overlay);
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    const escEvent = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    const preventSpy = vi.spyOn(escEvent, 'preventDefault');
    window.dispatchEvent(escEvent);

    expect(preventSpy).toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('shows progress bar, exact counter, environment pill, and initiator to internal users', () => {
    useFacturacionLoteStore.setState({
      isLocked: true,
      activo: true,
      lote: {
        id: 42,
        estado: 'PROCESANDO',
        es_externo: false,
        environment: 'produccion',
        total_items: 3200,
        procesadas: 1240,
        emitidas_count: 1238,
        fallidas_count: 2,
        porcentaje: 38,
        iniciado_por_usuario_id: 1,
        iniciado_por_nombre: 'Admin Principal',
        puede_cancelar: true,
        cancelacion_solicitada: false,
      },
    });

    render(<FacturacionBatchModal />);

    expect(screen.getByTestId('batch-env-pill')).toHaveTextContent('Producción');
    expect(screen.getByText(/Iniciado por:/i)).toHaveTextContent('Admin Principal');
    const progressBar = screen.getByRole('progressbar');
    expect(progressBar).toHaveAttribute('aria-valuenow', '38');
    expect(screen.getByTestId('batch-progress-text')).toHaveTextContent(
      /1\.240 \/ 3\.200 facturas - 38%/
    );
    expect(screen.getByText(/Emitidas: 1\.238/i)).toBeInTheDocument();
    expect(screen.getByText(/Fallidas: 2/i)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Cancelar Facturación/i })
    ).toBeInTheDocument();
  });

  it.each([
    { rolNombre: 'Comercializador', label: 'Comercializador' },
    { rolNombre: 'Analista Externo', label: 'Analista Externo' },
    { rolNombre: 'Gerente Externo', label: 'Gerente Externo' },
  ])(
    'shows ONLY generic notice without counts, percentages, names, or cancel button to external role $label',
    ({ rolNombre }) => {
      useAuthStore.setState({
        user: {
          id: 99,
          nombre_completo: 'Socio Externo',
          rol: { nombre: rolNombre },
          es_externo: true,
        },
      });

      useFacturacionLoteStore.setState({
        isLocked: true,
        activo: true,
        lote: {
          id: 42,
          estado: 'PROCESANDO',
          es_externo: true,
          total_items: 3200,
          procesadas: 1240,
          porcentaje: 38,
          iniciado_por_nombre: 'Admin Principal',
          puede_cancelar: false,
        },
      });

      render(<FacturacionBatchModal />);

      expect(screen.getByText(/Proceso de Facturación en Curso/i)).toBeInTheDocument();
      expect(
        screen.getByText(/temporalmente bloqueada hasta que el proceso finalice/i)
      ).toBeInTheDocument();
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
      expect(screen.queryByText(/3\.200/)).not.toBeInTheDocument();
      expect(screen.queryByText(/38%/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Admin Principal/)).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /Cancelar Facturación/i })
      ).not.toBeInTheDocument();
    }
  );

  it.each([
    { env: 'mock', expectedLabel: 'Mock' },
    { env: 'homologacion', expectedLabel: 'Homologación' },
    { env: 'produccion', expectedLabel: 'Producción' },
  ])(
    'renders environment pill $expectedLabel and allows non-initiator internal user to view progress without cancel button',
    ({ env, expectedLabel }) => {
      useAuthStore.setState({
        user: {
          id: 12,
          nombre_completo: 'Operador Interno',
          rol: { nombre: 'Operador de Cobranzas' },
          es_externo: false,
        },
      });

      useFacturacionLoteStore.setState({
        isLocked: true,
        activo: true,
        lote: {
          id: 50,
          estado: 'PROCESANDO',
          es_externo: false,
          environment: env,
          total_items: 150,
          procesadas: 75,
          emitidas_count: 74,
          fallidas_count: 1,
          porcentaje: 50,
          iniciado_por_usuario_id: 1,
          iniciado_por_nombre: 'Laura Finanzas',
          puede_cancelar: false,
        },
      });

      render(<FacturacionBatchModal />);

      expect(screen.getByTestId('batch-env-pill')).toHaveTextContent(expectedLabel);
      expect(screen.getByText(/Iniciado por:/i)).toHaveTextContent('Laura Finanzas');
      expect(screen.getByTestId('batch-progress-text')).toHaveTextContent(
        /75 \/ 150 facturas - 50%/
      );
      expect(
        screen.queryByRole('button', { name: /Cancelar Facturación/i })
      ).not.toBeInTheDocument();
    }
  );

  it('handles inline cancel confirmation and hides cancel button when puede_cancelar is false', async () => {
    const user = userEvent.setup();
    useFacturacionLoteStore.setState({
      isLocked: true,
      activo: true,
      lote: {
        id: 55,
        estado: 'PROCESANDO',
        es_externo: false,
        environment: 'homologacion',
        total_items: 100,
        procesadas: 20,
        emitidas_count: 20,
        fallidas_count: 0,
        porcentaje: 20,
        iniciado_por_nombre: 'Admin Principal',
        puede_cancelar: false,
      },
    });

    const { rerender } = render(<FacturacionBatchModal />);
    expect(
      screen.queryByRole('button', { name: /Cancelar Facturación/i })
    ).not.toBeInTheDocument();

    useFacturacionLoteStore.setState({
      lote: {
        ...useFacturacionLoteStore.getState().lote,
        puede_cancelar: true,
      },
    });
    rerender(<FacturacionBatchModal />);

    await user.click(screen.getByRole('button', { name: /Cancelar Facturación/i }));
    expect(screen.getByTestId('cancel-inline-confirmation')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Volver/i }));
    expect(
      screen.queryByTestId('cancel-inline-confirmation')
    ).not.toBeInTheDocument();

    const postSpy = vi.spyOn(axiosClient, 'post').mockResolvedValueOnce({
      data: {
        ...useFacturacionLoteStore.getState().lote,
        cancelacion_solicitada: true,
      },
    });

    await user.click(screen.getByRole('button', { name: /Cancelar Facturación/i }));
    await user.click(screen.getByRole('button', { name: /Confirmar Cancelación/i }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/api/v1/facturacion/lotes/55/cancelar'
      );
    });
    expect(screen.getByRole('button', { name: /Cancelando lote/i })).toBeDisabled();
    postSpy.mockRestore();
  });

  it('renders summary view with abort reason, scrollable errors, Excel/CSV export, and Cerrar refresh', async () => {
    const user = userEvent.setup();
    const createObjectURLSpy = vi.fn(() => 'blob:csv-errors');
    const revokeObjectURLSpy = vi.fn();
    window.URL.createObjectURL = createObjectURLSpy;
    window.URL.revokeObjectURL = revokeObjectURLSpy;
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    useFacturacionLoteStore.setState({
      isLocked: false,
      activo: false,
      lote: null,
      summaryLote: {
        id: 77,
        estado: 'ABORTADO_ARCA',
        environment: 'produccion',
        iniciado_por_nombre: 'Admin Principal',
        emitidas_count: 15,
        fallidas_count: 2,
        canceladas_pendientes_count: 83,
        lote_abortado: true,
        motivo_aborto: 'WSFEv1 inaccesible: certificado expirado',
        errores: [
          { cobranza_id: 1001, error: 'CUIT inválido' },
          { cobranza_id: 1002, error: 'WSFEv1 inaccesible' },
        ],
      },
    });

    render(<FacturacionBatchModal />);

    expect(
      screen.getByText(/Facturación Detenida por Error de ARCA/i)
    ).toBeInTheDocument();
    expect(screen.getByTestId('summary-emitidas-count')).toHaveTextContent('15');
    expect(screen.getByTestId('summary-fallidas-count')).toHaveTextContent('2');
    expect(screen.getByTestId('summary-canceladas-count')).toHaveTextContent('83');
    expect(screen.getByRole('alert')).toHaveTextContent(
      /WSFEv1 inaccesible: certificado expirado/i
    );

    const errList = screen.getByTestId('batch-errors-list');
    expect(errList).toHaveStyle({ maxHeight: '240px', overflowY: 'auto' });
    expect(errList).toHaveTextContent('Cobranza #1001: CUIT inválido');

    await user.click(
      screen.getByRole('button', { name: /Exportar Errores \(Excel\)/i })
    );
    expect(XLSX.utils.json_to_sheet).toHaveBeenCalledWith([
      { 'ID Cobranza': 1001, Error: 'CUIT inválido' },
      { 'ID Cobranza': 1002, Error: 'WSFEv1 inaccesible' },
    ]);
    expect(XLSX.writeFile).toHaveBeenCalledWith(
      expect.anything(),
      'errores_facturacion_lote_77.xlsx'
    );

    await user.click(
      screen.getByRole('button', { name: /Exportar Errores \(CSV\)/i })
    );
    expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);

    const seqBefore = useFacturacionLoteStore.getState().lastCompletedSeq;
    await user.click(screen.getByRole('button', { name: /Cerrar/i }));

    expect(useFacturacionLoteStore.getState().summaryLote).toBeNull();
    expect(useFacturacionLoteStore.getState().lastCompletedSeq).toBe(seqBefore + 1);

    clickSpy.mockRestore();
  });

  it('triggers global lock on 423 response via axiosClient interceptor without 401 logout, and resets store on login/logout', async () => {
    const origAdapter = axiosClient.defaults.adapter;
    localStorage.setItem('token', 'valid-token');
    const getSpy = vi.spyOn(axiosClient, 'get').mockResolvedValueOnce({
      data: {
        activo: true,
        lote: {
          id: 91,
          estado: 'PROCESANDO',
          es_externo: false,
          environment: 'produccion',
          total_items: 50,
          procesadas: 10,
          emitidas_count: 10,
          fallidas_count: 0,
          porcentaje: 20,
          iniciado_por_nombre: 'Admin Principal',
          puede_cancelar: true,
        },
      },
    });

    axiosClient.defaults.adapter = async (config) => {
      const err = new Error('Locked');
      err.config = config;
      err.response = {
        status: 423,
        data: { detail: 'Operación bloqueada temporalmente' },
      };
      throw err;
    };

    try {
      await expect(axiosClient.post('/api/v1/clientes', {})).rejects.toThrow(
        /Operación bloqueada temporalmente/i
      );

      expect(useFacturacionLoteStore.getState().isLocked).toBe(true);
      await waitFor(() => {
        expect(getSpy).toHaveBeenCalledWith('/api/v1/facturacion/lotes/activo');
      });
      expect(localStorage.getItem('token')).toBe('valid-token');

      // Login/logout clears user-scoped session storage & store state
      sessionStorage.setItem('facturacion_initiated_lote_id_1', '91');
      useAuthStore.getState().logout();
      expect(useFacturacionLoteStore.getState().isLocked).toBe(false);
      expect(sessionStorage.getItem('facturacion_initiated_lote_id_1')).toBeNull();
    } finally {
      axiosClient.defaults.adapter = origAdapter;
      getSpy.mockRestore();
      localStorage.removeItem('token');
    }
  });

  it.each([
    {
      estado: 'COMPLETADO',
      expectedTitle: /Facturación Masiva Completada/i,
      emitidas: 120,
      fallidas: 0,
      canceladas: 0,
      errores: [],
      expectErrorList: false,
    },
    {
      estado: 'COMPLETADO_CON_ERRORES',
      expectedTitle: /Facturación Completada con Errores/i,
      emitidas: 95,
      fallidas: 5,
      canceladas: 0,
      errores: [{ cobranza_id: 301, error: 'DocNro inválido' }],
      expectErrorList: true,
    },
    {
      estado: 'CANCELADO',
      expectedTitle: /Facturación Masiva Cancelada/i,
      emitidas: 40,
      fallidas: 0,
      canceladas: 60,
      errores: [],
      expectErrorList: false,
    },
  ])(
    'renders $estado summary state with accurate counts and Cerrar dismissal',
    async ({ estado, expectedTitle, emitidas, fallidas, canceladas, errores, expectErrorList }) => {
      const user = userEvent.setup();
      useFacturacionLoteStore.setState({
        isLocked: false,
        activo: false,
        lote: null,
        summaryLote: {
          id: 88,
          estado,
          environment: 'mock',
          iniciado_por_nombre: 'Admin Principal',
          emitidas_count: emitidas,
          fallidas_count: fallidas,
          canceladas_pendientes_count: canceladas,
          lote_abortado: false,
          motivo_aborto: null,
          errores,
        },
      });

      render(<FacturacionBatchModal />);

      expect(screen.getByText(expectedTitle)).toBeInTheDocument();
      expect(screen.getByTestId('summary-emitidas-count')).toHaveTextContent(String(emitidas));
      expect(screen.getByTestId('summary-fallidas-count')).toHaveTextContent(String(fallidas));
      expect(screen.getByTestId('summary-canceladas-count')).toHaveTextContent(String(canceladas));

      if (expectErrorList) {
        expect(screen.getByTestId('batch-errors-list')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Exportar Errores \(Excel\)/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Exportar Errores \(CSV\)/i })).toBeInTheDocument();
      } else {
        expect(screen.queryByTestId('batch-errors-list')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Exportar Errores \(Excel\)/i })).not.toBeInTheDocument();
      }

      await user.click(screen.getByRole('button', { name: /Cerrar/i }));
      expect(useFacturacionLoteStore.getState().summaryLote).toBeNull();
    }
  );

  it('displays cancelError alert if cancel request fails', async () => {
    const user = userEvent.setup();
    useFacturacionLoteStore.setState({
      isLocked: true,
      activo: true,
      lote: {
        id: 66,
        estado: 'PROCESANDO',
        es_externo: false,
        environment: 'produccion',
        total_items: 20,
        procesadas: 5,
        emitidas_count: 5,
        fallidas_count: 0,
        porcentaje: 25,
        iniciado_por_nombre: 'Admin Principal',
        puede_cancelar: true,
      },
    });

    const postSpy = vi.spyOn(axiosClient, 'post').mockRejectedValueOnce({
      response: { data: { detail: 'No autorizado para cancelar' } },
      message: 'Forbidden',
    });

    render(<FacturacionBatchModal />);

    await user.click(screen.getByRole('button', { name: /Cancelar Facturación/i }));
    await user.click(screen.getByRole('button', { name: /Confirmar Cancelación/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('No autorizado para cancelar');
    });
    postSpy.mockRestore();
  });
});

describe('FacturacionBatchModal ANULACION_NC & store completion toast (M3)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    useFacturacionLoteStore.getState().resetAll();
    useAuthStore.setState({
      user: {
        id: 1,
        nombre_completo: 'Admin Principal',
        rol: { nombre: 'Administrador' },
        es_externo: false,
      },
      token: 'test-token',
    });
  });

  it('renders active ANULACION_NC view with comprobantes, NCs Emitidas, motivo, and Cancelar Anulación', async () => {
    const user = userEvent.setup();
    useFacturacionLoteStore.setState({
      isLocked: true,
      activo: true,
      lote: {
        id: 110,
        tipo_lote: 'ANULACION_NC',
        motivo: 'Error en proceso de cobranza',
        estado: 'PROCESANDO',
        es_externo: false,
        environment: 'homologacion',
        total_items: 40,
        procesadas: 12,
        emitidas_count: 12,
        fallidas_count: 0,
        porcentaje: 30,
        iniciado_por_nombre: 'Admin Principal',
        puede_cancelar: true,
      },
    });

    render(<FacturacionBatchModal />);

    expect(
      screen.getByText(/Anulación Masiva con Notas de Crédito en Curso/i)
    ).toBeInTheDocument();
    expect(screen.getByTestId('batch-progress-text')).toHaveTextContent(
      /12 \/ 40 comprobantes - 30%/i
    );
    expect(screen.getByText(/NCs Emitidas: 12/i)).toBeInTheDocument();
    expect(screen.getByText(/Motivo:/i)).toHaveTextContent(
      /Motivo:\s*Error en proceso de cobranza/i
    );

    const cancelBtn = screen.getByRole('button', { name: /Cancelar Anulación/i });
    await user.click(cancelBtn);
    expect(screen.getByTestId('cancel-inline-confirmation')).toHaveTextContent(
      /Notas de Crédito ya autorizadas en ARCA quedarán firmes/i
    );
  });

  it.each([
    {
      estado: 'COMPLETADO',
      expectedTitle: /Anulación Masiva Completada/i,
      emitidas: 25,
      fallidas: 0,
      canceladas: 0,
      motivoAborto: null,
    },
    {
      estado: 'COMPLETADO_CON_ERRORES',
      expectedTitle: /Anulación Completada con Errores/i,
      emitidas: 20,
      fallidas: 5,
      canceladas: 0,
      motivoAborto: null,
    },
    {
      estado: 'CANCELADO',
      expectedTitle: /Anulación Masiva Cancelada/i,
      emitidas: 10,
      fallidas: 0,
      canceladas: 15,
      motivoAborto: null,
    },
    {
      estado: 'ABORTADO_ARCA',
      expectedTitle: /Anulación Detenida por Error de ARCA/i,
      emitidas: 4,
      fallidas: 3,
      canceladas: 18,
      motivoAborto: '3 errores consecutivos de ARCA',
    },
  ])(
    'renders ANULACION_NC $estado summary title and NCs Emitidas metric',
    ({ estado, expectedTitle, emitidas, fallidas, canceladas, motivoAborto }) => {
      useFacturacionLoteStore.setState({
        isLocked: false,
        activo: false,
        lote: null,
        summaryLote: {
          id: 99,
          tipo_lote: 'ANULACION_NC',
          motivo: 'Corrección masiva',
          estado,
          environment: 'produccion',
          iniciado_por_nombre: 'Admin Principal',
          emitidas_count: emitidas,
          fallidas_count: fallidas,
          canceladas_pendientes_count: canceladas,
          lote_abortado: estado === 'ABORTADO_ARCA',
          motivo_aborto: motivoAborto,
          errores:
            fallidas > 0
              ? [
                  {
                    comprobante_original: '0001-00000125',
                    cobranza_id: 501,
                    error: 'Error ARCA 10016',
                  },
                ]
              : [],
        },
      });

      render(<FacturacionBatchModal />);

      expect(screen.getByText(expectedTitle)).toBeInTheDocument();
      expect(screen.getByText(/^NCs Emitidas$/i)).toBeInTheDocument();
      expect(screen.getByTestId('summary-emitidas-count')).toHaveTextContent(String(emitidas));
      expect(screen.getByTestId('summary-fallidas-count')).toHaveTextContent(String(fallidas));
      expect(screen.getByTestId('summary-canceladas-count')).toHaveTextContent(String(canceladas));
      expect(screen.getByText(/Corrección masiva/i)).toBeInTheDocument();
      if (motivoAborto) {
        expect(screen.getByRole('alert')).toHaveTextContent(motivoAborto);
      }
    }
  );

  it('displays Comprobante Original, Cobranza ID, Error and exports 3-column Excel/CSV for ANULACION_NC', async () => {
    const user = userEvent.setup();
    const createObjectUrlSpy = vi
      .spyOn(window.URL, 'createObjectURL')
      .mockReturnValue('blob:mock-nc-errors');
    const revokeObjectUrlSpy = vi
      .spyOn(window.URL, 'revokeObjectURL')
      .mockImplementation(() => {});
    const originalCreateElement = document.createElement.bind(document);
    let capturedLink = null;
    const createElementSpy = vi
      .spyOn(document, 'createElement')
      .mockImplementation((tagName) => {
        const el = originalCreateElement(tagName);
        if (tagName === 'a') {
          capturedLink = el;
          vi.spyOn(el, 'click').mockImplementation(() => {});
        }
        return el;
      });

    useFacturacionLoteStore.setState({
      isLocked: false,
      activo: false,
      lote: null,
      summaryLote: {
        id: 99,
        tipo_lote: 'ANULACION_NC',
        estado: 'COMPLETADO_CON_ERRORES',
        environment: 'mock',
        iniciado_por_nombre: 'Admin Principal',
        emitidas_count: 1,
        fallidas_count: 2,
        canceladas_pendientes_count: 0,
        errores: [
          {
            comprobante_original: '0001-00000125',
            cobranza_id: 501,
            error: 'Error ARCA 10016',
          },
          {
            comprobante_original: '0002-00000009',
            cobranza_id: null,
            error: 'Sin conexión',
          },
        ],
      },
    });

    render(<FacturacionBatchModal />);

    const errorList = screen.getByTestId('batch-errors-list');
    expect(errorList).toHaveTextContent(
      /Comprobante 0001-00000125 \(Cobranza #501\): Error ARCA 10016/i
    );
    expect(errorList).toHaveTextContent(
      /Comprobante 0002-00000009 \(Cobranza #-\): Sin conexión/i
    );

    await user.click(screen.getByRole('button', { name: /Exportar Errores \(Excel\)/i }));
    expect(XLSX.utils.json_to_sheet).toHaveBeenCalledWith([
      {
        'Comprobante Original': '0001-00000125',
        'ID Cobranza': 501,
        Error: 'Error ARCA 10016',
      },
      {
        'Comprobante Original': '0002-00000009',
        'ID Cobranza': '-',
        Error: 'Sin conexión',
      },
    ]);
    expect(XLSX.writeFile).toHaveBeenCalledWith(
      expect.anything(),
      'errores_anulacion_lote_99.xlsx'
    );

    await user.click(screen.getByRole('button', { name: /Exportar Errores \(CSV\)/i }));
    expect(capturedLink?.getAttribute('download')).toBe('errores_anulacion_lote_99.csv');
    const csvBlob = createObjectUrlSpy.mock.calls[0][0];
    const csvText = await csvBlob.text();
    expect(csvText).toContain('"Comprobante Original","ID Cobranza","Error"');
    expect(csvText).toContain('"0001-00000125","501","Error ARCA 10016"');

    createElementSpy.mockRestore();
    createObjectUrlSpy.mockRestore();
    revokeObjectUrlSpy.mockRestore();
  });

  it('keeps external users isolated with generic lock view even during ANULACION_NC', () => {
    useAuthStore.setState({
      user: {
        id: 22,
        nombre_completo: 'Comercializador Externo',
        rol: { nombre: 'Comercializador' },
        es_externo: true,
      },
      token: 'ext-token',
    });
    useFacturacionLoteStore.setState({
      isLocked: true,
      activo: true,
      lote: {
        id: 115,
        tipo_lote: 'ANULACION_NC',
        motivo: 'Secreto interno',
        estado: 'PROCESANDO',
        es_externo: true,
        environment: 'produccion',
        total_items: 50,
        procesadas: 20,
        emitidas_count: 20,
        fallidas_count: 0,
        porcentaje: 40,
      },
    });

    render(<FacturacionBatchModal />);

    expect(screen.getByText(/Proceso de Facturación en Curso/i)).toBeInTheDocument();
    expect(screen.queryByText(/Anulación/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Secreto interno/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/NCs Emitidas/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Cancelar/i })).not.toBeInTheDocument();
  });

  it('emits ANULACION_NC completion toast for internal non-initiator outside /facturacion and generic toast for external user', async () => {
    // 1. Internal non-initiator outside /facturacion
    useAuthStore.setState({
      user: {
        id: 5,
        nombre_completo: 'Otro Usuario Interno',
        rol: { nombre: 'Auditor' },
        es_externo: false,
      },
      token: 'int-token',
    });
    useFacturacionLoteStore.setState({
      activo: true,
      isLocked: true,
      lote: {
        id: 200,
        tipo_lote: 'ANULACION_NC',
        iniciado_por_usuario_id: 1,
        estado: 'PROCESANDO',
      },
      lastObservedActiveLoteId: 200,
    });

    const getSpy = vi.spyOn(axiosClient, 'get').mockResolvedValueOnce({
      data: { activo: false, lote: null },
    });

    await useFacturacionLoteStore
      .getState()
      .pollActiveLote({ pathname: '/clientes' });

    expect(useFacturacionLoteStore.getState().completionToast?.message).toBe(
      'El proceso de anulación masiva con Notas de Crédito ha finalizado. La aplicación ya está disponible.'
    );

    // 2. External user outside /facturacion
    useFacturacionLoteStore.getState().resetAll();
    useAuthStore.setState({
      user: {
        id: 22,
        nombre_completo: 'Usuario Externo',
        rol: { nombre: 'Comercializador' },
        es_externo: true,
      },
      token: 'ext-token',
    });
    useFacturacionLoteStore.setState({
      activo: true,
      isLocked: true,
      lote: {
        id: 201,
        tipo_lote: 'ANULACION_NC',
        es_externo: true,
        estado: 'PROCESANDO',
      },
      lastObservedActiveLoteId: 201,
    });

    getSpy.mockResolvedValueOnce({
      data: { activo: false, lote: null },
    });

    await useFacturacionLoteStore
      .getState()
      .pollActiveLote({ pathname: '/creditos' });

    expect(useFacturacionLoteStore.getState().completionToast?.message).toBe(
      'El proceso de facturación masiva ha finalizado. La aplicación ya está disponible.'
    );

    getSpy.mockRestore();
  });
});
