import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { AnaliticaService } from './analitica.service';
import { GaClient } from './ga-client';
import { PublicacionesDelDiaService } from './publicaciones-del-dia.service';
import { PropiedadGa } from './propiedad-ga.schema';
import { Pagina } from '../paginas/pagina.schema';
import { construirHtmlReporte } from './reporte-html';

const PAGINA_A = new Types.ObjectId();
const PAGINA_B = new Types.ObjectId();
// 2026-08-05 → el reporte es del día ANTERIOR completo (04), compara contra el
// 03 y contra el 28 de julio (mismo martes).
const HOY = new Date('2026-08-05T12:00:00Z');

function serie(valores: Record<string, number>) {
  return Object.entries(valores).map(([fecha, usuarios]) => ({
    fecha,
    usuarios,
    sesiones: usuarios * 2,
  }));
}

describe('AnaliticaService', () => {
  let service: AnaliticaService;

  const totales = jest.fn();
  const serieDiaria = jest.fn();
  const topPaginas = jest.fn();
  const canales = jest.fn();
  const dispositivos = jest.fn();
  const fuentes = jest.fn();
  const paginasDeEntrada = jest.fn();
  const ciudades = jest.fn();
  const paises = jest.fn();
  const porHora = jest.fn();
  const porDiaDeSemana = jest.fn();
  const nuevosVsRecurrentes = jest.fn();
  const propiedadFind = jest.fn();
  const paginaFind = jest.fn();
  const contarPublicaciones = jest.fn();

  beforeEach(async () => {
    jest.clearAllMocks();
    totales.mockResolvedValue({
      usuarios: 100,
      usuariosNuevos: 70,
      sesiones: 120,
      vistas: 300,
      duracionMediaSegundos: 90,
      vistasPorSesion: 2.5,
      rebote: 0.42,
      tasaInteraccion: 0.58,
    });
    serieDiaria.mockResolvedValue(
      serie({ '2026-07-28': 40, '2026-08-03': 80, '2026-08-04': 100 }),
    );
    topPaginas.mockResolvedValue([{ titulo: 'Nota fuerte', ruta: '/nota-fuerte', vistas: 120 }]);
    canales.mockResolvedValue([{ nombre: 'Organic Social', sesiones: 70 }]);
    dispositivos.mockResolvedValue([{ nombre: 'mobile', sesiones: 100 }]);
    fuentes.mockResolvedValue([{ nombre: 'm.facebook.com / referral', sesiones: 300 }]);
    paginasDeEntrada.mockResolvedValue([{ nombre: '/', sesiones: 200 }]);
    ciudades.mockResolvedValue([{ nombre: 'La Paz', sesiones: 250 }, { nombre: 'El Alto', sesiones: 60 }]);
    paises.mockResolvedValue([{ nombre: 'Bolivia', sesiones: 320 }]);
    // 0..23 con el pico a las 20h, para poder afirmar cuál se destaca.
    porHora.mockResolvedValue(
      Array.from({ length: 24 }, (_, h) => ({ nombre: String(h), sesiones: h === 20 ? 90 : 10 })),
    );
    porDiaDeSemana.mockResolvedValue(
      Array.from({ length: 7 }, (_, d) => ({ nombre: String(d), sesiones: d === 3 ? 80 : 20 })),
    );
    nuevosVsRecurrentes.mockResolvedValue([
      { nombre: 'new', sesiones: 70 },
      { nombre: 'returning', sesiones: 30 },
    ]);
    contarPublicaciones.mockResolvedValue({
      automaticas: 12,
      manuales: 3,
      total: 15,
      porPagina: new Map([[String(PAGINA_A), { automaticas: 8, manuales: 2, total: 10 }]]),
    });
    propiedadFind.mockReturnValue({
      lean: () => ({
        exec: async () => [
          { pagina_id: PAGINA_A, property_id: '111', activa: true },
          { pagina_id: PAGINA_B, property_id: '222', activa: true },
        ],
      }),
    });
    paginaFind.mockReturnValue({
      select: () => ({
        lean: () => ({
          exec: async () => [
            { _id: PAGINA_A, nombre: 'Altura Digital' },
            { _id: PAGINA_B, nombre: 'Pulso Orureño' },
          ],
        }),
      }),
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AnaliticaService,
        {
          provide: GaClient,
          useValue: {
            totales, serieDiaria, topPaginas, canales, dispositivos, fuentes,
            paginasDeEntrada, ciudades, paises, porHora, porDiaDeSemana, nuevosVsRecurrentes,
          },
        },
        { provide: PublicacionesDelDiaService, useValue: { contar: contarPublicaciones } },
        { provide: getModelToken(PropiedadGa.name), useValue: { find: propiedadFind } },
        { provide: getModelToken(Pagina.name), useValue: { find: paginaFind } },
      ],
    }).compile();

    service = module.get(AnaliticaService);
  });

  it('reporta el día anterior completo, no el día en curso', async () => {
    const reporte = await service.armarReporte(HOY);

    expect(reporte.fecha).toBe('2026-08-04');
    expect(totales).toHaveBeenCalledWith('111', '2026-08-04', '2026-08-04');
  });

  // Comparar un lunes con un domingo es la forma más fácil de leer una caída
  // donde no la hay: por eso van las dos comparaciones.
  it('compara contra el día anterior y contra el mismo día de la semana pasada', async () => {
    const sitio = (await service.armarReporte(HOY)).sitios[0];

    expect(sitio.usuarios.anterior).toBe(80); // 2026-08-03
    expect(sitio.usuarios.porcentaje).toBeCloseTo(25);
    expect(sitio.usuariosVsSemana.anterior).toBe(40); // 2026-07-28
    expect(sitio.usuariosVsSemana.porcentaje).toBeCloseTo(150);
  });

  // Dos consultas menos por sitio = 40 menos por corrida.
  it('saca las comparaciones de la serie de 30 días, sin pedir más consultas', async () => {
    await service.armarReporte(HOY);

    expect(totales).toHaveBeenCalledTimes(2); // una por sitio, solo del día
    expect(serieDiaria).toHaveBeenCalledTimes(2);
  });

  it('consolida la red sumando los sitios y ordena el ranking por usuarios', async () => {
    totales
      .mockResolvedValueOnce({
        usuarios: 50, usuariosNuevos: 40, sesiones: 60, vistas: 100,
        duracionMediaSegundos: 60, vistasPorSesion: 2, rebote: 0.5, tasaInteraccion: 0.4,
      })
      .mockResolvedValueOnce({
        usuarios: 300, usuariosNuevos: 200, sesiones: 320, vistas: 900,
        duracionMediaSegundos: 120, vistasPorSesion: 3, rebote: 0.3, tasaInteraccion: 0.7,
      });

    const reporte = await service.armarReporte(HOY);

    expect(reporte.red.usuarios.valor).toBe(350);
    expect(reporte.sitios[0].nombre).toBe('Pulso Orureño'); // el de 300 va primero
    expect(reporte.sitios[1].nombre).toBe('Altura Digital');
  });

  // Un sitio con la propiedad mal cargada no puede dejar sin reporte a los
  // otros 19.
  it('un sitio que falla no tumba el reporte: queda listado aparte con el motivo', async () => {
    serieDiaria.mockImplementation(async (propertyId: string) => {
      if (propertyId === '222') throw new Error('PERMISSION_DENIED');
      return serie({ '2026-08-03': 80, '2026-08-04': 100 });
    });

    const reporte = await service.armarReporte(HOY);

    expect(reporte.sitios).toHaveLength(1);
    expect(reporte.sinDatos).toHaveLength(1);
    expect(reporte.sinDatos[0]).toContain('Pulso Orureño');
  });

  it('sin propiedades configuradas devuelve un reporte vacío, sin llamar a GA4', async () => {
    propiedadFind.mockReturnValue({ lean: () => ({ exec: async () => [] }) });

    const reporte = await service.armarReporte(HOY);

    expect(reporte.sitios).toEqual([]);
    expect(totales).not.toHaveBeenCalled();
  });

  // Este dato no sale de GA4 sino de nuestra base: es lo que permite leer el
  // tráfico contra cuánto se publicó, y de dónde salió cada nota.
  describe('notas publicadas', () => {
    it('cuenta las del día del informe, no las de hoy', async () => {
      await service.armarReporte(HOY);

      expect(contarPublicaciones).toHaveBeenCalledWith('2026-08-04');
    });

    it('el total de la red sale del conteo global, no de sumar los sitios', async () => {
      // Sitios con propiedad de GA4: 2 (uno solo tiene publicaciones cargadas).
      const reporte = await service.armarReporte(HOY);

      expect(reporte.red.publicaciones).toEqual({ automaticas: 12, manuales: 3, total: 15 });
      const conPublicaciones = reporte.sitios.find((s) => s.paginaId === String(PAGINA_A));
      expect(conPublicaciones?.publicaciones).toEqual({ automaticas: 8, manuales: 2, total: 10 });
    });

    it('un sitio sin publicaciones ese día queda en cero, no en undefined', async () => {
      const reporte = await service.armarReporte(HOY);
      const sinPublicaciones = reporte.sitios.find((s) => s.paginaId === String(PAGINA_B));

      expect(sinPublicaciones?.publicaciones).toEqual({ automaticas: 0, manuales: 0, total: 0 });
    });
  });

  describe('HTML del PDF', () => {
    it('arma el documento con las secciones pedidas y sin placeholders sin resolver', async () => {
      const html = construirHtmlReporte(await service.armarReporte(HOY));

      expect(html).toContain('Informe de analítica web');
      expect(html).toContain('1 · Resumen ejecutivo');
      expect(html).toContain('2 · Audiencia y fidelidad');
      expect(html).toContain('3 · Contenido más leído');
      expect(html).toContain('4 · Origen del tráfico');
      expect(html).toContain('5 · Distribución geográfica');
      expect(html).toContain('6 · Cuándo entra la gente');
      expect(html).toContain('7 · Ranking de medios');
      expect(html).toContain('Anexo');
      expect(html).toContain('Notas publicadas ese día, por origen');
      // Una ficha por medio en el anexo.
      expect(html).toContain('8.1 · Altura Digital');
      expect(html).toContain('8.2 · Pulso Orureño');
      expect(html).not.toContain('undefined');
      expect(html).not.toContain('NaN');
    });

    // La proyección es por ritmo, no un pronóstico: el PDF tiene que decirlo,
    // porque un número grande sin contexto se lee como una promesa.
    it('la proyección va con su advertencia', async () => {
      const html = construirHtmlReporte(await service.armarReporte(HOY));

      expect(html).toContain('Proyección por ritmo, no pronóstico');
    });

    // GA4 devuelve estas dimensiones en inglés y el informe es en castellano.
    it('traduce las dimensiones de GA4 y las horas/días al castellano', async () => {
      const html = construirHtmlReporte(await service.armarReporte(HOY));

      expect(html).toContain('Recurrentes');
      expect(html).toContain('Celular');
      expect(html).toContain('Redes sociales');
      expect(html).toContain('20h'); // hora pico del mock
      expect(html).toContain('Miércoles'); // día pico del mock (índice 3)
      expect(html).not.toContain('>returning<');
    });

    it('escapa el título de una nota (viene del sitio, no lo controlamos)', async () => {
      topPaginas.mockResolvedValue([
        { titulo: '<img src=x onerror=alert(1)>', ruta: '/x', vistas: 5 },
      ]);

      const html = construirHtmlReporte(await service.armarReporte(HOY));

      expect(html).not.toContain('<img src=x');
      expect(html).toContain('&lt;img src=x');
    });
  });
});
