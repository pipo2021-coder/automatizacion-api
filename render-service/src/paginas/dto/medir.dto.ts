import { IsNotEmpty, IsString } from 'class-validator';

// Body de POST /paginas/:id/linea-grafica/:formato/medir — el editor manda
// el texto crudo que el usuario está escribiendo (con emojis, sin wrap) y
// el id de la capa de texto contra la que hay que medirlo (para sacar
// fuente/tamano/w/lineas de la geometría ya guardada). Sin reglas de
// negocio acá: la única regla de forma es "no vacío", el resto (que la capa
// exista, que sea de texto) lo valida el controller contra el documento
// real.
export class MedirDto {
  @IsString()
  @IsNotEmpty()
  capaId: string;

  @IsString()
  @IsNotEmpty()
  texto: string;
}
