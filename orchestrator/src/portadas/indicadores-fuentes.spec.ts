import {
  COORDENADAS_POR_REGION,
  formatearClima,
  estadoDeClima,
  mapearClimaPorRegion,
  parsearIndicadoresBcb,
  urlOpenMeteo,
} from './indicadores-fuentes';

// Recorte real del HTML que sirve https://www.bcb.gob.bo/ (4 de agosto de
// 2026): los dos valores vienen renderizados del server, no los pinta JS.
const HTML_BCB = `
<section class="bcb-kpi2">
  <article class="bcb-kpi2-card is-tc-oficial">
    <div class="bcb-kpi2-hd"><p class="bcb-kpi2-name">Tipo de cambio oficial</p></div>
    <div class="bcb-kpi2-body"><div class="bcb-tco-value"><div class="bcb-tco-amount">
      <span class="bcb-tco-num">12,08</span>
    </div></div></div>
  </article>
  <article class="bcb-kpi2-card is-multi">
    <div class="bcb-row"><div class="bcb-lbl">MVDOL</div><div class="bcb-val sm"> 0,74 </div></div>
  </article>
  <article class="bcb-kpi2-card is-single">
    <div class="bcb-kpi2-hd"><p class="bcb-kpi2-name">Unidad de fomento a la vivienda</p></div>
    <div class="bcb-kpi2-body"><div class="bcb-single"><div class="bcb-lbl">UFV</div>
      <div class="bcb-val sm"><span class="bcb-val-money"><span class="bcb-cur">Bs</span>3,32315</span></div>
    </div></div>
  </article>
</section>`;

