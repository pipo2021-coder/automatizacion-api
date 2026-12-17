import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import {
  IndicadoresService,
  INDICADORES_DEFAULT,
  IndicadoresValores,
} from './indicadores.service';
import { INDICADORES_SINGLETON_ID, Indicadores } from './indicadores.schema';

describe('IndicadoresService', () => {
  let service: IndicadoresService;
  const findOne = jest.fn();
  const findOneAndUpdate = jest.fn();

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        IndicadoresService,
        { provide: getModelToken(Indicadores.name), useValue: { findOne, findOneAndUpdate } },
      ],
    }).compile();
    service = module.get(IndicadoresService);
  });

  describe('obtener', () => {
    it('devuelve los defaults sin crear el doc cuando no existe ninguno', async () => {
      findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });

      const resultado = await service.obtener();

      expect(resultado).toEqual(INDICADORES_DEFAULT);
      expect(findOne).toHaveBeenCalledWith({ _id: INDICADORES_SINGLETON_ID });
      expect(findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('devuelve los valores del doc existente', async () => {
      findOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue({
          dolar_oficial: 'Bs 12,00',
          ufv: '2,70',
          clima_por_region: { 'La Paz': 'Soleado, 18°C' },
        }),
      });

      const resultado = await service.obtener();

      expect(resultado).toEqual({
        // El doc mockeado no trae updatedAt (timestamps lo agrega Mongoose).
        updatedAt: null,
        // Tampoco trae la fecha del dólar: es un doc escrito antes de que el
        // campo existiera, y la portada cae a updatedAt para fecharlo.
        dolar_actualizado: null,
        dolar_oficial: 'Bs 12,00',
        ufv: '2,70',
        clima_por_region: { 'La Paz': 'Soleado, 18°C' },
        // El doc mockeado es uno escrito ANTES de que existieran los campos
        // que pide el documento editorial: sin los defaults de aValores(), la
        // portada imprimiría "undefined" y dejaría de pintar la UFV.
        dolar_fuente: 'BCB',
        dolar_paralelo: '',
        mostrar_ufv: true,
        datos_coyuntura: [],
        clima_semana_por_region: {},
      });
    });

    it('devuelve clima_por_region {} si el doc existente no lo tiene seteado', async () => {
      findOne.mockReturnValue({
        exec: jest.fn().mockResolvedValue({ dolar_oficial: 'Bs 12,00', ufv: '2,70', clima_por_region: undefined }),
      });

      const resultado = await service.obtener();

      expect(resultado.clima_por_region).toEqual({});
    });
  });

  describe('actualizar', () => {
    it('hace upsert singleton (filtro por _id fijo, no {}) con $set solo de los campos definidos', async () => {
      findOneAndUpdate.mockReturnValue({
        exec: jest.fn().mockResolvedValue({
          dolar_oficial: 'Bs 12,50',
          ufv: '2,68',
          clima_por_region: {},
        }),
      });

      await service.actualizar({ dolar_oficial: 'Bs 12,50' });

      expect(findOneAndUpdate).toHaveBeenCalledWith(
        { _id: INDICADORES_SINGLETON_ID },
        // Escribir el dólar sella su propia fecha: la portada la imprime al
        // lado de la cifra y `updatedAt` no sirve, se mueve con cualquier
        // escritura (el clima se actualiza todos los días).
        { $set: { dolar_oficial: 'Bs 12,50', dolar_actualizado: expect.any(Date) } },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );
    });

    it('incluye solo los campos presentes en cambios, ignorando los ausentes', async () => {
      findOneAndUpdate.mockReturnValue({
        exec: jest.fn().mockResolvedValue({
          dolar_oficial: 'Bs 11,80',
          ufv: '2,68',
          clima_por_region: { Oruro: 'Nublado, 10°C' },
        }),
      });

      await service.actualizar({ clima_por_region: { Oruro: 'Nublado, 10°C' } });

      expect(findOneAndUpdate).toHaveBeenCalledWith(
        { _id: INDICADORES_SINGLETON_ID },
        { $set: { clima_por_region: { Oruro: 'Nublado, 10°C' } } },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );
    });

    it('devuelve el doc resultante del upsert', async () => {
      findOneAndUpdate.mockReturnValue({
        exec: jest.fn().mockResolvedValue({
          dolar_oficial: 'Bs 13,00',
          ufv: '2,68',
          clima_por_region: {},
        }),
      });

      const resultado = await service.actualizar({ dolar_oficial: 'Bs 13,00' });

      expect(resultado).toEqual({
        dolar_oficial: 'Bs 13,00',
        ufv: '2,68',
        clima_por_region: {},
        updatedAt: null,
        // El doc que devuelve el mock del upsert no la trae; en Mongo real la
        // acaba de escribir el propio actualizar().
        dolar_actualizado: null,
        dolar_fuente: 'BCB',
        dolar_paralelo: '',
        mostrar_ufv: true,
        datos_coyuntura: [],
        clima_semana_por_region: {},
      });
    });
  });

  // Sin este campo el frontend no puede avisar que los valores están viejos —
  // y con el cron de indicadores ese aviso es la alarma de "el job se rompió".
  it('obtener propaga el updatedAt del documento', async () => {
    const cuando = new Date('2026-08-04T09:30:00Z');
    findOne.mockReturnValue({
      exec: jest.fn().mockResolvedValue({
        dolar_oficial: 'Bs 12,08',
        ufv: '3,32315',
        clima_por_region: {},
        updatedAt: cuando,
      }),
    });

    expect((await service.obtener()).updatedAt).toBe(cuando);
  });

  it('sin documento devuelve los defaults con updatedAt en null, sin inventar una fecha', async () => {
    findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });

    const resultado = await service.obtener();

    expect(resultado.updatedAt).toBeNull();
    expect(resultado.clima_por_region).toEqual({});
  });

  describe('climaPara', () => {
    // Sobre los defaults, no un objeto a mano: desde que el documento editorial
    // sumó campos (fuente del dólar, UFV apagable, clima semanal) un literal
    // suelto deja de tipar como IndicadoresValores.
    const indicadores: IndicadoresValores = {
      ...INDICADORES_DEFAULT,
      clima_por_region: { 'La Paz': 'Soleado, 18°C' },
    };

    it('devuelve el clima de la región cuando existe', () => {
      expect(service.climaPara('La Paz', indicadores)).toBe('Soleado, 18°C');
    });

    it('devuelve string vacío si la región no tiene clima cargado', () => {
      expect(service.climaPara('Santa Cruz', indicadores)).toBe('');
    });

    it('devuelve string vacío si no se pasa región', () => {
      expect(service.climaPara(undefined, indicadores)).toBe('');
    });
  });
});
