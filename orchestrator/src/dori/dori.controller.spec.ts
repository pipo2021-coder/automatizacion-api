import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { DoriApiKeyGuard } from './dori-api-key.guard';
import { DoriController } from './dori.controller';
import { DoriPortadasService } from './dori-portadas.service';

// HTTP de verdad (puerto efímero + fetch de Node): lo que se prueba acá es el
// cableado — que el guard esté puesto en la ruta y que la ruta sea la pedida.
describe('DoriController (HTTP)', () => {
  const CLAVE = 'clave-de-dori-0123456789abcdef';
  const respuesta = { fecha: '2026-09-23', medios: 1, notas: [] };
  let app: INestApplication;
  let base: string;
  let clave: string | undefined;
  const portadasHoy = jest.fn();

  beforeAll(async () => {
    const ref = await Test.createTestingModule({
      controllers: [DoriController],
      providers: [
        DoriApiKeyGuard,
        { provide: DoriPortadasService, useValue: { portadasHoy } },
        { provide: ConfigService, useValue: { get: () => clave } },
      ],
    }).compile();
    app = ref.createNestApplication({ logger: false });
    await app.listen(0);
    base = `${await app.getUrl()}/dori/portadas-hoy`.replace('[::1]', 'localhost');
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    clave = CLAVE;
    portadasHoy.mockReset().mockResolvedValue(respuesta);
  });

  it('con la clave correcta responde 200 con las portadas', async () => {
    const res = await fetch(base, { headers: { 'X-Api-Key': CLAVE } });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(respuesta);
  });

  it('sin clave o con clave mala responde 401 y no consulta nada', async () => {
    for (const headers of [{}, { 'X-Api-Key': 'mala' }] as Array<Record<string, string>>) {
      const res = await fetch(base, { headers });
      expect(res.status).toBe(401);
    }
    expect(portadasHoy).not.toHaveBeenCalled();
  });

  it('sin DORI_API_KEY en el entorno responde 503', async () => {
    clave = undefined;

    const res = await fetch(base, { headers: { 'X-Api-Key': CLAVE } });

    expect(res.status).toBe(503);
    expect(portadasHoy).not.toHaveBeenCalled();
  });

  it('solo expone GET', async () => {
    const res = await fetch(base, { method: 'POST', headers: { 'X-Api-Key': CLAVE } });

    expect(res.status).toBe(404);
  });
});
