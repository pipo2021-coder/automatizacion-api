// Lógica pura de selección de contenido de portada. Reglas completas en el
// spec: docs/superpowers/specs/2026-07-30-portadas-medios-design.md §3-§4.
//
// Reglas de armarSlots:
// 1. Se colocan primero los `fijados` del borrador (un slot por posición; si
//    una nota fijada no está entre los candidatos —p.ej. se despublicó—, su
//    entrada se ignora y el slot vuelve a auto).
// 2. Después las `flags` sin entrada en el borrador, en su `posicionPreferida`
//    (default: primer slot libre). Conflicto entre dos flags por la misma
//    posición: gana la de `fecha` más reciente; la otra se corre al
//    siguiente slot libre. Si la posición preferida está tomada por un
//    fijado del borrador, la flag se corre al siguiente slot libre.
// 3. (Task 23) Si el caller resolvió una `asignacionIa` — AsignadorIaService,
//    Capa 1 del editor IA — se aplica sobre las posiciones que quedaron
//    libres tras 1-2, con origen 'auto' (no pinnea, no es fijada). Un slot
//    puntual inválido para la IA (posición con foto, nota sin imagen) cae
//    al ranking del paso 4 en vez de invalidar el resto.
// 4. Los slots restantes se llenan `auto` con `ordenarCandidatos` (propias
//    primero — relleno NUNCA desplaza a una propia —, luego por cobertura
//    desc, luego fecha desc), salteando notas ya colocadas.
// 5. Los slots marcados `foto: true` por el template (`slotsConFoto`,
//    default [1] si no se pasa — compatibilidad con templates viejos que
//    solo tenían foto en la posición 1) exigen `imagenPath` en el auto: si
//    el mejor candidato no tiene imagen, se busca el primero que tenga; el
//    sin-imagen baja a otra posición. (Un fijado/flag en un slot con foto
//    manda aunque no tenga imagen — decisión humana.)
// 6. `suficientes` = cantidad de slots ocupados ≥ MINIMO_NOTAS_PORTADA.
//    Slots vacíos quedan `{ candidato: null, origen: 'auto' }` (el template
//    los colapsa).
export const MINIMO_NOTAS_PORTADA = 3;

export interface CandidatoPortada {
  notaPrensaId: string;
  titulo: string;
  extracto?: string;
  imagenPath?: string;
  cobertura: number;
  fecha: Date;
  origenPool: 'propia' | 'relleno';
}

// Task 23 (asignador semántico, Capa 1): posicion → notaPrensaId ya decidido
// por AsignadorIaService para las posiciones libres del día (fijados/flags
// excluidos por el caller antes de llamar a la IA). Mapa, no array — un solo
// candidato por posición por construcción.
export type AsignacionIa = Map<number, string>;

export interface FlagPortada {
  notaPrensaId: string;
  posicionPreferida?: number;
  fecha: Date;
}

export interface SlotFijadoInput {
  posicion: number;
  notaPrensaId: string;
  origen: 'manual' | 'flag';
}

export type OrigenSlot = 'auto' | 'fijada_manual' | 'fijada_flag';

export interface SlotPortada {
  posicion: number;
  candidato: CandidatoPortada | null;
  origen: OrigenSlot;
}

export interface ResultadoSlots {
  slots: SlotPortada[];
  suficientes: boolean;
}

export function ordenarCandidatos(candidatos: CandidatoPortada[]): CandidatoPortada[] {
  return [...candidatos].sort((a, b) => {
    if (a.origenPool !== b.origenPool) return a.origenPool === 'propia' ? -1 : 1;
    if (a.cobertura !== b.cobertura) return b.cobertura - a.cobertura;
    return b.fecha.getTime() - a.fecha.getTime();
  });
}

