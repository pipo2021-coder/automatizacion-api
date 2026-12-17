// El armado del HTML tiene sus propios tests (analitica.service.spec): acá se
// prueba SOLO la lógica de envío, así que el reporte de mentira no necesita
// tener las 20 claves que consume la plantilla.
jest.mock('./reporte-html', () => ({
  construirHtmlReporte: () => '<html>reporte</html>',
  PIE_DE_PAGINA: '<span></span>',
}));

import * as fs from 'fs';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { AnaliticaEnvioService } from './analitica-envio.service';
import { AnaliticaService } from './analitica.service';
import { JsreportClient } from '../portadas/jsreport-client';
import { EvolutionClient } from '../whatsapp/evolution-client';

const GRUPO = '120363000000000000@g.us';

function reporteFalso(sitios: number) {
  return {
    fecha: '2026-08-03',
    sitios: Array.from({ length: sitios }, (_, i) => ({
      nombre: `Medio ${i + 1}`,
      totales: { usuarios: 100 - i },
      usuarios: { valor: 100 - i, anterior: 80, porcentaje: 25 },
    })),
    red: { usuarios: { valor: 500, anterior: 400, porcentaje: 25 } },
    sinDatos: [],
  } as never;
}

describe('AnaliticaEnvioService', () => {
  let service: AnaliticaEnvioService;

  const armarReporte = jest.fn();
  const renderPdf = jest.fn();
  const enviarDocumento = jest.fn();
  const enviarTexto = jest.fn();
  const get = jest.fn();

  beforeEach(async () => {
    jest.clearAllMocks();
    armarReporte.mockResolvedValue(reporteFalso(3));
    renderPdf.mockResolvedValue(Buffer.from('PDF'));
    enviarDocumento.mockResolvedValue(undefined);
    enviarTexto.mockResolvedValue(undefined);
    get.mockImplementation((clave: string) =>
      clave === 'ANALITICA_WHATSAPP_DESTINO' ? GRUPO : undefined,
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AnaliticaEnvioService,
        { provide: AnaliticaService, useValue: { armarReporte } },
        { provide: JsreportClient, useValue: { renderPdf } },
        { provide: EvolutionClient, useValue: { enviarDocumento, enviarTexto } },
        { provide: ConfigService, useValue: { get } },
      ],
    }).compile();

    service = module.get(AnaliticaEnvioService);
  });

  it('manda el PDF y un resumen corto al grupo', async () => {
    const resultado = await service.generarYEnviar(new Date('2026-08-04T20:00:00Z'));

    expect(resultado).toEqual({ estado: 'enviado', sitios: 3 });
    expect(enviarDocumento).toHaveBeenCalledWith(GRUPO, expect.any(Buffer), 'reporte-web-2026-08-03.pdf');
    expect(enviarTexto.mock.calls[0][1]).toContain('Reporte web');
  });

  // Decisión de producto (2026-08-04): a diferencia de las portadas —que sí se
  // archivan porque son la edición del día de cada medio— este informe se
  // regenera entero para cualquier fecha, así que guardarlo no aporta nada.
  // Se comprueba sobre el módulo compilado y no espiando `fs` (que en Node 25
  // no se puede redefinir): si el service volviera a escribir a disco, tendría
  // que importar fs de nuevo.
  it('NO escribe el PDF en disco: el service ni siquiera usa el filesystem', async () => {
    const resultado = await service.generarYEnviar(new Date('2026-08-04T20:00:00Z'));

    expect(resultado).not.toHaveProperty('archivo');
    const fuente = fs.readFileSync(require.resolve('./analitica-envio.service.ts'), 'utf8');
    expect(fuente).not.toContain('writeFileSync');
    expect(fuente).not.toContain('mkdirSync');
  });

  it('sin propiedades cargadas no manda nada al grupo', async () => {
    armarReporte.mockResolvedValue(reporteFalso(0));

    const resultado = await service.generarYEnviar(new Date());

    expect(resultado.estado).toBe('sin_propiedades');
    expect(renderPdf).not.toHaveBeenCalled();
    expect(enviarDocumento).not.toHaveBeenCalled();
  });

  // Sin destino no hay a dónde mandarlo y tampoco se archiva: se avisa, en vez
  // de generar un PDF que nadie va a ver.
  it('sin destino configurado avisa en vez de generar un PDF huérfano', async () => {
    get.mockReturnValue(undefined);

    const resultado = await service.generarYEnviar(new Date());

    expect(resultado.estado).toBe('error');
    expect(resultado.motivo).toContain('sin destino');
    expect(enviarDocumento).not.toHaveBeenCalled();
  });

  it('si jsreport falla, lo reporta como error y no intenta enviar', async () => {
    renderPdf.mockRejectedValue(new Error('chrome timeout'));

    const resultado = await service.generarYEnviar(new Date());

    expect(resultado.estado).toBe('error');
    expect(resultado.motivo).toContain('chrome timeout');
    expect(enviarDocumento).not.toHaveBeenCalled();
  });
});
