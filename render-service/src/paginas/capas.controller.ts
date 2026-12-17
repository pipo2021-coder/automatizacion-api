import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  ValidationPipe,
} from '@nestjs/common';
import { Capa } from '../render/capas/capa.types';
import { CapasService, DocumentoCapas } from './capas.service';
import { DocumentoCapasDto } from './dto/capas.dto';
import { validarFormatoBucket } from './validar-formato-bucket';

@Controller('paginas')
export class CapasController {
  constructor(private readonly capasService: CapasService) {}

  @Get(':id/linea-grafica/:formato')
  async obtener(
    @Param('id') id: string,
    @Param('formato') formato: string,
  ): Promise<DocumentoCapas> {
    validarFormatoBucket(formato);
    return this.capasService.obtener(id, formato);
  }

  @Put(':id/linea-grafica/:formato')
  async guardar(
    @Param('id') id: string,
    @Param('formato') formato: string,
    // El parámetro se tipa `Record<string, unknown>` (NO `DocumentoCapasDto`)
    // a propósito — es lo que hace posible el `forbidNonWhitelisted` de esta
    // ruta (Restricción #2 de la Task 3).
    //
    // El ValidationPipe GLOBAL de main.ts (`transform: true, whitelist:
    // true`, SIN forbidNonWhitelisted) corre SIEMPRE antes que cualquier
    // pipe de ruta o de parámetro — confirmado leyendo
    // @nestjs/core/router/router-execution-context.js
    // (`pipes.concat(paramPipes)`: los pipes globales/de clase/de método van
    // primero en el array que `PipesConsumer.apply` reduce en orden) y
    // verificado con un boot real (ver el test de este archivo). Si este
    // parámetro se tipara como la clase `DocumentoCapasDto`, el pipe global
    // ya la habría transformado y "whitelisteado" —una capa con `animacion`
    // pierde esa clave en SILENCIO— antes de que el pipe de acá abajo
    // tuviera la oportunidad de rechazarla: exactamente el bug que la
    // revisión de la Task 2 encontró.
    //
    // Con el parámetro tipado como `Object` en runtime (lo que TypeScript
    // refleja para `Record<string, unknown>`), `ValidationPipe.toValidate()`
    // excluye `Object` de su lista de tipos "a validar" y el pipe global
    // devuelve el body CRUDO, sin tocarlo. El pipe explícito de abajo —con
    // `expectedType: DocumentoCapasDto` forzando el metatype real— es
    // entonces el ÚNICO que corre transform+validate sobre el body, con
    // `forbidNonWhitelisted: true` activo: cualquier clave que no esté en el
    // contrato (incluida `animacion`, anidada dentro de una capa) da 400 con
    // "property X should not exist" en vez de desaparecer.
    @Body(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
        expectedType: DocumentoCapasDto,
      }),
    )
    body: Record<string, unknown>,
  ): Promise<{ capas: Capa[]; capas_editadas_en: Date }> {
    validarFormatoBucket(formato);
    // El pipe de arriba ya validó la FORMA completa contra
    // DocumentoCapasDto (incluido el rechazo de claves de más); acá solo se
    // recupera el tipo para que el resto del método sea legible. `guardar`
    // corre después las reglas de NEGOCIO (validarCapas).
    const dto = body as unknown as DocumentoCapasDto;
    return this.capasService.guardar(id, formato, dto.capas as unknown as Capa[]);
  }

  // Arranca `:formato` (destino) desde `:origen`, reescalando entre los dos
  // lienzos canónicos — Task 5. Los DOS parámetros de formato pasan por el
  // mismo chequeo de los siete buckets: un `:origen` inválido no debería
  // llegar a `CapasService.copiarDesde` a gastar una consulta a Mongo antes
  // de fallar.
  @Post(':id/linea-grafica/:formato/copiar-desde/:origen')
  async copiarDesde(
    @Param('id') id: string,
    @Param('formato') formato: string,
    @Param('origen') origen: string,
  ): Promise<DocumentoCapas> {
    validarFormatoBucket(formato);
    validarFormatoBucket(origen);
    return this.capasService.copiarDesde(id, formato, origen);
  }
}
