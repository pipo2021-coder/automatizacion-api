import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpException,
  Logger,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { FileInterceptor } from '@nestjs/platform-express';
import { ConfigService } from '@nestjs/config';
import { AxiosError, AxiosResponse } from 'axios';
import type { Response } from 'express';
import FormData from 'form-data';
import { createReadStream } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { Observable } from 'rxjs';
import { firstValueFrom } from 'rxjs';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RequierePermiso } from '../auth/permisos.decorator';
import { PermisosGuard } from '../auth/permisos.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';

// Mismo tope que `render-service/src/paginas/piezas.controller.ts` — una
// pieza es un logo/ornamento, no un video, y evita bancarse un upload
// gigante en memoria (FileInterceptor usa memoryStorage acá también).
const MAX_PIEZA_SIZE_BYTES = 10 * 1024 * 1024;

// Mismo tope que `render-service/src/paginas/fuentes.controller.ts`. Las
// fuentes de la biblioteca real pesan entre 30 KB y 700 KB.
const MAX_FUENTE_SIZE_BYTES = 10 * 1024 * 1024;

// Mismas extensiones que acepta `render-service/src/paginas/piezas.service.ts`
// (EXTENSIONES_ACEPTADAS) — la entrega del archivo deriva el Content-Type de
// la extensión, no de un header de render-service (a diferencia de
// `preview`, ver más abajo): el nombre de archivo ya lo decide sin ambigüedad
// y no hace falta ida y vuelta.
const CONTENT_TYPE_POR_EXTENSION: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  // Las fuentes las baja el editor para registrarlas con @font-face y poder
  // dibujar el texto con la tipografía real de la página.
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
};

interface Fuente {
  ruta: string;
  // Solo las SUBIDAS lo traen: es el uuid con el que se las borra. El front
  // muestra el botón de borrar únicamente cuando este campo viene — una
  // fuente curada o propia de una página no se borra por API.
  id?: string;
  familia: string;
  // El editor agrupa por `familia` y ordena los estilos por `peso` (de fino a
  // grueso). En este render elegir el archivo ES elegir la negrita: drawtext
  // estampa el .ttf que se le da y no sintetiza pesos ni cursivas.
  subfamilia: string;
  peso: number;
  italica: boolean;
  tamano_bytes: number;
}

interface Pieza {
  id: string;
  archivo: string;
  nombre_original: string;
  ancho?: number;
  alto?: number;
  bytes: number;
}

// Proxy admin-only de la API de edición por capas de `render-service`
// (interno, sin auth por diseño — spec §3 del proyecto): acá vive el único
// control de acceso. Los 8 endpoints de abajo son delegación pura (misma
// URL, mismo verbo, mismo body/params) — la validación de FORMA (DTOs) y de
// NEGOCIO (validarCapas) vive del otro lado, a propósito: reimplementarla
// acá duplicaría una regla que ya cambia seguido (ver capas.dto.ts) y
// arriesgaría que las dos copias diverjan. Por eso los bodies se reenvían
// crudos — este proxy nunca decide si una pila de capas es válida, solo
// devuelve la respuesta (o el error, con su status real) de quien sí sabe.
//
// El gate va en la CLASE, no en cada método — mismo criterio que
// `PortadaConfigsController` tras el incidente real que motivó la regla
// (Automatizacion/CLAUDE.md §4): un método nuevo que se agregue acá mañana
// hereda la restricción por metadata (los guards usan
// `getAllAndOverride([handler, class])`) en vez de nacer abierto porque
// alguien olvidó decorarlo.
//
// Desde el 2026-09-02 el editor lo puede usar el permiso `render`, no solo
// un admin (`PermisosGuard` deja pasar a cualquier admin sin mirar sus
// permisos, así que no hay que enumerarlo). OJO con la consecuencia: el
// default de la clase ya no es "admin", así que un método nuevo nace
// alcanzable por `render` — si lo que se agrega es destructivo o de alcance
// de red, hay que ponerle su propio `@Roles('admin')`, como tiene
// `borrarFuente`. Por eso `RolesGuard` sigue en la cadena aunque la clase ya
// no lleve `@Roles`: es lo que hace posible esa excepción por método (sin
// metadata de roles, ese guard deja pasar).
@Controller('paginas')
@UseGuards(JwtAuthGuard, PermisosGuard, RolesGuard)
@RequierePermiso('render')
export class CapasController {
  private readonly logger = new Logger(CapasController.name);

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {}

