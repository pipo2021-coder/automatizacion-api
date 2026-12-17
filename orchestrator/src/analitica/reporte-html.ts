import { ReporteWeb, SitioDelReporte } from './analitica.service';
import { ParteDeTorta } from './ga-client';
import { graficoDeBarras, graficoDeColumnas, graficoDeLinea } from './graficos-svg';
import { formatearDuracion, formatearEntero, formatearPorcentaje } from './metricas';

// Documento formal de varias páginas para jsreport (chrome-pdf): portada,
// índice, resumen ejecutivo, secciones temáticas y un anexo con una ficha por
// medio. El alto NO es fijo como en las portadas — se usa A4 con saltos de
// página explícitos y numeración por `footerTemplate` de Chrome.
export function construirHtmlReporte(reporte: ReporteWeb): string {
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><style>${ESTILOS}</style></head>
<body>
  ${portada(reporte)}
  ${indice(reporte)}
  ${resumenEjecutivo(reporte)}
  ${seccionAudiencia(reporte)}
  ${seccionContenido(reporte)}
  ${seccionOrigen(reporte)}
  ${seccionGeografia(reporte)}
  ${seccionCuando(reporte)}
  ${seccionRanking(reporte)}
  ${anexo(reporte)}
</body></html>`;
}

// Pie con numeración: Chrome reemplaza pageNumber/totalPages al imprimir.
export const PIE_DE_PAGINA = `<div style="font-family:Arial,sans-serif;font-size:8px;color:#9ca3af;width:100%;padding:0 12mm;display:flex;justify-content:space-between;">
  <span>Reporte web de la red · uso interno</span><span class="pageNumber"></span>
</div>`;

function portada(reporte: ReporteWeb): string {
  const { red } = reporte;
  return `<section class="hoja portada">
  <div class="portada-marca">®RENDERAPP</div>
  <div class="portada-centro">
    <div class="portada-rotulo">Informe de analítica web</div>
    <h1 class="portada-titulo">Red de medios digitales</h1>
    <div class="portada-fecha">Datos del ${fechaLegible(reporte.fecha)}</div>
    <div class="portada-linea"></div>
    <div class="portada-cifras">
      <div><strong>${formatearEntero(red.usuarios.valor)}</strong><span>usuarios</span></div>
      <div><strong>${formatearEntero(red.sesiones.valor)}</strong><span>sesiones</span></div>
      <div><strong>${formatearEntero(red.vistas)}</strong><span>páginas vistas</span></div>
      <div><strong>${reporte.sitios.length}</strong><span>medios</span></div>
    </div>
  </div>
  <div class="portada-pie">Documento generado automáticamente · Google Analytics 4</div>
</section>`;
}

function indice(reporte: ReporteWeb): string {
  const secciones = [
    ['1', 'Resumen ejecutivo'],
    ['2', 'Audiencia y fidelidad'],
    ['3', 'Contenido más leído'],
    ['4', 'Origen del tráfico'],
    ['5', 'Distribución geográfica'],
    ['6', 'Cuándo entra la gente'],
    ['7', 'Ranking de medios'],
    ['8', `Anexo: ficha por medio (${reporte.sitios.length})`],
  ];
  return `<section class="hoja">
  ${cabecera('Contenido')}
  <ol class="indice">
    ${secciones.map(([n, titulo]) => `<li><span class="indice-num">${n}</span>${titulo}</li>`).join('\n    ')}
  </ol>
  <div class="nota-metodo">
    <h3>Nota metodológica</h3>
    <p>Las cifras de portada y de los rankings corresponden al <strong>día completo indicado</strong>
    (el día anterior a la generación del informe): un día en curso no es comparable contra días cerrados.</p>
    <p>Los patrones de comportamiento —origen, geografía, horarios y fidelidad— se miden sobre los
    <strong>últimos 28 días</strong>: con los datos de una sola jornada serían ruido.</p>
    <p>Cada variación se calcula contra el día anterior y contra el <strong>mismo día de la semana
    previa</strong>, porque el tráfico de un medio no se comporta igual un martes que un domingo.
    Un guion (—) indica que no hay base de comparación.</p>
  </div>
</section>`;
}

function resumenEjecutivo(reporte: ReporteWeb): string {
  const { red, sitios } = reporte;
  const lider = sitios[0];
  const conVariacion = sitios.filter((s) => s.usuarios.porcentaje !== null);
  const subio = [...conVariacion].sort((a, b) => (b.usuarios.porcentaje ?? 0) - (a.usuarios.porcentaje ?? 0))[0];
  const bajo = [...conVariacion].sort((a, b) => (a.usuarios.porcentaje ?? 0) - (b.usuarios.porcentaje ?? 0))[0];
  const nota = red.topPaginas[0];
  const recurrentes = porcentajeDe(red.nuevosVsRecurrentes, 'returning');

  return `<section class="hoja">
  ${cabecera('1 · Resumen ejecutivo')}
  <div class="tarjetas">
    ${tarjeta('Usuarios del día', formatearEntero(red.usuarios.valor), `${formatearPorcentaje(red.usuarios.porcentaje)} vs. día anterior`, red.usuarios.porcentaje)}
    ${tarjeta('vs. misma jornada semanal', formatearPorcentaje(red.usuariosVsSemana.porcentaje), `${formatearEntero(red.usuariosVsSemana.anterior)} aquel día`, red.usuariosVsSemana.porcentaje)}
    ${tarjeta('Usuarios nuevos', `${porcentaje(red.usuariosNuevos, red.usuarios.valor)}`, `${formatearEntero(red.usuariosNuevos)} de ${formatearEntero(red.usuarios.valor)}`, null)}
    ${tarjeta('Notas publicadas', formatearEntero(red.publicaciones.total), `${formatearEntero(red.publicaciones.automaticas)} automáticas · ${formatearEntero(red.publicaciones.manuales)} manuales`, null)}
  </div>

  <h2>Lectura del día</h2>
  <ul class="puntos">
    ${lider ? `<li><strong>${escapar(lider.nombre)}</strong> encabezó la red con ${formatearEntero(lider.totales.usuarios)} usuarios (${porcentaje(lider.totales.usuarios, red.usuarios.valor)} del total).</li>` : ''}
    ${subio && (subio.usuarios.porcentaje ?? 0) > 0 ? `<li>El mayor crecimiento fue de <strong>${escapar(subio.nombre)}</strong>, ${formatearPorcentaje(subio.usuarios.porcentaje)} respecto del día anterior.</li>` : ''}
    ${bajo && (bajo.usuarios.porcentaje ?? 0) < 0 ? `<li>La caída más pronunciada fue la de <strong>${escapar(bajo.nombre)}</strong>, ${formatearPorcentaje(bajo.usuarios.porcentaje)}.</li>` : ''}
    ${nota ? `<li>La nota más leída de toda la red fue <em>«${escapar(recortar(nota.titulo, 70))}»</em>, de ${escapar(nota.medio)}, con ${formatearEntero(nota.vistas)} vistas.</li>` : ''}
    ${recurrentes !== null ? `<li>El ${recurrentes} del público de los últimos 28 días son lectores que <strong>vuelven</strong>.</li>` : ''}
    ${red.publicaciones.total > 0 ? `<li>Se publicaron <strong>${formatearEntero(red.publicaciones.total)}</strong> notas en la red: ${formatearEntero(red.publicaciones.automaticas)} del sistema automático y ${formatearEntero(red.publicaciones.manuales)} cargadas a mano (${porcentaje(red.publicaciones.automaticas, red.publicaciones.total)} automáticas).</li>` : '<li>No se publicó ninguna nota en la red ese día.</li>'}
    ${reporte.sinDatos.length > 0 ? `<li class="alerta-linea">${reporte.sinDatos.length} sitio(s) no devolvieron datos (detalle al final del informe).</li>` : ''}
  </ul>

  <h2>Evolución de la red · últimos 30 días</h2>
  ${graficoDeLinea(red.serie30.map((p) => ({ etiqueta: p.fecha.slice(5), valor: p.usuarios })))}

  <div class="proyeccion">
    <strong>Acumulado del mes:</strong> ${formatearEntero(red.acumuladoMes)} usuarios.
    ${red.proyeccionMes !== null ? `Al ritmo actual el mes cerraría cerca de <strong>${formatearEntero(red.proyeccionMes)}</strong>.` : ''}
    <span class="aviso">Proyección por ritmo, no pronóstico: reparte lo acumulado entre los días transcurridos
    y lo extiende. Una sola nota que se viralice la modifica por completo.</span>
  </div>
</section>`;
}

function seccionAudiencia(reporte: ReporteWeb): string {
  const { red } = reporte;
  const filas = reporte.sitios
    .map(
      (s) => `<tr>
      <td>${escapar(s.nombre)}</td>
      <td class="num">${formatearEntero(s.totales.usuarios)}</td>
      <td class="num">${porcentaje(s.totales.usuariosNuevos, s.totales.usuarios)}</td>
      <td class="num">${(s.totales.tasaInteraccion * 100).toFixed(0)}%</td>
      <td class="num">${formatearDuracion(s.totales.duracionMediaSegundos)}</td>
      <td class="num">${s.totales.vistasPorSesion.toFixed(1)}</td>
    </tr>`,
    )
    .join('\n');

  return `<section class="hoja">
  ${cabecera('2 · Audiencia y fidelidad')}
  <p class="intro">Un medio que crece solo con usuarios nuevos capta clics; uno que además retiene lectores
  construye público. La proporción de recurrentes es el indicador de esa diferencia.</p>
  <h2>Nuevos frente a recurrentes · 28 días</h2>
  ${graficoDeBarras(traducirPartes(red.nuevosVsRecurrentes).slice(0, 4), '#0f766e')}
  <h2>Comportamiento por medio</h2>
  <table class="tabla">
    <thead><tr>
      <th>Medio</th><th class="num">Usuarios</th><th class="num">% nuevos</th>
      <th class="num">Interacción</th><th class="num">Tiempo medio</th><th class="num">Págs./sesión</th>
    </tr></thead>
    <tbody>${filas}</tbody>
  </table>
</section>`;
}

function seccionContenido(reporte: ReporteWeb): string {
  const filas = reporte.red.topPaginas
    .map(
      (p, i) => `<tr>
      <td class="pos">${i + 1}</td>
      <td>${escapar(p.titulo)}<div class="ruta">${escapar(p.ruta)}</div></td>
      <td>${escapar(p.medio)}</td>
      <td class="num">${formatearEntero(p.vistas)}</td>
    </tr>`,
    )
    .join('\n');

  return `<section class="hoja">
  ${cabecera('3 · Contenido más leído')}
  <p class="intro">Las notas más vistas de toda la red en la jornada. Cuando el primer puesto lo ocupa la
  portada de un sitio y no una nota, significa que el tráfico llega a la home y no a un contenido puntual.</p>
  <table class="tabla">
    <thead><tr><th></th><th>Nota</th><th>Medio</th><th class="num">Vistas</th></tr></thead>
    <tbody>${filas || '<tr><td colspan="4">Sin datos en el período</td></tr>'}</tbody>
  </table>

  <h2>Notas publicadas ese día, por origen</h2>
  <p class="intro">«Automáticas» son las que el sistema scrapeó, reescribió y publicó solo; «manuales», las
  que alguien cargó desde la aplicación. Una misma nota publicada en varios sitios cuenta una vez por sitio.</p>
  <table class="tabla">
    <thead><tr>
      <th>Medio</th><th class="num">Automáticas</th><th class="num">Manuales</th>
      <th class="num">Total</th><th class="num">% automático</th>
    </tr></thead>
    <tbody>${
      reporte.sitios
        .map(
          (s) => `<tr>
        <td>${escapar(s.nombre)}</td>
        <td class="num">${formatearEntero(s.publicaciones.automaticas)}</td>
        <td class="num">${formatearEntero(s.publicaciones.manuales)}</td>
        <td class="num">${formatearEntero(s.publicaciones.total)}</td>
        <td class="num">${porcentaje(s.publicaciones.automaticas, s.publicaciones.total)}</td>
      </tr>`,
        )
        .join('\n')
    }
    <tr class="total">
      <td>Total de la red</td>
      <td class="num">${formatearEntero(reporte.red.publicaciones.automaticas)}</td>
      <td class="num">${formatearEntero(reporte.red.publicaciones.manuales)}</td>
      <td class="num">${formatearEntero(reporte.red.publicaciones.total)}</td>
      <td class="num">${porcentaje(reporte.red.publicaciones.automaticas, reporte.red.publicaciones.total)}</td>
    </tr></tbody>
  </table>
</section>`;
}

function seccionOrigen(reporte: ReporteWeb): string {
  const { red } = reporte;
  return `<section class="hoja">
  ${cabecera('4 · Origen del tráfico')}
  <p class="intro">Por dónde llega la gente. El detalle por fuente permite conectar la publicación en redes
  con el tráfico que efectivamente trajo.</p>
  <h2>Canales · jornada</h2>
  ${graficoDeBarras(traducirPartes(red.canales).slice(0, 8), '#1d4ed8')}
  <h2>Fuentes concretas · 28 días</h2>
  ${graficoDeBarras(red.fuentes.map(aPunto), '#4338ca')}
  <h2>Dispositivo</h2>
  ${graficoDeBarras(traducirPartes(red.dispositivos), '#b45309')}
</section>`;
}

function seccionGeografia(reporte: ReporteWeb): string {
  const { red } = reporte;
  return `<section class="hoja">
  ${cabecera('5 · Distribución geográfica')}
  <p class="intro">De qué ciudades entra el público, medido sobre 28 días. Es la forma de verificar si cada
  medio regional está llegando efectivamente a su región.</p>
  <h2>Ciudades</h2>
  ${graficoDeBarras(red.ciudades.map(aPunto), '#0369a1')}
  <h2>Países</h2>
  ${graficoDeBarras(red.paises.map(aPunto), '#0f766e')}
</section>`;
}

function seccionCuando(reporte: ReporteWeb): string {
  const { red } = reporte;
  const mejorHora = maximo(red.porHora);
  const mejorDia = maximo(red.porDiaDeSemana);

  return `<section class="hoja">
  ${cabecera('6 · Cuándo entra la gente')}
  <p class="intro">Distribución del tráfico por hora y por día de la semana en los últimos 28 días. Sirve para
  decidir a qué hora conviene publicar.</p>
  <div class="destacados">
    ${mejorHora ? `<div class="destacado"><span>Hora de mayor tráfico</span><strong>${etiquetaHora(mejorHora.nombre)}</strong></div>` : ''}
    ${mejorDia ? `<div class="destacado"><span>Día más fuerte</span><strong>${nombreDia(mejorDia.nombre)}</strong></div>` : ''}
  </div>
  <h2>Por hora del día</h2>
  ${graficoDeColumnas(red.porHora.map((p) => ({ etiqueta: etiquetaHora(p.nombre), valor: p.sesiones })), '#1d4ed8')}
  <h2>Por día de la semana</h2>
  ${graficoDeBarras(red.porDiaDeSemana.map((p) => ({ etiqueta: nombreDia(p.nombre), valor: p.sesiones })), '#4338ca')}
</section>`;
}

function seccionRanking(reporte: ReporteWeb): string {
  const filas = reporte.sitios
    .map(
      (s, i) => `<tr>
      <td class="pos">${i + 1}</td>
      <td>${escapar(s.nombre)}</td>
      <td class="num">${formatearEntero(s.totales.usuarios)}</td>
      <td class="num">${formatearEntero(s.totales.sesiones)}</td>
      <td class="num ${claseVariacion(s.usuarios.porcentaje)}">${formatearPorcentaje(s.usuarios.porcentaje)}</td>
      <td class="num ${claseVariacion(s.usuariosVsSemana.porcentaje)}">${formatearPorcentaje(s.usuariosVsSemana.porcentaje)}</td>
      <td class="num">${formatearEntero(s.acumuladoMes)}</td>
    </tr>`,
    )
    .join('\n');

  return `<section class="hoja">
  ${cabecera('7 · Ranking de medios')}
  <table class="tabla">
    <thead><tr>
      <th></th><th>Medio</th><th class="num">Usuarios</th><th class="num">Sesiones</th>
      <th class="num">vs. ayer</th><th class="num">vs. semana</th><th class="num">Mes</th>
    </tr></thead>
    <tbody>${filas}</tbody>
  </table>
  ${graficoDeBarras(reporte.sitios.map((s) => ({ etiqueta: s.nombre, valor: s.totales.usuarios })))}
  ${
    reporte.sinDatos.length > 0
      ? `<div class="alerta"><strong>Sitios sin datos en este informe</strong><ul>${reporte.sinDatos
          .map((l) => `<li>${escapar(l)}</li>`)
          .join('')}</ul></div>`
      : ''
  }
</section>`;
}

function anexo(reporte: ReporteWeb): string {
  const portadilla = `<section class="hoja portadilla">
  <div class="portadilla-num">8</div>
  <h1>Anexo</h1>
  <p>Ficha individual de cada medio, ordenada por usuarios de la jornada.</p>
</section>`;
  return portadilla + reporte.sitios.map((sitio, i) => ficha(sitio, i + 1, reporte.sitios.length)).join('\n');
}

function ficha(sitio: SitioDelReporte, indice: number, total: number): string {
  return `<section class="hoja">
  ${cabecera(`8.${indice} · ${sitio.nombre}`, `Medio ${indice} de ${total}`)}
  <div class="tarjetas">
    ${tarjeta('Usuarios', formatearEntero(sitio.totales.usuarios), `${formatearPorcentaje(sitio.usuarios.porcentaje)} vs. ayer`, sitio.usuarios.porcentaje)}
    ${tarjeta('Nuevos', porcentaje(sitio.totales.usuariosNuevos, sitio.totales.usuarios), `${formatearEntero(sitio.totales.usuariosNuevos)} usuarios`, null)}
    ${tarjeta('Interacción', `${(sitio.totales.tasaInteraccion * 100).toFixed(0)}%`, formatearDuracion(sitio.totales.duracionMediaSegundos), null)}
    ${tarjeta('Notas del día', formatearEntero(sitio.publicaciones.total), `${formatearEntero(sitio.publicaciones.automaticas)} auto · ${formatearEntero(sitio.publicaciones.manuales)} manual`, null)}
  </div>
  ${graficoDeLinea(sitio.serie30.map((p) => ({ etiqueta: p.fecha.slice(5), valor: p.usuarios })))}
  <div class="dos-columnas">
    <div>
      <h3>Notas más leídas</h3>
      <table class="tabla compacta">
        <tbody>${
          sitio.topPaginas
            .map((p) => `<tr><td>${escapar(recortar(p.titulo, 42))}</td><td class="num">${formatearEntero(p.vistas)}</td></tr>`)
            .join('') || '<tr><td>Sin datos</td></tr>'
        }</tbody>
      </table>
      <h3>Páginas de entrada</h3>
      <table class="tabla compacta">
        <tbody>${
          sitio.paginasDeEntrada
            .map((p) => `<tr><td>${escapar(recortar(p.nombre, 42))}</td><td class="num">${formatearEntero(p.sesiones)}</td></tr>`)
            .join('') || '<tr><td>Sin datos</td></tr>'
        }</tbody>
      </table>
    </div>
    <div>
      <h3>Origen · 28 días</h3>
      <table class="tabla compacta">
        <tbody>${
          sitio.fuentes
            .slice(0, 5)
            .map((f) => `<tr><td>${escapar(recortar(f.nombre, 42))}</td><td class="num">${formatearEntero(f.sesiones)}</td></tr>`)
            .join('') || '<tr><td>Sin datos</td></tr>'
        }</tbody>
      </table>
      <h3>Ciudades · 28 días</h3>
      <table class="tabla compacta">
        <tbody>${
          sitio.ciudades
            .slice(0, 5)
            .map((c) => `<tr><td>${escapar(c.nombre)}</td><td class="num">${formatearEntero(c.sesiones)}</td></tr>`)
            .join('') || '<tr><td>Sin datos</td></tr>'
        }</tbody>
      </table>
    </div>
  </div>
</section>`;
}

function cabecera(titulo: string, derecha = ''): string {
  return `<header class="cabecera">
    <h2 class="seccion">${escapar(titulo)}</h2>
    <span class="cabecera-der">${escapar(derecha)}</span>
  </header>`;
}

function tarjeta(rotulo: string, valor: string, pie: string, pct: number | null): string {
  return `<div class="tarjeta">
    <div class="rotulo">${escapar(rotulo)}</div>
    <div class="valor ${claseVariacion(pct)}">${escapar(valor)}</div>
    <div class="pie">${escapar(pie)}</div>
  </div>`;
}

// GA4 devuelve estas dimensiones en inglés; el informe es en castellano.
const TRADUCCIONES: Record<string, string> = {
  new: 'Nuevos', returning: 'Recurrentes', mobile: 'Celular', desktop: 'Computadora',
  tablet: 'Tablet', 'smart tv': 'Smart TV', 'Organic Social': 'Redes sociales',
  'Organic Search': 'Búsqueda orgánica', Direct: 'Directo', Referral: 'Referencia',
  Unassigned: 'Sin asignar', 'Paid Social': 'Redes (pago)', Email: 'Correo',
  '(not set)': 'Sin dato',
};

function traducirPartes(partes: ParteDeTorta[]): Array<{ etiqueta: string; valor: number }> {
  return partes.map((p) => ({ etiqueta: TRADUCCIONES[p.nombre] ?? p.nombre, valor: p.sesiones }));
}

function aPunto(parte: ParteDeTorta): { etiqueta: string; valor: number } {
  return { etiqueta: TRADUCCIONES[parte.nombre] ?? parte.nombre, valor: parte.sesiones };
}

const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

function nombreDia(indice: string): string {
  return DIAS[Number(indice)] ?? indice;
}

function etiquetaHora(hora: string): string {
  const n = Number(hora);
  return Number.isFinite(n) ? `${String(n).padStart(2, '0')}h` : hora;
}

function maximo(partes: ParteDeTorta[]): ParteDeTorta | undefined {
  return partes.reduce<ParteDeTorta | undefined>(
    (mejor, p) => (!mejor || p.sesiones > mejor.sesiones ? p : mejor),
    undefined,
  );
}

function porcentajeDe(partes: ParteDeTorta[], nombre: string): string | null {
  const total = partes.reduce((acc, p) => acc + p.sesiones, 0);
  const parte = partes.find((p) => p.nombre === nombre);
  if (!parte || total === 0) return null;
  return `${Math.round((parte.sesiones / total) * 100)}%`;
}

function porcentaje(parte: number, total: number): string {
  return total > 0 ? `${Math.round((parte / total) * 100)}%` : '—';
}

function claseVariacion(pct: number | null): string {
  if (pct === null) return '';
  return pct >= 0 ? 'sube' : 'baja';
}

function fechaLegible(iso: string): string {
  const [anio, mes, dia] = iso.split('-').map(Number);
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio',
    'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  return `${dia} de ${MESES[mes - 1] ?? ''} de ${anio}`;
}

function recortar(texto: string, maximo: number): string {
  return texto.length <= maximo ? texto : `${texto.slice(0, maximo - 1).trimEnd()}…`;
}

function escapar(texto: string): string {
  return String(texto)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const ESTILOS = `
  @page { size: A4; margin: 16mm 14mm 14mm; }
  * { box-sizing: border-box; }
  body { font-family: 'Helvetica Neue', Arial, sans-serif; color: #111827; margin: 0; font-size: 10.5px; line-height: 1.45; }
  .hoja { page-break-after: always; }
  .hoja:last-child { page-break-after: auto; }

  .portada { height: 250mm; display: flex; flex-direction: column; justify-content: space-between;
    border-top: 6px solid #1d4ed8; padding-top: 10mm; }
  .portada-marca { font-weight: 800; letter-spacing: .18em; color: #1d4ed8; font-size: 12px; }
  .portada-rotulo { text-transform: uppercase; letter-spacing: .16em; color: #6b7280; font-size: 10px; }
  .portada-titulo { font-size: 40px; line-height: 1.05; margin: 6px 0 10px; letter-spacing: -.02em; }
  .portada-fecha { font-size: 15px; color: #374151; }
  .portada-linea { height: 2px; background: #111827; width: 90px; margin: 18px 0 22px; }
  .portada-cifras { display: flex; gap: 26px; }
  .portada-cifras strong { display: block; font-size: 26px; }
  .portada-cifras span { font-size: 10px; text-transform: uppercase; letter-spacing: .07em; color: #6b7280; }
  .portada-pie { font-size: 9px; color: #9ca3af; border-top: 1px solid #e5e7eb; padding-top: 6px; }

  .portadilla { display: flex; flex-direction: column; justify-content: center; height: 200mm; }
  .portadilla-num { font-size: 64px; font-weight: 800; color: #e5e7eb; line-height: 1; }
  .portadilla h1 { font-size: 30px; margin: 0 0 6px; }
  .portadilla p { color: #6b7280; max-width: 90mm; }

  .cabecera { display: flex; justify-content: space-between; align-items: baseline;
    border-bottom: 2px solid #111827; padding-bottom: 6px; margin-bottom: 12px; }
  .seccion { font-size: 15px; margin: 0; letter-spacing: -.01em; }
  .cabecera-der { font-size: 9px; color: #9ca3af; text-transform: uppercase; letter-spacing: .07em; }
  h2 { font-size: 11px; margin: 16px 0 6px; text-transform: uppercase; letter-spacing: .07em; color: #374151;
    border-left: 3px solid #1d4ed8; padding-left: 7px; }
  h3 { font-size: 10px; margin: 12px 0 4px; text-transform: uppercase; letter-spacing: .05em; color: #6b7280; }
  .intro { color: #4b5563; margin: 0 0 4px; max-width: 150mm; }

  .indice { list-style: none; padding: 0; margin: 10px 0 0; font-size: 13px; }
  .indice li { padding: 9px 0; border-bottom: 1px solid #f3f4f6; }
  .indice-num { display: inline-block; width: 26px; color: #1d4ed8; font-weight: 700; }
  .nota-metodo { margin-top: 22px; background: #f8fafc; border-left: 3px solid #94a3b8; padding: 10px 14px; }
  .nota-metodo h3 { margin-top: 0; }
  .nota-metodo p { margin: 5px 0; color: #475569; }

  .tarjetas { display: flex; gap: 8px; margin-bottom: 4px; }
  .tarjeta { flex: 1; border: 1px solid #e5e7eb; border-radius: 6px; padding: 9px 11px; }
  .rotulo { font-size: 8.5px; text-transform: uppercase; letter-spacing: .06em; color: #6b7280; }
  .tarjeta .valor { font-size: 21px; font-weight: 800; margin: 3px 0; }
  .pie { font-size: 9px; color: #6b7280; }
  .sube { color: #047857; } .baja { color: #b91c1c; }

  .puntos { margin: 4px 0 0; padding-left: 16px; }
  .puntos li { margin: 5px 0; }
  .alerta-linea { color: #b45309; }

  .destacados { display: flex; gap: 10px; margin: 8px 0; }
  .destacado { flex: 1; background: #eff6ff; border-radius: 6px; padding: 9px 12px; }
  .destacado span { display: block; font-size: 8.5px; text-transform: uppercase; letter-spacing: .06em; color: #6b7280; }
  .destacado strong { font-size: 18px; }

  .tabla { width: 100%; border-collapse: collapse; margin-top: 4px; }
  .tabla th { text-align: left; font-size: 8.5px; text-transform: uppercase; letter-spacing: .05em;
    color: #6b7280; border-bottom: 1px solid #d1d5db; padding: 4px 5px; }
  .tabla td { padding: 4px 5px; border-bottom: 1px solid #f3f4f6; vertical-align: top; }
  .tabla .num, th.num { text-align: right; white-space: nowrap; }
  .tabla.compacta td { padding: 3px 4px; font-size: 9.5px; }
  .tabla tr.total td { font-weight: 700; border-top: 2px solid #d1d5db; border-bottom: none; }
  .pos { color: #9ca3af; width: 16px; }
  .ruta { color: #9ca3af; font-size: 8.5px; }
  .dos-columnas { display: flex; gap: 14px; }
  .dos-columnas > div { flex: 1; min-width: 0; }

  .grafico { width: 100%; height: auto; margin-top: 4px; }
  .guia { stroke: #e5e7eb; stroke-width: 1; }
  .eje { font-size: 9px; fill: #9ca3af; }
  .etiqueta { font-size: 10px; fill: #374151; }
  text.valor { font-size: 9.5px; fill: #6b7280; font-weight: 600; }
  .vacio { font-size: 11px; fill: #9ca3af; }

  .proyeccion { margin-top: 14px; border-left: 3px solid #1d4ed8; padding: 8px 12px; background: #f8fafc; }
  .aviso { display: block; margin-top: 5px; color: #6b7280; font-size: 9px; font-style: italic; }
  .alerta { margin-top: 14px; border: 1px solid #fecaca; background: #fef2f2; border-radius: 6px; padding: 8px 12px; }
  .alerta ul { margin: 5px 0 0; padding-left: 16px; }
`;
