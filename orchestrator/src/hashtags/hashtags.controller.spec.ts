import { Test, TestingModule } from '@nestjs/testing';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { HashtagsController } from './hashtags.controller';
import { HashtagsService } from './hashtags.service';

describe('HashtagsController', () => {
  let controller: HashtagsController;
  const buscarMock = jest.fn();

  beforeEach(async () => {
    buscarMock.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [HashtagsController],
      providers: [{ provide: HashtagsService, useValue: { buscar: buscarMock } }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<HashtagsController>(HashtagsController);
  });

  it('delegates to HashtagsService.buscar with q and limit parsed as a number', async () => {
    buscarMock.mockResolvedValue(['#Bolivia']);

    const resultado = await controller.buscar('boli', '5');

    expect(resultado).toEqual(['#Bolivia']);
    expect(buscarMock).toHaveBeenCalledWith('boli', 5);
  });

  it('passes limit as undefined when not provided in the query', async () => {
    buscarMock.mockResolvedValue([]);

    await controller.buscar('boli', undefined);

    expect(buscarMock).toHaveBeenCalledWith('boli', undefined);
  });
});
