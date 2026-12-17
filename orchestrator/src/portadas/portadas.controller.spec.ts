import { Test, TestingModule } from '@nestjs/testing';
import { PortadasController } from './portadas.controller';
import { TableroService } from './tablero.service';
import { EnvioService } from './envio.service';
import { RearmadoService } from './rearmado.service';
import { TextosSlotService } from './textos-slot.service';
import { PERMISOS_KEY } from '../auth/permisos.decorator';

describe('PortadasController', () => {
  let controller: PortadasController;

  const leer = jest.fn();
  const editar = jest.fn();

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [PortadasController],
      providers: [
        { provide: TableroService, useValue: {} },
        { provide: EnvioService, useValue: {} },
        { provide: RearmadoService, useValue: {} },
        { provide: TextosSlotService, useValue: { leer, editar } },
      ],
    }).compile();
    controller = module.get(PortadasController);
  });

  it('GET delega en el service con la posición como número', async () => {
    await controller.textos('pagina-1', '3');
    expect(leer).toHaveBeenCalledWith('pagina-1', 3);
  });

  it('PATCH delega en el service con los campos del DTO', async () => {
    await controller.editarTextos('pagina-1', '3', { campos: { titulo: 'x' } });
    expect(editar).toHaveBeenCalledWith('pagina-1', 3, { titulo: 'x' });
  });

  // El permiso lo pone la CLASE, no el método. Este test existe para que un
  // refactor que mueva los endpoints fuera de PortadasController no los deje
  // abiertos sin que nadie se entere.
  it('los dos endpoints quedan bajo el permiso prensa de la clase', () => {
    const permisos = Reflect.getMetadata(PERMISOS_KEY, PortadasController);
    expect(permisos).toContain('prensa');
  });
});
