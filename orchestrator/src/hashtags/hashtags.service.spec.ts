import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Hashtag } from './hashtag.schema';
import { HashtagsService } from './hashtags.service';

describe('HashtagsService', () => {
  let service: HashtagsService;

  const hashtagFindExecMock = jest.fn();
  const hashtagSelectMock = jest.fn(() => ({ exec: hashtagFindExecMock }));
  const hashtagLimitMock = jest.fn(() => ({ select: hashtagSelectMock }));
  const hashtagSortMock = jest.fn(() => ({ limit: hashtagLimitMock }));
  const hashtagFindMock = jest.fn(() => ({ sort: hashtagSortMock }));
  const hashtagFindOneAndUpdateExecMock = jest.fn();

  const hashtagModelMock = {
    find: hashtagFindMock,
    findOneAndUpdate: jest.fn(() => ({ exec: hashtagFindOneAndUpdateExecMock })),
  } as any;

  beforeEach(async () => {
    hashtagFindExecMock.mockReset();
    hashtagSelectMock.mockClear();
    hashtagLimitMock.mockClear();
    hashtagSortMock.mockClear();
    hashtagFindMock.mockClear();
    hashtagModelMock.findOneAndUpdate.mockClear();
    hashtagFindOneAndUpdateExecMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HashtagsService,
        { provide: getModelToken(Hashtag.name), useValue: hashtagModelMock },
      ],
    }).compile();

    service = module.get<HashtagsService>(HashtagsService);
  });

  describe('buscar', () => {
    it('returns an empty array without querying the model when q is empty', async () => {
      const resultado = await service.buscar('');

      expect(resultado).toEqual([]);
      expect(hashtagFindMock).not.toHaveBeenCalled();
    });

    it('returns an empty array without querying the model when q is undefined', async () => {
      const resultado = await service.buscar(undefined);

      expect(resultado).toEqual([]);
      expect(hashtagFindMock).not.toHaveBeenCalled();
    });

    it('searches case-insensitively and returns just the termino strings', async () => {
      hashtagFindExecMock.mockResolvedValue([
        { termino: '#Bolivia' },
        { termino: '#BoliviaLibre' },
      ]);

      const resultado = await service.buscar('BoLi');

      expect(resultado).toEqual(['#Bolivia', '#BoliviaLibre']);
      const regexUsado = (hashtagFindMock.mock.calls as any[][])[0][0]
        .termino_normalizado;
      expect(regexUsado.source).toBe('boli');
      expect(regexUsado.flags).toContain('i');
    });

    it('orders by usos descending, termino ascending', async () => {
      hashtagFindExecMock.mockResolvedValue([]);

      await service.buscar('bo');

      expect(hashtagSortMock).toHaveBeenCalledWith({ usos: -1, termino: 1 });
    });

    it('defaults limit to 10 when not provided', async () => {
      hashtagFindExecMock.mockResolvedValue([]);

      await service.buscar('bo');

      expect(hashtagLimitMock).toHaveBeenCalledWith(10);
    });

    it('clamps limit to 20 when a larger value is requested', async () => {
      hashtagFindExecMock.mockResolvedValue([]);

      await service.buscar('bo', 500);

      expect(hashtagLimitMock).toHaveBeenCalledWith(20);
    });

    it('clamps limit to 1 when zero or negative is requested', async () => {
      hashtagFindExecMock.mockResolvedValue([]);

      await service.buscar('bo', 0);
      expect(hashtagLimitMock).toHaveBeenLastCalledWith(1);

      await service.buscar('bo', -5);
      expect(hashtagLimitMock).toHaveBeenLastCalledWith(1);
    });

    it('escapes regex special characters in q so they are matched literally', async () => {
      hashtagFindExecMock.mockResolvedValue([]);

      await service.buscar('a.b*c(d');

      const regexUsado = (hashtagFindMock.mock.calls as any[][])[0][0]
        .termino_normalizado;
      expect(regexUsado.source).toBe('a\\.b\\*c\\(d');
      expect(regexUsado.test('a.b*c(d')).toBe(true);
      expect(regexUsado.test('axbxcxd')).toBe(false);
    });
  });

  describe('registrarUsos', () => {
    it('upserts a new term via $setOnInsert (never overwriting termino) and $inc usos', async () => {
      hashtagFindOneAndUpdateExecMock.mockResolvedValue({});

      await service.registrarUsos(['#Bolivia']);

      expect(hashtagModelMock.findOneAndUpdate).toHaveBeenCalledWith(
        { termino_normalizado: '#bolivia' },
        { $inc: { usos: 1 }, $setOnInsert: { termino: '#Bolivia' } },
        { upsert: true },
      );
    });

    it('upserts each term in the array independently', async () => {
      hashtagFindOneAndUpdateExecMock.mockResolvedValue({});

      await service.registrarUsos(['#Bolivia', '#LaPaz']);

      expect(hashtagModelMock.findOneAndUpdate).toHaveBeenCalledTimes(2);
      expect(hashtagModelMock.findOneAndUpdate).toHaveBeenCalledWith(
        { termino_normalizado: '#bolivia' },
        expect.anything(),
        expect.anything(),
      );
      expect(hashtagModelMock.findOneAndUpdate).toHaveBeenCalledWith(
        { termino_normalizado: '#lapaz' },
        expect.anything(),
        expect.anything(),
      );
    });

    it('does not throw and still processes the rest of the array when one upsert fails', async () => {
      hashtagFindOneAndUpdateExecMock
        .mockRejectedValueOnce(new Error('conexión perdida'))
        .mockResolvedValueOnce({});

      await expect(
        service.registrarUsos(['#Bolivia', '#LaPaz']),
      ).resolves.not.toThrow();

      expect(hashtagModelMock.findOneAndUpdate).toHaveBeenCalledTimes(2);
    });

    it('does nothing when given an empty array', async () => {
      await service.registrarUsos([]);

      expect(hashtagModelMock.findOneAndUpdate).not.toHaveBeenCalled();
    });
  });
});
