import { BadRequestException } from '@nestjs/common';
import { validarFormatoBucket } from './validar-formato-bucket';

describe('validarFormatoBucket', () => {
  it.each(['vertical', 'horizontal', 'square', 'vertical_foto', 'ventana_horizontal', 'ventana_square', 'ventana_foto'])(
    'acepta el bucket "%s" (uno de los siete, no solo los 4 físicos)',
    (formato) => {
      expect(() => validarFormatoBucket(formato)).not.toThrow();
    },
  );

  it('rechaza un formato fuera de los siete buckets con BadRequestException', () => {
    expect(() => validarFormatoBucket('diagonal')).toThrow(BadRequestException);
  });
});
