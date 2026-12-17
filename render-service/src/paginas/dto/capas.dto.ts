// `@Type()` de class-transformer necesita el polyfill de metadata de
// reflect-metadata para leer el tipo de diseño de cada propiedad. NestJS lo
// carga como efecto colateral al arrancar la app (`@nestjs/core`), pero este
// archivo también se importa fuera de ese bootstrap (este mismo spec), donde
// nadie más lo carga — sin esta línea, `Reflect.getMetadata` no existe y el
// `@Type` sobre `EfectosDto`/`RellenoDto`/etc. explota al definir la clase.
import 'reflect-metadata';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDefined,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  Validate,
  ValidateNested,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import type { PlacaTipo, ZonaAlign } from '../../render/capas/capa.types';

// Los DTOs validan FORMA: que los campos existan, sean del tipo correcto y
// no haya nada de más. Las reglas de negocio (exactamente una capa de
// contenido, un título, ids únicos, archivos que existan, `animacion` y
// `efectos` donde no van) las valida `validarCapas`, y las dos corren en
// ese orden. No duplicar reglas entre los dos lados: la de forma no puede
// mirar el conjunto y la de negocio no debería estar parseando strings.

// Los siete tipos de capa válidos — usado tanto para validar el discriminante
// explícitamente (ver TIPOS_CAPA_VALIDOS abajo) como fuente única del listado.
const TIPOS_CAPA_VALIDOS = [
  'imagen',
  'forma',
  'texto_fijo',
  'contenido',
  'titulo',
  'bajada',
  'chip',
] as const;

export class SombraDto {
  @IsNumber() dx: number;
  @IsNumber() dy: number;
  @IsNumber() desenfoque: number;
  @IsString() color: string;
  // `capa.types.ts::Efectos.sombra.alfa` es `number` sin rango declarado.
  // El rango 0..1 acá es una adición deliberada de este DTO (mismo criterio
  // que el resto de los `alfa` del documento), no un espejo de ese tipo.
  @IsNumber() @Min(0) @Max(1) alfa: number;
}

export class EfectosDto {
  @IsOptional() @ValidateNested() @Type(() => SombraDto) sombra?: SombraDto;
  @IsOptional() @IsNumber() @Min(0) desenfoque?: number;
}

export class TransicionDto {
  @IsIn(['aparecer', 'deslizar']) tipo: 'aparecer' | 'deslizar';

  // La coherencia entre `tipo` y `desde` (obligatorio con 'deslizar',
  // prohibido con 'aparecer') la decide `validarCapas`, no el DTO: es una
  // regla de NEGOCIO y vive de un solo lado, igual que el resto.
  @IsOptional()
  @IsIn(['izquierda', 'derecha', 'arriba', 'abajo'])
  desde?: 'izquierda' | 'derecha' | 'arriba' | 'abajo';

  @IsNumber() retardo_ms: number;
  @IsNumber() duracion_ms: number;
}

export class AnimacionDto {
  @IsOptional() @ValidateNested() @Type(() => TransicionDto) entrada?: TransicionDto;
  @IsOptional() @ValidateNested() @Type(() => TransicionDto) salida?: TransicionDto;
}

export abstract class CapaBaseDto {
  // `id` termina interpolado sin parser en el SVG de la plancha —como
  // prefijo de `prefijarIds`, como `${id}__grad`/`${id}__fx` de
  // plancha-svg.ts— para armar ids de `<linearGradient>`/`<filter>` y sus
  // referencias `url(#…)`. `plancha-svg.ts` ahora escapa esos puntos con
  // `escaparXml`, pero esa es la segunda defensa: esta restringe el juego de
  // caracteres a lo que un id de SVG puede ser sin ambigüedad, para que ni
  // siquiera haga falta escapar (y para que un documento ya guardado en
  // Mongo con un id "raro" no pueda colarse por acá — un DTO nuevo no
  // protege datos viejos, pero si nadie puede escribir un id inválido de
  // acá en más, la superficie se achica).
  @IsString() @Matches(/^[A-Za-z0-9_-]+$/) id: string;
  @IsString() nombre: string;
  @IsBoolean() visible: boolean;
  @IsBoolean() bloqueada: boolean;
  @IsNumber() x: number;
  @IsNumber() y: number;
  @IsNumber() w: number;
  @IsNumber() h: number;
  @IsOptional() @IsNumber() @Min(0) @Max(1) opacidad?: number;
  @IsOptional() @IsNumber() rotacion?: number;
  @IsOptional() @ValidateNested() @Type(() => EfectosDto) efectos?: EfectosDto;

  // Va en la BASE y no en cada subclase: la animacion se permite en todos los
  // tipos menos `contenido`, y esa excepcion la aplica `validarCapas`. Ojo con
  // la asimetria: `efectos` esta prohibido en las capas de TEXTO y `animacion`
  // no — son dos campos parecidos con reglas opuestas.
  @IsOptional() @ValidateNested() @Type(() => AnimacionDto) animacion?: AnimacionDto;