  private renderServiceUrl(): string {
    return this.configService.get<string>('RENDER_SERVICE_URL') ?? '';
  }

  @Get(':id/linea-grafica/:formato')
  async obtener(
    @Param('id') id: string,
    @Param('formato') formato: string,
  ): Promise<Record<string, unknown>> {
    return this.proxy(
      this.httpService.get(
        `${this.renderServiceUrl()}/paginas/${id}/linea-grafica/${formato}`,
      ),
    );
  }

  @Put(':id/linea-grafica/:formato')
  async guardar(
    @Param('id') id: string,
    @Param('formato') formato: string,
    // `Record<string, unknown>` a propósito, no `DocumentoCapasDto`: el
    // ValidationPipe global de este proyecto (`main.ts`, `whitelist: true`,
    // SIN `forbidNonWhitelisted`) excluye de transform/validate cualquier
    // parámetro cuyo metatype reflejado sea `Object` — confirmado leyendo
    // `ValidationPipe.toValidate()` (mismo razonamiento documentado en el
    // controller real de render-service para esta misma ruta). Con esto el
    // body llega TAL CUAL lo mandó el cliente, sin que este lado le saque ni
    // le agregue una sola clave antes de reenviarlo.
    @Body() body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return this.proxy(
      this.httpService.put(
        `${this.renderServiceUrl()}/paginas/${id}/linea-grafica/${formato}`,
        body,
      ),
    );
  }

  @Post(':id/linea-grafica/:formato/copiar-desde/:origen')
  async copiarDesde(
    @Param('id') id: string,
    @Param('formato') formato: string,
    @Param('origen') origen: string,
  ): Promise<Record<string, unknown>> {
    return this.proxy(
      this.httpService.post(
        `${this.renderServiceUrl()}/paginas/${id}/linea-grafica/${formato}/copiar-desde/${origen}`,
        undefined,
      ),
    );
  }

  @Post(':id/linea-grafica/:formato/medir')
  async medir(
    @Param('id') id: string,
    @Param('formato') formato: string,
    @Body() body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return this.proxy(
      this.httpService.post(
        `${this.renderServiceUrl()}/paginas/${id}/linea-grafica/${formato}/medir`,
        body,
      ),
    );
  }

  // Devuelve binario (PNG o JPEG según la muestra que use render-service
  // para ese formato — ver `preview.controller.ts::tipoDeContenido` del otro
  // lado). El Content-Type que se anuncia acá tiene que ser el que MANDÓ
  // render-service, nunca uno fijo: anunciar `image/png` a ciegas es
  // exactamente el bug que la Task 7 cometió y arregló un nivel más abajo —
  // no volver a cometerlo acá arriba.
  @Post(':id/linea-grafica/:formato/preview')
  async preview(
    @Param('id') id: string,
    @Param('formato') formato: string,
    @Body() body: Record<string, unknown>,
    @Res() res: Response,
  ): Promise<void> {
    let response: AxiosResponse<ArrayBuffer>;
    try {
      response = await firstValueFrom(
        this.httpService.post<ArrayBuffer>(
          `${this.renderServiceUrl()}/paginas/${id}/linea-grafica/${formato}/preview`,
          body,
          { responseType: 'arraybuffer' },
        ),
      );
    } catch (error) {
      throw this.traducirError(error, true);
    }

    const contentType = response.headers['content-type'];
    if (contentType) {
      res.setHeader('Content-Type', String(contentType));
    }
    res.send(Buffer.from(response.data));
  }

  // Espejo de `preview`, con dos diferencias que importan: el render de un
  // clip tarda segundos (medido en produccion: ~2,1 s en regimen, 3,25 s con
  // el cache frio), y ademas hay que propagar `X-Animacion-Recortada` — sin
  // ese header el editor no tiene forma de saber que lo que esta viendo no es
  // lo que diseño.
  @Post(':id/linea-grafica/:formato/preview-video')
  async previewVideo(
    @Param('id') id: string,
    @Param('formato') formato: string,
    @Body() body: Record<string, unknown>,
    @Res() res: Response,
  ): Promise<void> {
    let response: AxiosResponse<ArrayBuffer>;
    try {
      response = await firstValueFrom(
        this.httpService.post<ArrayBuffer>(
          `${this.renderServiceUrl()}/paginas/${id}/linea-grafica/${formato}/preview-video`,
          body,
          { responseType: 'arraybuffer' },
        ),
      );
    } catch (error) {
      throw this.traducirError(error, true);
    }

    const contentType = response.headers['content-type'];
    if (contentType) {
      res.setHeader('Content-Type', String(contentType));
    }

    // Se propaga explicitamente: un proxy que solo reenvia el cuerpo pierde
    // este aviso en silencio, y el sintoma seria un front que muestra la
    // animacion recortada como si fuera la disenada.
    const recorte = response.headers['x-animacion-recortada'];
    if (recorte) {
      res.setHeader('X-Animacion-Recortada', String(recorte));
    }

    res.send(Buffer.from(response.data));
  }