describe('indicadores-fuentes', () => {
  describe('parsearIndicadoresBcb', () => {
    it('saca el tipo de cambio oficial y la UFV del HTML real del BCB', () => {
      expect(parsearIndicadoresBcb(HTML_BCB)).toEqual({ dolarOficial: '12,08', ufv: '3,32315' });
    });

    // Preferimos quedarnos sin dato (el job conserva el valor anterior) antes
    // que imprimir en portada un número de otra cosa.
    it('devuelve undefined si cambia la maqueta, en vez de agarrar cualquier número', () => {
      const otraMaqueta = HTML_BCB.replace('bcb-kpi2-card is-tc-oficial', 'bcb-card-nueva').replace(
        'Unidad de fomento a la vivienda',
        'UFV del día',
      );

      expect(parsearIndicadoresBcb(otraMaqueta)).toEqual({
        dolarOficial: undefined,
        ufv: undefined,
      });
    });

    it('no confunde la UFV con el MVDOL de la tarjeta de al lado', () => {
      expect(parsearIndicadoresBcb(HTML_BCB).ufv).not.toBe('0,74');
    });
  });

  describe('clima', () => {
    it('formatea máxima y mínima como "15°/-1°", enteras', () => {
      expect(formatearClima(15.1, -1.2)).toBe('15°/-1°');
    });

    // La respuesta multi-coordenada de Open-Meteo es un array en el mismo
    // orden pedido: si se emparejara mal, cada ciudad saldría con el clima de
    // otra y nadie lo notaría en el log.
    it('empareja cada región con su entrada por posición', () => {
      const respuesta = [
        {
          daily: {
            time: ['2026-08-06', '2026-08-07'],
            temperature_2m_max: [15.1, 16],
            temperature_2m_min: [-1.2, 0],
            weather_code: [0, 61],
          },
        },
        {
          daily: {
            time: ['2026-08-06'],
            temperature_2m_max: [30.4],
            temperature_2m_min: [19.8],
            weather_code: [3],
          },
        },
      ];

      expect(mapearClimaPorRegion(['La Paz', 'Santa Cruz'], respuesta)).toEqual({
        'La Paz': {
          hoy: '15°/-1°',
          semana: [
            { dia: 'JUE', max: 15, min: -1, codigo: 0 },
            { dia: 'VIE', max: 16, min: 0, codigo: 61 },
          ],
        },
        'Santa Cruz': {
          hoy: '30°/20°',
          semana: [{ dia: 'JUE', max: 30, min: 20, codigo: 3 }],
        },
      });
    });

    it('omite la región cuya entrada vino incompleta, sin romper las demás', () => {
      const respuesta = [
        {
          daily: {
            time: ['2026-08-06'],
            temperature_2m_max: [15.1],
            temperature_2m_min: [-1.2],
            weather_code: [0],
          },
        },
        { daily: {} },
      ];

      const clima = mapearClimaPorRegion(['La Paz', 'Beni'], respuesta);

      expect(Object.keys(clima)).toEqual(['La Paz']);
      expect(clima['La Paz'].hoy).toBe('15°/-1°');
    });

    it('acepta la respuesta de una sola coordenada, que viene como objeto suelto', () => {
      const respuesta = {
        daily: {
          time: ['2026-08-06'],
          temperature_2m_max: [22],
          temperature_2m_min: [8],
          weather_code: [0],
        },
      };

      expect(mapearClimaPorRegion(['Tarija'], respuesta).Tarija.hoy).toBe('22°/8°');
    });

    // El día se saca de `daily.time`, no de la posición en el array: la serie
    // puede empezar cualquier día. Y se lee a mediodía UTC — con medianoche,
    // en La Paz (UTC-4) cae el día anterior y TODAS las etiquetas se corren.
    it('etiqueta cada día con el nombre que le corresponde a su fecha', () => {
      const respuesta = {
        daily: {
          time: ['2026-08-06', '2026-08-07', '2026-08-08', '2026-08-09'],
          temperature_2m_max: [15, 16, 17, 18],
          temperature_2m_min: [1, 2, 3, 4],
          weather_code: [0, 0, 0, 0],
        },
      };

      const semana = mapearClimaPorRegion(['La Paz'], respuesta)['La Paz'].semana;

      expect(semana.map((d) => d.dia)).toEqual(['JUE', 'VIE', 'SÁB', 'DOM']);
    });

    it('el clima del día sale del primer día de la serie semanal, no de otra consulta', () => {
      const respuesta = {
        daily: {
          time: ['2026-08-06', '2026-08-07'],
          temperature_2m_max: [15.1, 40],
          temperature_2m_min: [-1.2, 30],
          weather_code: [0, 0],
        },
      };

      expect(mapearClimaPorRegion(['La Paz'], respuesta)['La Paz'].hoy).toBe('15°/-1°');
    });

    it('arma la URL con las coordenadas en el orden de las regiones pedidas, pidiendo la semana', () => {
      const url = new URL(urlOpenMeteo(['Cochabamba', 'Pando']));

      expect(url.searchParams.get('latitude')).toBe('-17.39,-11.03');
      expect(url.searchParams.get('longitude')).toBe('-66.16,-68.77');
      expect(url.searchParams.get('timezone')).toBe('America/La_Paz');
      // El documento editorial pide clima SEMANAL, no el del día.
      expect(url.searchParams.get('forecast_days')).toBe('7');
      expect(url.searchParams.get('daily')).toContain('weather_code');
    });

    // Un glifo que la fuente del contenedor de jsreport no tenga sale como
    // rectángulo vacío, y eso no se ve hasta mirar la portada ya rasterizada.
    // Por eso el estado del tiempo es una palabra, no un símbolo.
    it('el estado del clima es texto plano: ni emojis ni dingbats', () => {
      for (const codigo of [0, 2, 3, 45, 61, 71, 80, 95]) {
        const estado = estadoDeClima(codigo);
        expect(estado).not.toBe('');
        expect(/^[A-Za-zÁÉÍÓÚÑáéíóúñ ]+$/.test(estado)).toBe(true);
      }
    });

    it('traduce los códigos WMO a estados distintos y reconocibles', () => {
      expect(estadoDeClima(0)).toBe('Sol');
      expect(estadoDeClima(3)).toBe('Cubierto');
      expect(estadoDeClima(61)).toBe('Lluvia');
      expect(estadoDeClima(95)).toBe('Tormenta');
    });
  });

  // El Alto tiene coordenada propia a propósito: 400m más alto que el centro
  // de La Paz, su mínima difiere de verdad.
  it('cubre las 10 regiones con página, El Alto incluida y distinta de La Paz', () => {
    expect(Object.keys(COORDENADAS_POR_REGION)).toHaveLength(10);
    expect(COORDENADAS_POR_REGION['El Alto']).not.toEqual(COORDENADAS_POR_REGION['La Paz']);
  });
});
