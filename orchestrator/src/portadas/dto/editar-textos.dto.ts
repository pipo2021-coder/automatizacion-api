import { IsDefined, IsObject } from 'class-validator';

// La forma fina de cada campo (texto vs lista, cantidad, máximo) depende del
// template del slot, que class-validator no conoce: eso lo valida
// `validarCampos` en el service, contra el SlotTemplate real. Acá solo se
// asegura que venga un objeto.
export class EditarTextosDto {
  @IsDefined({ message: 'Falta "campos"' })
  @IsObject({ message: '"campos" tiene que ser un objeto de clave -> texto' })
  campos: Record<string, string | string[] | null>;
}
