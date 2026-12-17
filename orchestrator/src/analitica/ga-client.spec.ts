import { ConfigService } from '@nestjs/config';
import { GaClient, GaClientError } from './ga-client';

function crearCliente(runReport: jest.Mock, credenciales: string | undefined = '/secrets/ga.json') {
  const config = { get: (clave: string) => (clave === 'GA_CREDENCIALES_PATH' ? credenciales : undefined) };
  const cliente = new GaClient(config as unknown as ConfigService);
  (cliente as unknown as { cliente: unknown }).cliente = { runReport };
  return cliente;
}

describe('GaClient', () => {
  it('mapea la respuesta de GA4 a números, tolerando métricas ausentes', async () => {
    const runReport = jest.fn().mockResolvedValue([
      { rows: [{ metricValues: [{ value: '120' }, { value: '150' }, {}, { value: 'no-numero' }] }] },
    ]);

    const totales = await crearCliente(runReport).totales('111', '2026-08-04', '2026-08-04');

    expect(totales.usuarios).toBe(120);
    expect(totales.sesiones).toBe(150);
    expect(totales.vistas).toBe(0);
    expect(totales.duracionMediaSegundos).toBe(0);
  });

  it('convierte la fecha de GA4 ("20260804") a ISO', async () => {
    const runReport = jest.fn().mockResolvedValue([
      { rows: [{ dimensionValues: [{ value: '20260804' }], metricValues: [{ value: '10' }, { value: '12' }] }] },
    ]);

    const serie = await crearCliente(runReport).serieDiaria('111', '2026-08-01', '2026-08-04');

    expect(serie[0].fecha).toBe('2026-08-04');
  });

  // Los dos errores de configuración que van a pasar de verdad al cargar 20
  // propiedades. El mensaje tiene que decir qué hacer, no repetir el error de
  // Google.
  describe('errores de configuración', () => {
    it('403 → falta agregar la cuenta de servicio como Lector', async () => {
      const runReport = jest.fn().mockRejectedValue(new Error('7 PERMISSION_DENIED: User does not have access'));

      await expect(crearCliente(runReport).totales('111', 'a', 'b')).rejects.toThrow(
        /agregá el correo de la cuenta de servicio como Lector/,
      );
    });

    it('INVALID_ARGUMENT → pegaron el measurement id G-XXXX en vez del Property ID', async () => {
      const runReport = jest.fn().mockRejectedValue(new Error('3 INVALID_ARGUMENT'));

      await expect(crearCliente(runReport).totales('G-ABC12345', 'a', 'b')).rejects.toThrow(
        /Property ID numérico, no el measurement id/,
      );
    });

    it('el error dice de qué propiedad fue', async () => {
      const runReport = jest.fn().mockRejectedValue(new Error('boom'));

      await expect(crearCliente(runReport).totales('999', 'a', 'b')).rejects.toMatchObject({
        name: 'GaClientError',
        propertyId: '999',
      } as Partial<GaClientError>);
    });
  });

  // Sin credenciales el módulo tiene que poder arrancar igual: el reporte no
  // corre y lo dice, pero no tumba el boot del orchestrator.
  it('sin GA_CREDENCIALES_PATH se reporta como no configurado', () => {
    const cliente = new GaClient({ get: () => undefined } as unknown as ConfigService);

    expect(cliente.configurado).toBe(false);
  });
});
