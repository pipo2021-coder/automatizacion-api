// Utilidades de fecha para portadas — todo anclado a America/La_Paz (nunca
// la zona horaria del server) vía Intl, sin librerías externas.

const ZONA = 'America/La_Paz';

// 'YYYY-MM-DD' en America/La_Paz — el truco es formatear con el locale
// en-CA, que ya usa ese orden ISO-like nativamente (evita armar el string
// a mano con getFullYear/getMonth, que corren en la zona del server, no en
// America/La_Paz).
export function fechaDeHoy(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONA }).format(d);
}

// 'YYYY-MM-DD' del día SIGUIENTE en America/La_Paz. Es la fecha de la edición
// que se está preparando ahora mismo: desde el corte de las 21:00, el borrador
// que se cura durante el día alimenta la portada de mañana, no la de hoy (que
// ya salió a las 06:00). El desplazamiento se hace en UTC y recién después se
// formatea en la zona, mismo criterio que casillasCalendario.
export function fechaDeManana(d: Date = new Date()): string {
  return fechaDeHoy(new Date(d.getTime() + 86_400_000));
}

// El día anterior a una fecha 'YYYY-MM-DD', en la misma zona. Se ancla a
// mediodía UTC antes de restar para que el desplazamiento no cruce de día por
// el desfase de America/La_Paz (mismo criterio que el resto del módulo).
export function diaAnterior(fecha: string): string {
  const base = new Date(`${fecha}T12:00:00Z`);
  return fechaDeHoy(new Date(base.getTime() - 86_400_000));
}

// El día siguiente a una fecha 'YYYY-MM-DD' — espejo de diaAnterior, mismo
// anclaje a mediodía UTC.
export function diaSiguiente(fecha: string): string {
  const base = new Date(`${fecha}T12:00:00Z`);
  return fechaDeHoy(new Date(base.getTime() + 86_400_000));
}

// 'HH:MM' en America/La_Paz, 24 horas. Se compara como string contra
// PORTADAS_CRON_HORA (mismo formato de ancho fijo, así que el orden
// lexicográfico es el orden real del reloj). `hourCycle: 'h23'` y no
// `hour12: false`: este último devuelve '24:00' a medianoche en algunas
// versiones de ICU, que compararía mal contra cualquier hora del día.
export function horaDeHoy(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: ZONA,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(d);
}

// Partes crudas (weekday/day/month/year) vía formatToParts en vez de
// confiar en el string final de Intl — la puntuación exacta entre partes
// (coma después del día de semana en es-BO) es un detalle de formato ICU
// que no queremos heredar; la componemos nosotros.
function partes(d: Date): Record<string, string> {
  const formateador = new Intl.DateTimeFormat('es-BO', {
    timeZone: ZONA,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const resultado: Record<string, string> = {};
  for (const parte of formateador.formatToParts(d)) {
    if (parte.type !== 'literal') resultado[parte.type] = parte.value;
  }
  return resultado;
}

// 'jueves 30 de julio de 2026' — sin coma, compuesto a mano desde las
// partes ICU (no el string default de Intl, que trae 'jueves, 30 de...').
export function fechaLarga(d: Date = new Date()): string {
  const { weekday, day, month, year } = partes(d);
  return `${weekday} ${day} de ${month} de ${year}`;
}

// 'jueves'
export function diaSemana(d: Date = new Date()): string {
  return partes(d).weekday;
}

// '30'
export function diaNumero(d: Date = new Date()): string {
  return partes(d).day;
}

export interface CasillaCalendario {
  dia: string;
  hoy: boolean;
}

// Ventana de días para la fila de casillas de calendario de Tarija al Día
// (firma de su kit: 6 cuadraditos con el de hoy relleno). Se calcula acá y
// no en el template porque Handlebars no hace aritmética de fechas, y no es
// contenido asignable: sale de la fecha de la edición, no del redactor.
//
// El desplazamiento se hace en UTC (86_400_000 ms por día) y recién después
// se formatea en America/La_Paz, para no arrastrar el desfase de zona del
// server al construir cada día.
export function casillasCalendario(
  d: Date = new Date(),
  antes = 3,
  despues = 2,
): CasillaCalendario[] {
  const hoyEnZona = fechaDeHoy(d);
  const casillas: CasillaCalendario[] = [];
  for (let offset = -antes; offset <= despues; offset += 1) {
    const fecha = new Date(d.getTime() + offset * 86_400_000);
    casillas.push({
      dia: partes(fecha).day,
      hoy: fechaDeHoy(fecha) === hoyEnZona,
    });
  }
  return casillas;
}