  // Ruta NUEVA — no existe del lado de render-service, mismo criterio que
  // `archivoPieza`/`archivoFuente` de más abajo: los bytes salen del volumen
  // compartido (`render_assets_nfs` bajo RENDER_SERVICE_ROOT) y la auth vive
  // únicamente acá.
  //
  // Existe porque `archivoPieza` NO alcanza: resuelve por uuid dentro de
  // `assets/_piezas/<paginaId>/`, y las capas `imagen` de una página armada
  // con `.zip` apuntan a los artboards (`franja_svg_path`/`logo_svg_path`/
  // `credito_svg_path` → `assets/<Página>/FONDO VERTICAL.svg`), que no son
  // piezas y no tienen id de pieza. El render las lee sin problema
  // (`plancha-cache.ts` hace `leerPieza(capa.archivo)` contra el filesystem y
  // le da igual de dónde salió la ruta); el editor no tenía cómo bajarlas y
  // dibujaba el fondo y el logo como cajas vacías. Esta ruta sirve el
  // `archivo` de CUALQUIER capa, venga del `.zip` o de la biblioteca, así que
  // también cubre lo que se agregue mañana sin volver a tocar acá.
  @Get(':id/linea-grafica/:formato/capas/:capaId/archivo')
  async archivoDeCapa(
    @Param('id') id: string,
    @Param('formato') formato: string,
    @Param('capaId') capaId: string,
    @Res() res: Response,
  ): Promise<void> {
    const documento = (await this.obtener(id, formato)) as unknown as {
      capas?: { id: string; tipo: string; archivo?: string }[];
    };
    const capa = (documento.capas ?? []).find((c) => c.id === capaId);
    if (!capa) {
      throw new NotFoundException(
        `No existe la capa ${capaId} en el formato ${formato} de la página ${id}.`,
      );
    }
    // Una capa de texto o la de contenido existen pero no tienen arte: 400
    // (el pedido no tiene sentido) en vez de 404, que haría buscar una capa
    // que sí está.
    if (typeof capa.archivo !== 'string' || capa.archivo === '') {
      throw new BadRequestException(
        `La capa ${capaId} es de tipo "${capa.tipo}" y no tiene archivo.`,
      );
    }

    // A diferencia de `archivoFuente`, acá NO hay lista blanca contra la cual
    // comparar: `archivo` es un string libre del documento de capas, y
    // `validarCapas` (render-service) solo exige que el archivo EXISTA —
    // nada impide guardar `../../etc/passwd`, que existe. La contención es
    // por ruta resuelta contra el root compartido, mismo criterio que
    // `PiezasService` usa contra su assets root.
    const root = this.configService.get<string>('RENDER_SERVICE_ROOT') ?? '';
    const rootResuelto = resolve(root);
    const absolutePath = resolve(join(root, capa.archivo));
    if (
      absolutePath !== rootResuelto &&
      !absolutePath.startsWith(rootResuelto + sep)
    ) {
      throw new NotFoundException(
        `La capa ${capaId} referencia un archivo fuera del volumen compartido.`,
      );
    }

    this.streamearArchivo(absolutePath, res, 'la capa');
  }

  @Post(':id/piezas')
  @UseInterceptors(
    FileInterceptor('pieza', { limits: { fileSize: MAX_PIEZA_SIZE_BYTES } }),
  )
  async subirPieza(
    @Param('id') id: string,
    @UploadedFile() archivo: Express.Multer.File,
  ): Promise<Pieza> {
    if (!archivo) {
      throw new BadRequestException('Debe adjuntar un archivo de pieza.');
    }

    const form = new FormData();
    form.append('pieza', archivo.buffer, {
      filename: archivo.originalname,
      contentType: archivo.mimetype,
    });

    return this.proxy(
      this.httpService.post<Pieza>(
        `${this.renderServiceUrl()}/paginas/${id}/piezas`,
        form,
        { headers: form.getHeaders(), maxBodyLength: Infinity },
      ),
    );
  }

