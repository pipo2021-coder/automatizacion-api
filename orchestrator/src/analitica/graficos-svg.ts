// Gráficos como SVG armado a mano. Sin librerías de charting y sin CDN a
// propósito: el HTML lo rasteriza Chrome dentro del contenedor de jsreport, y
// una portada/reporte no puede depender de que ese contenedor tenga salida a
// internet para dibujar una línea (mismo criterio que las imágenes embebidas
// como data URI en las portadas).

export interface PuntoGrafico {
  etiqueta: string;
  valor: number;
}

const ALTO = 180;
const ANCHO = 720;
const MARGEN = { arriba: 12, abajo: 26, izq: 46, der: 8 };

function escalaY(valores: number[]): { maximo: number; y: (valor: number) => number } {
  // El techo nunca es 0: una serie toda en cero dibujaría una división por cero
  // y el SVG saldría con "NaN" en los atributos, que Chrome ignora en silencio.
  const maximo = Math.max(1, ...valores);
  const alto = ALTO - MARGEN.arriba - MARGEN.abajo;
  return { maximo, y: (valor) => MARGEN.arriba + alto - (valor / maximo) * alto };
}

function escapar(texto: string): string {
  return texto
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Línea de evolución (30 días). Marca solo la primera, la última y la fecha
// del pico: 30 etiquetas ilegibles no son un eje, son ruido.
export function graficoDeLinea(puntos: PuntoGrafico[], color = '#1d4ed8'): string {
  if (puntos.length === 0) return svgVacio('Sin datos en el período');
  const { maximo, y } = escalaY(puntos.map((p) => p.valor));
  const anchoUtil = ANCHO - MARGEN.izq - MARGEN.der;
  const x = (i: number) => MARGEN.izq + (puntos.length === 1 ? anchoUtil / 2 : (i / (puntos.length - 1)) * anchoUtil);

  const linea = puntos.map((p, i) => `${i === 0 ? 'M' : 'L'} ${x(i).toFixed(1)} ${y(p.valor).toFixed(1)}`).join(' ');
  const area = `${linea} L ${x(puntos.length - 1).toFixed(1)} ${ALTO - MARGEN.abajo} L ${x(0).toFixed(1)} ${ALTO - MARGEN.abajo} Z`;
  const indicePico = puntos.reduce((mejor, p, i) => (p.valor > puntos[mejor].valor ? i : mejor), 0);
  const etiquetas = [0, indicePico, puntos.length - 1].filter((v, i, a) => a.indexOf(v) === i);

  return `<svg viewBox="0 0 ${ANCHO} ${ALTO}" xmlns="http://www.w3.org/2000/svg" class="grafico">
  ${lineasGuia(maximo, y)}
  <path d="${area}" fill="${color}" fill-opacity="0.10"/>
  <path d="${linea}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round"/>
  <circle cx="${x(indicePico).toFixed(1)}" cy="${y(puntos[indicePico].valor).toFixed(1)}" r="3.5" fill="${color}"/>
  ${etiquetas
    .map(
      (i) =>
        `<text x="${x(i).toFixed(1)}" y="${ALTO - 8}" text-anchor="middle" class="eje">${escapar(puntos[i].etiqueta)}</text>`,
    )
    .join('\n  ')}
</svg>`;
}

// Barras horizontales: para rankings (medios, canales, dispositivos), donde el
// nombre es largo y en barras verticales no entra.
export function graficoDeBarras(puntos: PuntoGrafico[], color = '#1d4ed8'): string {
  if (puntos.length === 0) return svgVacio('Sin datos en el período');
  const alturaFila = 22;
  const alto = puntos.length * alturaFila + 8;
  const anchoEtiqueta = 150;
  const anchoUtil = ANCHO - anchoEtiqueta - 60;
  const maximo = Math.max(1, ...puntos.map((p) => p.valor));

  const filas = puntos
    .map((p, i) => {
      const ancho = Math.max(1, (p.valor / maximo) * anchoUtil);
      const y = i * alturaFila + 4;
      return `<g>
    <text x="0" y="${y + 12}" class="etiqueta">${escapar(recortar(p.etiqueta, 26))}</text>
    <rect x="${anchoEtiqueta}" y="${y}" width="${ancho.toFixed(1)}" height="14" rx="3" fill="${color}" fill-opacity="0.85"/>
    <text x="${(anchoEtiqueta + ancho + 6).toFixed(1)}" y="${y + 12}" class="valor">${p.valor.toLocaleString('es-BO')}</text>
  </g>`;
    })
    .join('\n  ');

  return `<svg viewBox="0 0 ${ANCHO} ${alto}" xmlns="http://www.w3.org/2000/svg" class="grafico">
  ${filas}
</svg>`;
}

// Columnas verticales: para series con muchas categorías cortas y ordenadas
// (las 24 horas del día), donde las barras horizontales darían una página
// entera de filas.
export function graficoDeColumnas(puntos: PuntoGrafico[], color = '#1d4ed8'): string {
  if (puntos.length === 0) return svgVacio('Sin datos en el período');
  const { maximo, y } = escalaY(puntos.map((p) => p.valor));
  const anchoUtil = ANCHO - MARGEN.izq - MARGEN.der;
  const paso = anchoUtil / puntos.length;
  const anchoBarra = Math.max(2, paso * 0.62);
  const base = ALTO - MARGEN.abajo;
  const indicePico = puntos.reduce((mejor, p, i) => (p.valor > puntos[mejor].valor ? i : mejor), 0);

  const barras = puntos
    .map((p, i) => {
      const x = MARGEN.izq + i * paso + (paso - anchoBarra) / 2;
      const alto = Math.max(0, base - y(p.valor));
      // Solo se etiqueta una de cada tres para que el eje no se amontone; el
      // pico siempre lleva etiqueta porque es el dato que se busca.
      const etiqueta =
        i % 3 === 0 || i === indicePico
          ? `<text x="${(x + anchoBarra / 2).toFixed(1)}" y="${ALTO - 8}" text-anchor="middle" class="eje">${escapar(p.etiqueta)}</text>`
          : '';
      return `<rect x="${x.toFixed(1)}" y="${y(p.valor).toFixed(1)}" width="${anchoBarra.toFixed(1)}" height="${alto.toFixed(1)}" rx="2" fill="${color}" fill-opacity="${i === indicePico ? 1 : 0.6}"/>${etiqueta}`;
    })
    .join('\n  ');

  return `<svg viewBox="0 0 ${ANCHO} ${ALTO}" xmlns="http://www.w3.org/2000/svg" class="grafico">
  ${lineasGuia(maximo, y)}
  ${barras}
</svg>`;
}

function lineasGuia(maximo: number, y: (valor: number) => number): string {
  return [0, 0.5, 1]
    .map((fraccion) => {
      const valor = maximo * fraccion;
      const posicion = y(valor).toFixed(1);
      return `<line x1="${MARGEN.izq}" y1="${posicion}" x2="${ANCHO - MARGEN.der}" y2="${posicion}" class="guia"/>
  <text x="${MARGEN.izq - 6}" y="${(Number(posicion) + 3).toFixed(1)}" text-anchor="end" class="eje">${Math.round(valor).toLocaleString('es-BO')}</text>`;
    })
    .join('\n  ');
}

function svgVacio(mensaje: string): string {
  return `<svg viewBox="0 0 ${ANCHO} 60" xmlns="http://www.w3.org/2000/svg" class="grafico">
  <text x="${ANCHO / 2}" y="34" text-anchor="middle" class="vacio">${escapar(mensaje)}</text>
</svg>`;
}

function recortar(texto: string, maximo: number): string {
  return texto.length <= maximo ? texto : `${texto.slice(0, maximo - 1).trimEnd()}…`;
}
