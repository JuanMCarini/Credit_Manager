import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import axiosClient from '../api/axiosClient';
import { useAuthStore } from '../store/useAuthStore';
import useAppStore from '../store/useAppStore';
import ChequesPage from './ChequesPage';

vi.mock('../api/axiosClient', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

const CHEQUES_FIXTURE = [
  {
    id: 10,
    numero: 'CHQ-0010',
    fecha_emision: '2026-06-01',
    fecha_pago: '2026-07-15',
    monto: 50000,
    estado: 'COMPRADO',
    es_propio: false,
    is_beneficiario_empresa: true,
    imagen_path: null,
    emisor: { cuit: '30711122233', razon_social: 'Emisor Test S.A.' },
    beneficiario: { cuit: '30712345678', razon_social: 'Yoyo S.A.' },
    movimiento_id: null,
  },
];

const OPERACIONES_FIXTURE = [
  {
    id: 501,
    fecha_operacion: '2026-06-05',
    tipo_operacion: 'COMPRA',
    operador_cuil: '30711122233',
    tna_descuento: 0.45,
    plazo_dias: 40,
    dias_castigo: 2,
    intereses: 2500,
    gastos: 500,
    porcentaje_gastos: 0.01,
    iva: 630,
    monto_descontado: 3630,
    importe_neto_recibir: 46370,
  },
];

describe('ChequesPage — Socio / Directorio read-only modals', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState({
      bancos: [{ id: 1, nombre_banco: 'Banco Galicia' }],
      fetchAuxiliares: vi.fn(),
    });
    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/cheques/') {
        return Promise.resolve({ data: CHEQUES_FIXTURE });
      }
      if (url === '/api/cheques/operadores') {
        return Promise.resolve({
          data: [{ cuit: '30711122233', razon_social: 'Emisor Test S.A.' }],
        });
      }
      if (url === '/api/cheques/10/operaciones') {
        return Promise.resolve({ data: OPERACIONES_FIXTURE });
      }
      return Promise.resolve({ data: [] });
    });
  });

  it('oculta formulario de subida en Modal Ver Imagen y botones Editar/Eliminar en Modal Listado Operaciones para Socio / Directorio', async () => {
    const user = userEvent.setup();
    useAuthStore.setState({
      user: {
        id: 77,
        nombre_completo: 'Socio Directorio',
        rol: { nombre: 'Socio / Directorio' },
        es_externo: false,
      },
      token: 'fake-jwt',
    });

    const { container } = render(
      <MemoryRouter>
        <ChequesPage />
      </MemoryRouter>
    );

    expect(await screen.findByText('CHQ-0010')).toBeInTheDocument();

    // Tabla principal sin acciones de escritura
    expect(screen.queryByRole('button', { name: /Nuevo Cheque/i })).not.toBeInTheDocument();
    expect(screen.queryByTitle('Editar')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Eliminar')).not.toBeInTheDocument();

    // 1. Abrir Modal Ver Imagen -> sin input file ni botón Subir
    await user.click(screen.getByTitle('Ver/Subir Imagen'));
    expect(await screen.findByText('Imagen del Cheque #CHQ-0010')).toBeInTheDocument();
    expect(container.querySelectorAll('input[type="file"]')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /^Subir$/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cerrar' }));

    // 2. Abrir Modal Listado Operaciones -> sin botones Editar (✏️) ni Eliminar (🗑️)
    await user.click(screen.getByTitle('Ver Operaciones'));
    await waitFor(() => {
      expect(axiosClient.get).toHaveBeenCalledWith('/api/cheques/10/operaciones');
      expect(screen.getByText('Operaciones del Cheque #CHQ-0010')).toBeInTheDocument();
    });

    const opModal = screen.getByText('Operaciones del Cheque #CHQ-0010').closest('.modal-content');
    expect(within(opModal).getByText('COMPRA')).toBeInTheDocument();
    expect(within(opModal).queryByTitle('Editar')).not.toBeInTheDocument();
    expect(within(opModal).queryByTitle('Eliminar')).not.toBeInTheDocument();
  });
});
