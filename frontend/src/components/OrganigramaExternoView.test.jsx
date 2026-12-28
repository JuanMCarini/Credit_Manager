import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

import axiosClient from '../api/axiosClient';
import OrganigramaExternoView from './OrganigramaExternoView';

vi.mock('../api/axiosClient', () => ({
  default: {
    get: vi.fn(),
  },
}));

const SOCIOS_FIXTURE = [
  { id: 10, razon_social: 'Mutual AMUF' },
  { id: 20, razon_social: 'Socio Beta' },
];

const FULL_ORGANIGRAMA_FIXTURE = {
  socios: SOCIOS_FIXTURE,
  nodes: [
    {
      id: 1,
      nombre_completo: 'Roberto Gerente',
      email: 'gerente@amuf.com',
      rol: 'Gerente Externo',
      is_active: true,
      supervisor_id: null,
      modo_alcance: 'TODO_SOCIO',
      comercializador_id: null,
      comercializador_nombre: null,
      socios: [{ id: 10, razon_social: 'Mutual AMUF' }, { id: 20, razon_social: 'Socio Beta' }],
      comercializadores_asignados: [],
      es_compartido: false,
      analistas_compartidos: [],
      hijos: [],
    },
    {
      id: 2,
      nombre_completo: 'Ana Analista',
      email: 'ana@amuf.com',
      rol: 'Analista Externo',
      is_active: true,
      supervisor_id: 1,
      modo_alcance: 'SUBGRUPO',
      comercializador_id: null,
      comercializador_nombre: null,
      socios: [{ id: 10, razon_social: 'Mutual AMUF' }, { id: 20, razon_social: 'Socio Beta' }],
      comercializadores_asignados: [
        { id: 4, nombre_completo: 'Diego Exclusivo', email: 'diego@amuf.com', rol_nombre: 'Comercializador' },
        { id: 5, nombre_completo: 'Sofia Compartida', email: 'sofia@amuf.com', rol_nombre: 'Comercializador' },
      ],
      es_compartido: false,
      analistas_compartidos: [],
      hijos: [],
    },
    {
      id: 3,
      nombre_completo: 'Bruno Analista',
      email: 'bruno@amuf.com',
      rol: 'Analista Externo',
      is_active: false,
      supervisor_id: 1,
      modo_alcance: 'SUBGRUPO',
      comercializador_id: null,
      comercializador_nombre: null,
      socios: [{ id: 10, razon_social: 'Mutual AMUF' }],
      comercializadores_asignados: [
        { id: 5, nombre_completo: 'Sofia Compartida', email: 'sofia@amuf.com', rol_nombre: 'Comercializador' },
      ],
      es_compartido: false,
      analistas_compartidos: [],
      hijos: [],
    },
    {
      id: 4,
      nombre_completo: 'Diego Exclusivo',
      email: 'diego@amuf.com',
      rol: 'Comercializador',
      is_active: true,
      supervisor_id: 2,
      modo_alcance: 'PROPIO',
      comercializador_id: 104,
      comercializador_nombre: 'Comerc Diego',
      socios: [{ id: 10, razon_social: 'Mutual AMUF' }],
      comercializadores_asignados: [],
      es_compartido: false,
      analistas_compartidos: [],
      hijos: [],
    },
    {
      id: 5,
      nombre_completo: 'Sofia Compartida',
      email: 'sofia@amuf.com',
      rol: 'Comercializador',
      is_active: true,
      supervisor_id: 1,
      modo_alcance: 'PROPIO',
      comercializador_id: 105,
      comercializador_nombre: 'Comerc Sofia',
      socios: [{ id: 10, razon_social: 'Mutual AMUF' }, { id: 20, razon_social: 'Socio Beta' }],
      comercializadores_asignados: [],
      es_compartido: true,
      analistas_compartidos: [
        { id: 2, nombre_completo: 'Ana Analista', email: 'ana@amuf.com', rol_nombre: 'Analista Externo' },
        { id: 3, nombre_completo: 'Bruno Analista', email: 'bruno@amuf.com', rol_nombre: 'Analista Externo' },
      ],
      hijos: [],
    },
    {
      id: 6,
      nombre_completo: 'Lucia Directa',
      email: 'lucia@amuf.com',
      rol: 'Comercializador',
      is_active: false,
      supervisor_id: 1,
      modo_alcance: 'PROPIO',
      comercializador_id: 106,
      comercializador_nombre: 'Comerc Lucia',
      socios: [{ id: 10, razon_social: 'Mutual AMUF' }],
      comercializadores_asignados: [],
      es_compartido: false,
      analistas_compartidos: [],
      hijos: [],
    },
  ],
  roots: [],
};

const BETA_FILTERED_ORGANIGRAMA = {
  socios: SOCIOS_FIXTURE,
  nodes: FULL_ORGANIGRAMA_FIXTURE.nodes
    .filter((n) => [1, 2, 5].includes(n.id))
    .map((n) =>
      n.id === 5
        ? { ...n, es_compartido: false, analistas_compartidos: [] }
        : n.id === 2
          ? {
              ...n,
              comercializadores_asignados: [
                { id: 5, nombre_completo: 'Sofia Compartida', email: 'sofia@amuf.com', rol_nombre: 'Comercializador' },
              ],
            }
          : n
    ),
  roots: [],
};

