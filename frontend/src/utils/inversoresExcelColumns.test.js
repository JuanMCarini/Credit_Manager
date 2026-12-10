import { describe, it, expect } from 'vitest';
import { formatExcelValue } from './carteraExcelColumns';
import {
  roundMoney,
  getMontoMultiplier,
  formatTitulares,
  INVERSORES_EXPORT_COLUMNS,
  CUENTAS_COMITENTES_EXPORT_COLUMNS,
  SERIES_DEUDA_EXPORT_COLUMNS,
  MOVIMIENTOS_DEUDA_EXPORT_COLUMNS,
} from './inversoresExcelColumns';

const buildExportRow = (row, columns) => {
  const out = {};
  for (const col of columns) {
    let rawValue = row[col.key];
    if (col.format && typeof col.format === 'function') {
      rawValue = col.format(rawValue, row);
    }
    out[col.label] = formatExcelValue(rawValue);
  }
  return out;
};

describe('inversoresExcelColumns', () => {
  it('roundMoney rounds to 2 decimals and clamps near-zero values to 0', () => {
    expect(roundMoney(-0.001)).toBe(0);
    expect(roundMoney(0.0049)).toBe(0);
    expect(roundMoney(-0.005)).toBe(-0.01);
    expect(roundMoney(1234.567)).toBe(1234.57);
    expect(roundMoney(null)).toBe(0);
  });

  it('INVERSORES_EXPORT_COLUMNS formats estado and preserves 22-digit CBU as string', () => {
    const active = buildExportRow(
      {
        id: 1,
        cuit: '20123456789',
        razon_social: 'Inversor Uno SA',
        domicilio_legal: 'Av. Siempreviva 123',
        mail: 'uno@test.com',
        telefono: '1122334455',
        nombre_banco: 'Banco Nación',
        nro_cuenta_bancaria: '00012345',
        cbu: '0110599520000012345678',
        activo: true,
      },
      INVERSORES_EXPORT_COLUMNS
    );
    expect(active['Estado']).toBe('Activo');
    expect(active['CBU']).toBe('0110599520000012345678');
    expect(typeof active['CBU']).toBe('string');
    expect(active['Nro. Cuenta Bancaria']).toBe('00012345');

    const inactive = buildExportRow({ id: 2, activo: false }, INVERSORES_EXPORT_COLUMNS);
    expect(inactive['Estado']).toBe('Inactivo');
  });

  it('CUENTAS_COMITENTES_EXPORT_COLUMNS formats tipo, titulares, fallback and fecha de alta', () => {
    const conjunta = buildExportRow(
      {
        id: 10,
        id_externo: 'EXT-10',
        conjunta: true,
        titulares: [
          { inversor_razon_social: 'Alpha SA', inversor_cuit: '30111111111' },
          { inversor_razon_social: 'Beta SRL', inversor_cuit: '30222222222' },
        ],
        created_at: '2026-05-15T12:00:00',
      },
      CUENTAS_COMITENTES_EXPORT_COLUMNS
    );

    expect(conjunta['Tipo']).toBe('Conjunta');
    expect(conjunta['Titulares (Inversores)']).toBe(
      'Alpha SA (CUIT: 30111111111) | Beta SRL (CUIT: 30222222222)'
    );
    expect(conjunta['Fecha de Alta']).toMatchObject({ t: 'n', z: 'dd/mm/yyyy' });

    const indistintaSinTitulares = buildExportRow(
      {
        id: 11,
        id_externo: 'EXT-11',
        conjunta: false,
        titulares: [],
        created_at: null,
      },
      CUENTAS_COMITENTES_EXPORT_COLUMNS
    );

    expect(indistintaSinTitulares['Tipo']).toBe('Indistinta');
    expect(indistintaSinTitulares['Titulares (Inversores)']).toBe('Sin titulares asignados');
    expect(indistintaSinTitulares['Fecha de Alta']).toBe('');
  });

  it('SERIES_DEUDA_EXPORT_COLUMNS converts TNA, rounds money, formats dates and comision', () => {
    const rowWithComision = buildExportRow(
      {
        id: 5,
        name: 'Serie V',
        fecha_suscripcion: '2026-06-01',
        tna: 0.455,
        plazo: 90,
        fecha_vencimiento: '2026-08-30',
        computedCapital: 100000.126,
        computedInteres: -0.001,
        computedTotal: 111219.178,
        computedInteresMensual: 3739.726,
        computedInteresDevengado: 5000.554,
        computedInteresADevengar: 6218.624,
        computedCapitalMasDevengado: 105000.68,
        comision: true,
        comisiones: [{ id_comision: 1 }, { id_comision: 2 }],
      },
      SERIES_DEUDA_EXPORT_COLUMNS
    );

    expect(rowWithComision['TNA (%)']).toBe(45.5);
    expect(rowWithComision['Fecha de Susc.']).toMatchObject({ t: 'n', z: 'dd/mm/yyyy' });
    expect(rowWithComision['Fecha Venc.']).toMatchObject({ t: 'n', z: 'dd/mm/yyyy' });
    expect(rowWithComision['Capital']).toBe(100000.13);
    expect(rowWithComision['Interés']).toBe(0);
    expect(rowWithComision['Total']).toBe(111219.18);
    expect(rowWithComision['Comisión']).toBe('Sí (2)');

    const rowComisionNoCount = buildExportRow(
      { id: 6, tna: 0.3, comision: true, comisiones: [] },
      SERIES_DEUDA_EXPORT_COLUMNS
    );
    expect(rowComisionNoCount['Comisión']).toBe('Sí');

    const rowSinComision = buildExportRow(
      { id: 7, tna: 0.3, comision: false },
      SERIES_DEUDA_EXPORT_COLUMNS
    );
    expect(rowSinComision['Comisión']).toBe('No');
  });

  it('MOVIMIENTOS_DEUDA_EXPORT_COLUMNS formats fecha, cuenta, serie, titulares and signed monto', () => {
    expect(getMontoMultiplier('Suscripción')).toBe(1);
    expect(getMontoMultiplier('Renovación suscripción')).toBe(1);
    expect(getMontoMultiplier('Rescate')).toBe(-1);
    expect(getMontoMultiplier('Renovación rescate')).toBe(-1);
    expect(getMontoMultiplier('Vencimiento')).toBe(-1);
    expect(getMontoMultiplier('Retiro de intereses')).toBe(-1);

    const suscripcion = buildExportRow(
      {
        id: 100,
        fecha: '2026-10-15',
        id_cuenta_comitente: 3,
        cuenta_externo: 'C-300',
        titulares: [{ inversor_razon_social: 'Alpha SA', inversor_cuit: '30111111111' }],
        id_serie: 4,
        serie_name: 'Serie IV',
        tipo_movimiento: 'Suscripción',
        monto: 250000.5,
        observaciones: 'Alta inicial',
      },
      MOVIMIENTOS_DEUDA_EXPORT_COLUMNS
    );

    expect(suscripcion['Fecha']).toMatchObject({ t: 'n', z: 'dd/mm/yyyy' });
    expect(suscripcion['Cuenta (Externa)']).toBe('C-300 (ID 3)');
    expect(suscripcion['Inversores']).toBe('Alpha SA (CUIT: 30111111111)');
    expect(suscripcion['Serie']).toBe('Serie IV');
    expect(suscripcion['Monto']).toBe(250000.5);

    const renovacionRescate = buildExportRow(
      {
        id: 101,
        fecha: '2026-11-01',
        id_cuenta_comitente: 4,
        cuenta_externo: null,
        titulares: [],
        id_serie: 4,
        serie_name: 'Serie IV',
        id_serie_destino: 5,
        serie_destino_name: 'Serie V',
        tipo_movimiento: 'Renovación rescate',
        monto: 150000,
        observaciones: null,
      },
      MOVIMIENTOS_DEUDA_EXPORT_COLUMNS
    );

    expect(renovacionRescate['Cuenta (Externa)']).toBe('ID 4');
    expect(renovacionRescate['Inversores']).toBe('');
    expect(renovacionRescate['Serie']).toBe('Serie IV -> Serie V');
    expect(renovacionRescate['Monto']).toBe(-150000);

    for (const tipo of ['Rescate', 'Renovación rescate', 'Vencimiento', 'Retiro de intereses']) {
      const res = buildExportRow({ tipo_movimiento: tipo, monto: 500 }, MOVIMIENTOS_DEUDA_EXPORT_COLUMNS);
      expect(res['Monto']).toBe(-500);
    }

    for (const tipo of ['Suscripción', 'Renovación suscripción']) {
      const res = buildExportRow({ tipo_movimiento: tipo, monto: 500 }, MOVIMIENTOS_DEUDA_EXPORT_COLUMNS);
      expect(res['Monto']).toBe(500);
    }

    expect(formatTitulares(null, 'Vacío')).toBe('Vacío');
  });
});