// Pasos 1-2 (fijados + flags) extraídos de armarSlots — Task 23 los reusa
// para saber, ANTES de llamar a la IA (async, no puede vivir dentro de esta
// función pura), qué posiciones/candidatos quedan realmente libres una vez
// respetadas las fijadas. armarSlots sigue siendo la única fuente de verdad
// del algoritmo — este helper es su primera mitad, no una reimplementación.
export function colocarFijadosYFlags(entrada: {
  candidatos: CandidatoPortada[];
  fijados: SlotFijadoInput[];
  flags: FlagPortada[];
  totalSlots: number;
}): { slots: SlotPortada[]; colocadas: Set<string> } {
  const porId = new Map(entrada.candidatos.map((c) => [c.notaPrensaId, c]));
  const slots: SlotPortada[] = Array.from({ length: entrada.totalSlots }, (_, i) => ({
    posicion: i + 1,
    candidato: null,
    origen: 'auto',
  }));
  const colocadas = new Set<string>();

  const colocar = (posicion: number, notaId: string, origen: OrigenSlot): boolean => {
    const candidato = porId.get(notaId);
    const slot = slots[posicion - 1];
    if (!candidato || !slot || slot.candidato || colocadas.has(notaId)) return false;
    slot.candidato = candidato;
    slot.origen = origen;
    colocadas.add(notaId);
    return true;
  };

  const siguienteLibre = (): number | undefined =>
    slots.find((s) => !s.candidato)?.posicion;

  // 1. Fijados del borrador (nota inexistente entre candidatos → se ignora).
  for (const fijado of entrada.fijados) {
    colocar(
      fijado.posicion,
      fijado.notaPrensaId,
      fijado.origen === 'flag' ? 'fijada_flag' : 'fijada_manual',
    );
  }

  // 2. Flags sin entrada en el borrador. Conflicto por posición: la más
  //    reciente primero (gana), las demás caen al siguiente libre.
  const flagsPendientes = entrada.flags
    .filter((f) => !colocadas.has(f.notaPrensaId))
    .sort((a, b) => b.fecha.getTime() - a.fecha.getTime());
  for (const flag of flagsPendientes) {
    const preferida = flag.posicionPreferida;
    const posicion =
      preferida && preferida >= 1 && preferida <= entrada.totalSlots && !slots[preferida - 1].candidato
        ? preferida
        : siguienteLibre();
    if (posicion) colocar(posicion, flag.notaPrensaId, 'fijada_flag');
  }

  return { slots, colocadas };
}

export function armarSlots(entrada: {
  candidatos: CandidatoPortada[];
  fijados: SlotFijadoInput[];
  flags: FlagPortada[];
  totalSlots: number;
  slotsConFoto?: number[];
  // Task 23: asignación semántica de AsignadorIaService (Capa 1), ya
  // resuelta por el caller (async, TableroService) para las posiciones que
  // quedan libres tras fijados/flags. Ausente/vacío → comportamiento
  // idéntico a antes de esta task (100% ranking determinista).
  asignacionIa?: AsignacionIa;
}): ResultadoSlots {
  const { slots, colocadas } = colocarFijadosYFlags(entrada);
  const porId = new Map(entrada.candidatos.map((c) => [c.notaPrensaId, c]));
  const slotsConFoto = new Set(entrada.slotsConFoto ?? [1]);

  const colocar = (posicion: number, notaId: string, origen: OrigenSlot): boolean => {
    const candidato = porId.get(notaId);
    const slot = slots[posicion - 1];
    if (!candidato || !slot || slot.candidato || colocadas.has(notaId)) return false;
    slot.candidato = candidato;
    slot.origen = origen;
    colocadas.add(notaId);
    return true;
  };

  // 3. Asignación semántica IA (Capa 1, Task 23): posiciones libres, notas
  //    no fijadas/flageadas. Queda como origen 'auto' (no es una fijada
  //    manual/flag — el usuario no la pinneó, y no se persiste como tal; se
  //    recalcula/cachea aparte en el borrador). Un slot puntual inválido
  //    (posición ya ocupada, nota ya colocada, o slot con foto para una nota
  //    sin imagen) NO tira el resto de la asignación — ese slot cae al
  //    ranking determinista del paso 4 como si la IA no lo hubiera tocado.
  if (entrada.asignacionIa) {
    for (const [posicion, notaId] of entrada.asignacionIa) {
      if (slotsConFoto.has(posicion) && !porId.get(notaId)?.imagenPath) continue;
      colocar(posicion, notaId, 'auto');
    }
  }

  // 4. Autos por ranking para lo que sigue libre. Los slots con foto
  //    (`slotsConFoto`, default [1]) exigen imagen.
  const ranking = ordenarCandidatos(
    entrada.candidatos.filter((c) => !colocadas.has(c.notaPrensaId)),
  );
  for (const slot of slots) {
    if (slot.candidato) continue;
    let elegido: CandidatoPortada | undefined;
    if (slotsConFoto.has(slot.posicion)) {
      elegido = ranking.find((c) => !colocadas.has(c.notaPrensaId) && c.imagenPath);
    }
    elegido ??= ranking.find((c) => !colocadas.has(c.notaPrensaId));
    if (!elegido) break;
    colocar(slot.posicion, elegido.notaPrensaId, 'auto');
  }

  const ocupados = slots.filter((s) => s.candidato).length;
  return { slots, suficientes: ocupados >= MINIMO_NOTAS_PORTADA };
}