  // Discriminante espejo: `@Type(..., { discriminator })` de class-transformer
  // ignora en SILENCIO un `tipo` que no esté en `subTypes` y deja la instancia
  // como esta clase base — sin este campo, un tipo desconocido (p.ej. "humo")
  // pasa la validación igual porque nunca llega a activarse ningún `@IsIn`
  // específico de subclase. Declarado acá (no en cada subclase) para que
  // corra siempre, incluso cuando el discriminador no resolvió ninguna.
  // Comprobado manualmente: sin este campo, "rechaza un tipo de capa
  // desconocido" pasaba con 0 errores (test verde por el motivo equivocado).
  @IsIn(TIPOS_CAPA_VALIDOS)
  tipo: (typeof TIPOS_CAPA_VALIDOS)[number];
}

export class CapaImagenDto extends CapaBaseDto {
  @IsIn(['imagen']) declare tipo: 'imagen';
  @IsString() archivo: string;
  @IsIn(['contener', 'estirar']) ajuste: 'contener' | 'estirar';
}

export class StopDto {
  @IsNumber() @Min(0) @Max(1) offset: number;
  @IsString() color: string;
  @IsOptional() @IsNumber() @Min(0) @Max(1) alfa?: number;
}

// `Relleno` (capa.types.ts:64-70) es una unión discriminada REAL, no un
// objeto con todo opcional: la rama 'solido' exige `color` (y prohíbe
// `angulo`/`stops`, que ni existen en ese lado del tipo); la rama
// 'degradado' exige `angulo` + `stops` (y prohíbe `color`/`alfa`, que
// tampoco existen ahí). Antes este DTO dejaba los cuatro campos opcionales
// sin condición, así que un `{modo:'solido'}` sin color, un
// `{modo:'degradado'}` sin stops/angulo, o una mezcla sin sentido como
// `{modo:'solido', color, stops}` validaban con 0 errores — y
// `validarCapas` (`validar-capas.ts:96`, `capa.relleno.stops.length`)
// revienta con un TypeError sobre `stops` indefinido en vez de devolver un
// 400 prolijo. La requeridad-por-rama es FORMA (no cuenta nada del
// documento completo), así que va acá.
//
// `@ValidateIf` de class-validator no compone bien cuando se apila dos
// veces sobre el MISMO campo con condiciones opuestas (una gana, no las
// dos) — por eso la regla completa vive en un solo validador, sobre el
// campo discriminante (`modo`), con acceso al objeto entero vía
// `args.object`. Los otros campos (`color`, `alfa`, `angulo`, `stops`)
// se quedan con validación de FORMA simple e incondicional (si vienen,
// tienen que tener el tipo correcto) — la pertenencia a una rama u otra la
// decide únicamente este validador, en un solo lugar.
@ValidatorConstraint({ name: 'formaDeRelleno', async: false })
class FormaDeRellenoConstraint implements ValidatorConstraintInterface {
  validate(_valor: unknown, args: ValidationArguments): boolean {
    const r = args.object as RellenoDto;
    if (r.modo === 'solido') {
      if (typeof r.color !== 'string') return false;
      if (r.angulo !== undefined || r.stops !== undefined) return false;
      return true;
    }
    if (r.modo === 'degradado') {
      if (typeof r.angulo !== 'number') return false;
      // Solo forma (es un array): la cardinalidad real ("al menos dos
      // stops") ya la exige `validarCapas` — no duplicar esa regla acá.
      if (!Array.isArray(r.stops)) return false;
      if (r.color !== undefined || r.alfa !== undefined) return false;
      return true;
    }
    // `modo` inválido ya lo rechaza el `@IsIn` de al lado; no repetir el
    // error acá con otro mensaje para el mismo defecto.
    return true;
  }

  defaultMessage(): string {
    return "relleno no tiene la forma esperada para su 'modo' (solido: requiere color, no admite angulo/stops; degradado: requiere angulo y stops, no admite color/alfa).";
  }
}

export class RellenoDto {
  @IsIn(['solido', 'degradado'])
  @Validate(FormaDeRellenoConstraint)
  modo: 'solido' | 'degradado';
  @IsOptional() @IsString() color?: string;
  @IsOptional() @IsNumber() @Min(0) @Max(1) alfa?: number;
  @IsOptional() @IsNumber() angulo?: number;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => StopDto)
  stops?: StopDto[];
}

export class CapaFormaDto extends CapaBaseDto {
  @IsIn(['forma']) declare tipo: 'forma';
  // `@ValidateNested()` sola no aporta nada cuando la clave 'relleno'
  // está AUSENTE del payload: `ValidationExecutor` corta la validación
  // anidada apenas `value === undefined`, así que una capa `forma` sin
  // `relleno` validaba con 0 errores y después reventaba en
  // `validarCapas`/`plancha-svg.ts` con un TypeError sobre `.modo` de
  // `undefined`. `@IsDefined()` exige la clave; `null` y los valores que
  // no son objeto ya los rechazaba `@ValidateNested()` por su cuenta.
  @IsDefined()
  @ValidateNested()
  @Type(() => RellenoDto)
  relleno: RellenoDto;
  @IsOptional() @IsNumber() @Min(0) radio?: number;
}