  @Get(':id/piezas')
  async listarPiezas(@Param('id') id: string): Promise<Pieza[]> {
    return this.proxy(
      this.httpService.get<Pieza[]>(
        `${this.renderServiceUrl()}/paginas/${id}/piezas`,
      ),
    );
  }

  @Delete(':id/piezas/:piezaId')
  async borrarPieza(
    @Param('id') id: string,
    @Param('piezaId') piezaId: string,
  ): Promise<void> {
    await this.proxy(
      this.httpService.delete(
        `${this.renderServiceUrl()}/paginas/${id}/piezas/${piezaId}`,
      ),
    );
  }

  // Ruta NUEVA — no existe del lado de render-service (ese servicio solo
  // lista metadata, ver `listarPiezas` arriba). Necesita auth (por eso vive
  // acá, admin-only como el resto) pero entrega bytes, no JSON.
  //
  // Requiere auth pero devuelve binario: se deriva el Content-Type de la
  // EXTENSIÓN del archivo (no hay un header de render-service que propagar
  // acá — a diferencia de `preview`, esto nunca pasa por su pipeline de
  // render), mismo criterio que `RendersController.preview` para los
  // renders ya generados.
  //
  // Resuelve la ruta absoluta uniendo `RENDER_SERVICE_ROOT` (la misma env
  // var que ya usan `renders.controller.ts` y `media-publico.controller.ts`
  // para leer del filesystem compartido) con el `archivo` relativo que
  // devuelve `GET /paginas/:id/piezas` de render-service.
  //
  // Esto EXIGE que el volumen `render_assets_nfs` esté montado también acá,
  // bajo `${RENDER_SERVICE_ROOT}/assets` — ya agregado (read-only) en
  // `docker-compose.yml`. Sin ese mount el endpoint devuelve 404 SIEMPRE en
  // producción y el canvas del editor no dibuja ninguna pieza, y en local no
  // se nota porque los dos servicios comparten el filesystem de la Mac. Si
  // alguien toca los volúmenes del compose, este endpoint es lo primero que
  // se rompe y lo hace en silencio.
  @Get(':id/piezas/:piezaId/archivo')
  async archivoPieza(
    @Param('id') id: string,
    @Param('piezaId') piezaId: string,
    @Res() res: Response,
  ): Promise<void> {
    const piezas = await this.listarPiezas(id);
    const pieza = piezas.find((p) => p.id === piezaId);
    if (!pieza) {
      throw new NotFoundException(
        `No existe la pieza ${piezaId} en la página ${id}.`,
      );
    }

    const root = this.configService.get<string>('RENDER_SERVICE_ROOT') ?? '';
    this.streamearArchivo(join(root, pieza.archivo), res, 'la pieza');
  }

  // Subir y borrar son GLOBALES (la biblioteca es una sola para toda la
  // red), pero viven en este controller igual: `@Controller('paginas')` le
  // pone el prefijo, así que del lado del front quedan colgadas de
  // `/paginas/fuentes`. Mantenerlas acá es lo que garantiza que hereden el
  // gate de la clase — moverlas a un controller nuevo las haría nacer
  // abiertas si alguien olvida el decorador, que es exactamente el incidente
  // que motivó la regla (ver el comentario de la clase).
  @Post('fuentes')
  @UseInterceptors(
    FileInterceptor('fuente', { limits: { fileSize: MAX_FUENTE_SIZE_BYTES } }),
  )
  async subirFuente(
    @UploadedFile() archivo: Express.Multer.File,
  ): Promise<Fuente> {
    if (!archivo) {
      throw new BadRequestException('Debe adjuntar un archivo de fuente.');
    }
    const form = new FormData();
    form.append('fuente', archivo.buffer, { filename: archivo.originalname });
    return this.proxy<Fuente>(
      this.httpService.post<Fuente>(
        `${this.renderServiceUrl()}/fuentes`,
        form,
        { headers: form.getHeaders() },
      ),
    );
  }

  // La ÚNICA excepción admin-only de este controller: la biblioteca de
  // fuentes es compartida por las 49 páginas, así que borrar una es una
  // acción de alcance de red, no de una página. El 409 de "está en uso" es
  // una red de seguridad para lo que está en uso — no para una fuente que
  // todavía no usa nadie y que después hay que volver a conseguir.
  @Delete('fuentes/:fuenteId')
  @Roles('admin')
  async borrarFuente(@Param('fuenteId') fuenteId: string): Promise<void> {
    return this.proxy<void>(
      this.httpService.delete<void>(
        `${this.renderServiceUrl()}/fuentes/${fuenteId}`,
      ),
    );
  }

