import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import axiosClient from '../api/axiosClient';
import { useAuthStore } from '../store/useAuthStore';
import useAppStore from '../store/useAppStore';
import SystemActionsPage from './SystemActionsPage';

vi.mock('../api/axiosClient', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
  },
}));

const COMPANY_FIXTURE = {
  razon_social: 'Yoyo Financiera S.A.',
  cuit: '30712345678',
  domicilio: 'Av. Corrientes 1234, CABA',
  email_contacto: 'contacto@yoyo.com.ar',
  telefono: '+54 11 4000-5000',
  nombre_banco: 'Banco Galicia',
  nro_cuenta_bancaria: '000123456-7',
  cbu: '0070001620000012345678',
  dia_corte: 28,
};

describe('SystemActionsPage — Socio / Directorio vs Administrador', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState({
      systemModules: {
        creditos: true,
        cheques: false,
        inversores: true,
        finanzas: false,
      },
      updateSystemModules: vi.fn(),
    });
    axiosClient.get.mockImplementation((url) => {
      if (url === '/api/v1/system/company') {
        return Promise.resolve({ data: COMPANY_FIXTURE });
      }
      return Promise.resolve({ data: {} });
    });
  });

  it('muestra vista informativa limpia para Socio / Directorio con secciones Habilitadas/Deshabilitadas, datos de empresa y branding sin switches ni botones', async () => {
    useAuthStore.setState({
      user: {
        id: 77,
        nombre_completo: 'Socio Directorio',
        email: 'socio@yoyo.com',
        rol: { nombre: 'Socio / Directorio' },
        es_externo: false,
      },
      token: 'fake-jwt',
    });

    const { container } = render(
      <MemoryRouter>
        <SystemActionsPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(axiosClient.get).toHaveBeenCalledWith('/api/v1/system/company');
    });

    // Secciones Habilitadas / Deshabilitadas
    expect(screen.getByText(/^Habilitadas\s*\(/i)).toBeInTheDocument();
    expect(screen.getByText(/^Deshabilitadas\s*\(/i)).toBeInTheDocument();
    expect(screen.getByText(/CARTERA DE CRÉDITOS/)).toBeInTheDocument();
    expect(screen.getByText(/CARTERA DE CHEQUES/)).toBeInTheDocument();
    expect(screen.getByText(/INVERSORES$/)).toBeInTheDocument();
    expect(screen.getByText(/FINANZAS$/)).toBeInTheDocument();

    // Datos de la empresa
    expect(await screen.findByText('Yoyo Financiera S.A.')).toBeInTheDocument();
    expect(screen.getByText('30712345678')).toBeInTheDocument();
    expect(screen.getByText('Av. Corrientes 1234, CABA')).toBeInTheDocument();
    expect(screen.getByText('contacto@yoyo.com.ar')).toBeInTheDocument();
    expect(screen.getByText('+54 11 4000-5000')).toBeInTheDocument();
    expect(screen.getByText('Banco Galicia')).toBeInTheDocument();
    expect(screen.getByText('000123456-7')).toBeInTheDocument();
    expect(screen.getByText('0070001620000012345678')).toBeInTheDocument();
    expect(screen.getByText(/28/)).toBeInTheDocument();

    // Branding activo (logo y favicon)
    const imgs = Array.from(container.querySelectorAll('img'));
    const imgSrcs = imgs.map((img) => img.getAttribute('src') || '');
    expect(imgSrcs.some((src) => src.includes('/api/v1/system/logo'))).toBe(true);
    expect(imgSrcs.some((src) => src.includes('/api/v1/system/favicon'))).toBe(true);

    // Cero controles de subida, switches o botones de ejecución/navegación de escritura
    expect(container.querySelectorAll('input[type="file"]')).toHaveLength(0);
    expect(container.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByText(/Ejecutar Sincronización/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Subir Logo/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Subir Favicon/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Configurar ARCA \/ Certificados/i)).not.toBeInTheDocument();
  });

  it('conserva todos los controles administrativos para Administrador', () => {
    useAuthStore.setState({
      user: {
        id: 1,
        nombre_completo: 'Super Admin',
        email: 'admin@yoyo.com',
        rol: { nombre: 'Administrador' },
        es_externo: false,
      },
      token: 'fake-jwt',
    });

    const { container } = render(
      <MemoryRouter>
        <SystemActionsPage />
      </MemoryRouter>
    );

    expect(screen.getByText(/Habilitar \/ Deshabilitar Secciones del Sistema/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Ejecutar Sincronización/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Subir Logo/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Subir Favicon/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Configurar ARCA \/ Certificados/i })).toBeInTheDocument();
    expect(container.querySelectorAll('input[type="file"]')).toHaveLength(2);
  });
});