export class CapaTextoFijoDto extends CapaBaseDto {
  @IsIn(['texto_fijo']) declare tipo: 'texto_fijo';
  @IsString() texto: string;
  @IsString() fuente: string;
  @IsNumber() @Min(1) tamano: number;
  @IsString() color: string;
  @IsIn(['izquierda', 'centro']) align: 'izquierda' | 'centro';
}

export class CapaContenidoDto extends CapaBaseDto {
  @IsIn(['contenido']) declare tipo: 'contenido';
  @IsIn(['contener', 'cubrir']) ajuste: 'contener' | 'cubrir';
}

// Los tres tipos de texto dinámico comparten todo salvo el discriminante y
// los campos propios del chip — se hereda en vez de repetir para que no
// puedan divergir.
export abstract class ZonaTextoDto extends CapaBaseDto {
  @IsString() fuente: string;
  @IsNumber() @Min(1) tamano: number;
  @IsString() color: string;
  @IsOptional() @IsNumber() @Min(1) lineas?: number;
  @IsOptional() @IsNumber() @Min(1) interlineado?: number;
  @IsIn(['arriba', 'abajo']) anchor: 'arriba' | 'abajo';
  @IsIn(['izquierda', 'centro', 'derecha']) align: ZonaAlign;
  @IsOptional() @IsIn(['ninguna', 'caja', 'pildora']) placa?: PlacaTipo;
  @IsOptional() @IsString() placa_color?: string;
  // 0..255, NO 0..1: el render hace `fillOpacity = alfa/255`
  // (`plate-svg.ts`). El `alfa` de las capas gráficas sí es 0..1 porque va
  // derecho a `fill-opacity` del SVG — dos escalas distintas en el mismo
  // documento. Estaba en `@Max(1)`, así que las 70 capas reales con
  // `placa_alfa: 255` no se podían guardar desde el editor (400 sin haber
  // tocado ese campo); ver el test de regresión en el spec.
  @IsOptional() @IsNumber() @Min(0) @Max(255) placa_alfa?: number;
  @IsOptional() @IsNumber() @Min(0) placa_pad?: number;
  @IsOptional() @IsNumber() @Min(0) placa_alto?: number;
  @IsOptional() @IsBoolean() halo?: boolean;
  @IsOptional() @IsString() halo_color?: string;
  @IsOptional() @IsNumber() @Min(0) halo_radio?: number;
  @IsOptional() @IsBoolean() mayusculas?: boolean;
  @IsOptional() @IsBoolean() sombra?: boolean;
  @IsOptional() @IsNumber() sombra_dx?: number;
  @IsOptional() @IsNumber() sombra_dy?: number;
  @IsOptional() @IsString() sombra_color?: string;
  // Misma escala que `placa_alfa` (0..255), no la de `opacidad` (0..1).
  @IsOptional() @IsNumber() @Min(0) @Max(255) sombra_alfa?: number;
}

export class CapaTituloDto extends ZonaTextoDto {
  @IsIn(['titulo']) declare tipo: 'titulo';
}

export class CapaBajadaDto extends ZonaTextoDto {
  @IsIn(['bajada']) declare tipo: 'bajada';
}

export class CapaChipDto extends ZonaTextoDto {
  @IsIn(['chip']) declare tipo: 'chip';
  @IsOptional() @IsNumber() @Min(0) pad_x?: number;
  // Ver la nota de `CapaChip.relleno_color` en capa.types.ts: un color
  // (string), sin relación con `RellenoDto` de CapaFormaDto (un objeto).
  @IsOptional() @IsString() relleno_color?: string;
  @IsOptional() @IsNumber() @Min(0) radio?: number;
  @IsOptional() @IsBoolean() cola?: boolean;
  @IsOptional() @IsIn(['fija', 'derecha']) anclaje?: 'fija' | 'derecha';
  @IsOptional() @IsNumber() @Min(0) margen?: number;
  @IsOptional() @IsNumber() @Min(1) max_width?: number;
}

export type CapaDto =
  | CapaImagenDto
  | CapaFormaDto
  | CapaTextoFijoDto
  | CapaContenidoDto
  | CapaTituloDto
  | CapaBajadaDto
  | CapaChipDto;

export class DocumentoCapasDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CapaBaseDto, {
    discriminator: {
      property: 'tipo',
      subTypes: [
        { value: CapaImagenDto, name: 'imagen' },
        { value: CapaFormaDto, name: 'forma' },
        { value: CapaTextoFijoDto, name: 'texto_fijo' },
        { value: CapaContenidoDto, name: 'contenido' },
        { value: CapaTituloDto, name: 'titulo' },
        { value: CapaBajadaDto, name: 'bajada' },
        { value: CapaChipDto, name: 'chip' },
      ],
    },
    keepDiscriminatorProperty: true,
  })
  capas: CapaDto[];
}