  @Get(':id/fuentes')
  async listarFuentes(@Param('id') id: string): Promise<Fuente[]> {
    return this.proxy<Fuente[]>(
      this.httpService.get<Fuente[]>(
        `${this.renderServiceUrl()}/paginas/${id}/fuentes`,
      ),
    );
  }

  // Los bytes del .ttf salen del volumen compartido, igual que los de una
  // pieza (ver `archivoPieza`): render-service es dueño del dato pero este
  // servicio es el único con auth, y el archivo está en un disco que los dos
  // ven (`render_assets_nfs`, montado read-only bajo RENDER_SERVICE_ROOT).
  //
  // La defensa contra el recorrido de directorios NO es normalizar `ruta`:
  // es que pertenezca al listado que devolvió render-service. Un
  // `../../etc/passwd` no se rechaza por su forma sino porque no está en la
  // lista — y esa lista sale de `capa.fuente` y de la biblioteca compartida,
  // o sea de datos, no de adivinar una expresión regular.
  @Get(':id/fuentes/archivo')
  async archivoFuente(
    @Param('id') id: string,
    @Query('ruta') ruta: string,
    @Res() res: Response,
  ): Promise<void> {
    if (!ruta) {
      throw new BadRequestException('Falta el parámetro "ruta".');
    }

    const fuentes = await this.listarFuentes(id);
    if (!fuentes.some((f) => f.ruta === ruta)) {
      throw new NotFoundException(
        `La página ${id} no tiene disponible la fuente "${ruta}".`,
      );
    }

    const root = this.configService.get<string>('RENDER_SERVICE_ROOT') ?? '';
    this.streamearArchivo(join(root, ruta), res, 'la fuente');
  }

  // Único camino de entrega de bytes del controller (piezas, fuentes y el
  // `archivo` de una capa): el Content-Type sale de la EXTENSIÓN del archivo
  // —no de un header de render-service, a diferencia de `preview`— y un
  // archivo ilegible es 404 y no un 500, salvo que ya se hayan mandado los
  // headers, donde lo único que queda es cortar el stream.
  private streamearArchivo(
    absolutePath: string,
    res: Response,
    etiqueta: string,
  ): void {
    const contentType =
      CONTENT_TYPE_POR_EXTENSION[extname(absolutePath).toLowerCase()] ??
      'application/octet-stream';

    res.setHeader('Content-Type', contentType);
    const stream = createReadStream(absolutePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res
          .status(404)
          .json({ message: `No se pudo leer el archivo de ${etiqueta}.` });
      } else {
        res.end();
      }
    });
    stream.pipe(res);
  }

  private async proxy<T>(peticion: Observable<AxiosResponse<T>>): Promise<T> {
    try {
      const response = await firstValueFrom(peticion);
      return response.data;
    } catch (error) {
      throw this.traducirError(error);
    }
  }

  // Nunca enmascara el status real de render-service en un 500: un 400 de
  // "pila inválida" es información que el editor necesita mostrarle al
  // admin, no un error genérico. Solo cae a 500 cuando render-service ni
  // siquiera respondió (servicio caído).
  private traducirError(
    error: unknown,
    cuerpoBinario = false,
  ): HttpException {
    const axiosError = error as AxiosError<{ message?: string | string[] }>;
    const statusCode = axiosError.response?.status ?? 500;
    let message = axiosError.message ?? 'Error desconocido';
    const data = axiosError.response?.data;

    if (data) {
      if (cuerpoBinario) {
        // Con `responseType: 'arraybuffer'` el cuerpo de error TAMBIÉN
        // llega como arraybuffer (axios respeta el responseType pedido aun
        // en la rama de error) — hay que decodificarlo a mano para leer el
        // mensaje real que mandó render-service, si no queda el genérico de
        // axios.
        try {
          const texto = Buffer.from(data as unknown as ArrayBuffer).toString(
            'utf-8',
          );
          const parsed = JSON.parse(texto) as { message?: string | string[] };
          if (parsed.message) {
            message = Array.isArray(parsed.message)
              ? parsed.message.join(', ')
              : parsed.message;
          }
        } catch {
          // Cuerpo no-JSON: se conserva axiosError.message.
        }
      } else if (data.message) {
        message = Array.isArray(data.message)
          ? data.message.join(', ')
          : data.message;
      }
    }

    this.logger.error(`render-service falló (${statusCode}): ${message}`);
    return new HttpException(message, statusCode);
  }
}
