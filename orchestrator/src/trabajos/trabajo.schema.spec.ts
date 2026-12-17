import { TrabajoSchema } from './trabajo.schema';

describe('TrabajoSchema', () => {
  it('acepta los estados de descarga en el enum de estado_general', () => {
    const path = TrabajoSchema.path('estado_general') as unknown as {
      enumValues: string[];
    };
    expect(path.enumValues).toEqual(
      expect.arrayContaining(['descargando', 'error_descarga']),
    );
  });

  it('input_path ya no es requerido (trabajo desde URL aún no tiene archivo)', () => {
    expect(TrabajoSchema.path('input_path').isRequired).toBeFalsy();
  });

  it('declara origen_url y plataforma_origen opcionales', () => {
    expect(TrabajoSchema.path('origen_url')).toBeDefined();
    expect(TrabajoSchema.path('origen_url').isRequired).toBeFalsy();
    const plat = TrabajoSchema.path('plataforma_origen') as unknown as {
      enumValues: string[];
    };
    expect(plat.enumValues).toEqual(
      expect.arrayContaining(['tiktok', 'facebook', 'instagram']),
    );
  });
});