describe('OrganigramaExternoView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    axiosClient.get.mockImplementation((url, config) => {
      if (url === '/api/usuarios/organigrama') {
        if (config?.params?.socio_id === 20) {
          return Promise.resolve({ data: BETA_FILTERED_ORGANIGRAMA });
        }
        return Promise.resolve({ data: FULL_ORGANIGRAMA_FIXTURE });
      }
      return Promise.resolve({ data: {} });
    });
  });

  it('renderiza la jerarquía Gerente -> Analista -> Comercializador, comercializador compartido bajo ambos analistas y contador único', async () => {
    render(<OrganigramaExternoView />);

    await waitFor(() => {
      expect(screen.getByTestId('org-node-1')).toBeInTheDocument();
    });

    // Total nodos visibles = 6 usuarios únicos (aunque Sofia aparezca en 2 ramas)
    expect(screen.getByText(/Total nodos visibles:/i)).toHaveTextContent('Total nodos visibles: 6');

    const gerenteEl = screen.getByTestId('org-node-1');
    const anaEl = screen.getByTestId('org-node-2');
    const brunoEl = screen.getByTestId('org-node-3');

    // Sofia Compartida aparece bajo Ana Analista Y bajo Bruno Analista, NO directo bajo Gerente
    const sofiaInstances = screen.getAllByTestId('org-node-5');
    expect(sofiaInstances).toHaveLength(2);
    expect(sofiaInstances.map((el) => el.getAttribute('data-parent-id')).sort()).toEqual(['2', '3']);

    const sofiaUnderAna = within(anaEl).getByTestId('org-node-5');
    const sofiaUnderBruno = within(brunoEl).getByTestId('org-node-5');
    expect(sofiaUnderAna).toHaveAttribute('data-shared', 'true');
    expect(sofiaUnderBruno).toHaveAttribute('data-shared', 'true');

    // Indicador visual legible de compartido en ambas instancias
    expect(within(sofiaUnderAna).getByText('Compartido')).toBeInTheDocument();
    expect(within(sofiaUnderBruno).getByText('Compartido')).toBeInTheDocument();
    expect(within(sofiaUnderAna).getByText(/Compartido entre:/i)).toBeInTheDocument();

    // Diego Exclusivo solo bajo Ana Analista y sin badge Compartido
    const diegoUnderAna = within(anaEl).getByTestId('org-node-4');
    expect(diegoUnderAna).toHaveAttribute('data-shared', 'false');
    expect(within(brunoEl).queryByTestId('org-node-4')).not.toBeInTheDocument();

    // Lucia Directa (sin analista) directamente bajo Gerente (data-parent-id="1")
    const luciaEl = screen.getByTestId('org-node-6');
    expect(luciaEl).toHaveAttribute('data-parent-id', '1');
    expect(within(gerenteEl).getByTestId('org-node-6')).toBeInTheDocument();
    expect(within(anaEl).queryByTestId('org-node-6')).not.toBeInTheDocument();

    // Preserva información de tarjetas
    expect(within(gerenteEl.firstElementChild).getByText('Roberto Gerente')).toBeInTheDocument();
    expect(within(gerenteEl.firstElementChild).getByText('(gerente@amuf.com)')).toBeInTheDocument();
    expect(within(gerenteEl.firstElementChild).getByText('TODO_SOCIO')).toBeInTheDocument();
    expect(within(brunoEl.firstElementChild).getByText('Inactivo (Revisar rama)')).toBeInTheDocument();
    expect(within(luciaEl.firstElementChild).getByText('Inactivo')).toBeInTheDocument();
    expect(within(sofiaUnderAna.firstElementChild).getByText('Comerc Sofia')).toBeInTheDocument();
    expect(within(anaEl.firstElementChild).getByText(/Comercializadores compartidos:/i)).toBeInTheDocument();
  });

  it('dispara onEditUser con el usuario real desde tarjetas exclusivas y compartidas y oculta Editar en tarjeta propia de Gerente Externo', async () => {
    const user = userEvent.setup();
    const onEditUser = vi.fn();

    render(
      <OrganigramaExternoView
        onEditUser={onEditUser}
        currentUserId={1}
        isGerenteExterno={true}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('org-node-1')).toBeInTheDocument();
    });

    // Gerente Externo no ve botón Editar en su propia tarjeta
    const gerenteCard = screen.getByTestId('org-node-1').firstElementChild;
    expect(within(gerenteCard).queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument();

    // Editar en comercializador exclusivo
    const diegoCard = screen.getByTestId('org-node-4').firstElementChild;
    await user.click(within(diegoCard).getByRole('button', { name: 'Editar' }));
    expect(onEditUser).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 4, email: 'diego@amuf.com' })
    );

    // Editar desde instancia compartida bajo Bruno Analista
    const brunoEl = screen.getByTestId('org-node-3');
    const sofiaUnderBruno = within(brunoEl).getByTestId('org-node-5');
    await user.click(within(sofiaUnderBruno.firstElementChild).getByRole('button', { name: 'Editar' }));
    expect(onEditUser).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 5, email: 'sofia@amuf.com' })
    );
  });

  it('filtra por Socio Originador y recalcula árbol, compartición y contador de nodos visibles', async () => {
    const user = userEvent.setup();
    render(<OrganigramaExternoView sociosCatalog={SOCIOS_FIXTURE} />);

    await waitFor(() => {
      expect(screen.getAllByTestId('org-node-5')).toHaveLength(2);
    });

    await user.selectOptions(screen.getByLabelText('Filtrar por Socio Originador'), '20');

    await waitFor(() => {
      expect(axiosClient.get).toHaveBeenCalledWith('/api/usuarios/organigrama', {
        params: { socio_id: 20 },
      });
      expect(screen.getByText(/Total nodos visibles:/i)).toHaveTextContent('Total nodos visibles: 3');
    });

    expect(screen.queryByTestId('org-node-3')).not.toBeInTheDocument();
    expect(screen.queryByTestId('org-node-4')).not.toBeInTheDocument();
    expect(screen.queryByTestId('org-node-6')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('org-node-5')).toHaveLength(1);
    expect(screen.getByTestId('org-node-5')).toHaveAttribute('data-shared', 'false');
  });
});
