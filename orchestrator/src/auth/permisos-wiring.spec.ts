import 'reflect-metadata';
import { DashboardController } from '../dashboard/dashboard.controller';
import { DestinosEnProgresoController } from '../events/destinos-en-progreso.controller';
import { HashtagsController } from '../hashtags/hashtags.controller';
import { NotasPrensaController } from '../notas-prensa/notas-prensa.controller';
import { PaginasController } from '../paginas/paginas.controller';
import { PortadasController } from '../portadas/portadas.controller';
import { PublicacionesController } from '../publicaciones/publicaciones.controller';
import { RendersController } from '../trabajos/renders.controller';
import { TrabajosController } from '../trabajos/trabajos.controller';
import { JwtAuthGuard } from './jwt-auth.guard';
import { PERMISOS_KEY } from './permisos.decorator';
import { PermisosGuard } from './permisos.guard';

function metadataDe(controller: unknown): string[] | undefined {
  return Reflect.getMetadata(PERMISOS_KEY, controller as object) as
    | string[]
    | undefined;
}

function guardsDe(controller: unknown): unknown[] {
  return (Reflect.getMetadata('__guards__', controller as object) ??
    []) as unknown[];
}

describe('wiring de @RequierePermiso por controller', () => {
  const soloRender = [
    TrabajosController,
    RendersController,
    PublicacionesController,
    DestinosEnProgresoController,
  ];
  const soloPrensa = [NotasPrensaController, PortadasController];
  const cualquiera = [PaginasController, HashtagsController, DashboardController];

  it.each(soloRender.map((c) => [c.name, c]))(
    '%s exige el permiso render',
    (_nombre, controller) => {
      expect(metadataDe(controller)).toEqual(['render']);
    },
  );

  it.each(soloPrensa.map((c) => [c.name, c]))(
    '%s exige el permiso prensa',
    (_nombre, controller) => {
      expect(metadataDe(controller)).toEqual(['prensa']);
    },
  );

  it.each(cualquiera.map((c) => [c.name, c]))(
    '%s acepta prensa o render (OR)',
    (_nombre, controller) => {
      expect(metadataDe(controller)).toEqual(['prensa', 'render']);
    },
  );

  it.each(
    [...soloRender, ...soloPrensa, ...cualquiera].map((c) => [c.name, c]),
  )(
    '%s aplica JwtAuthGuard antes que PermisosGuard',
    (_nombre, controller) => {
      expect(guardsDe(controller)).toEqual([JwtAuthGuard, PermisosGuard]);
    },
  );
});
