/**
 * DTO de la consulta "Estudiantes por prueba".
 *
 * Una fila = **un estudiante que hizo una prueba**. La granularidad es
 * (estudiante × prueba), no (estudiante × cuadernillo): lo que se pregunta es
 * "quién hizo esta prueba", no "qué cuadernillo entregó". El detalle por
 * cuadernillo ya lo dan las consultas de calificaciones y de pendientes.
 *
 * **Solo hojas identificadas.** Una hoja cuyo QR no se resolvió no se puede
 * atribuir a ningún estudiante, así que no es participación de nadie: se
 * atiende en la revisión del lote.
 *
 * **Solo hojas que cuelgan de una prueba.** Una hoja de una evaluación legacy
 * sin periodo (`Evaluation.periodId = null`) no pertenece a ninguna prueba, así
 * que no aparece — la consulta es "por prueba", no "por hoja".
 *
 * **La fila resume lo último que se tocó.** Si un estudiante tiene una hoja
 * vieja con nota y un reescaneo reciente sin procesar, la fila reporta el
 * reescaneo (estado pendiente, sin puntaje): es lo mismo que hace la consulta
 * de calificaciones, y evita que un listado de participación oculte que hay
 * algo por procesar.
 */
import type { EstadoCalificacion } from "../calificaciones/estado";

export interface EstudiantePruebaRow {
  /** Id estable de la fila: `${periodId}|${studentId}`. */
  id: string;

  // --- prueba ---
  periodId: string;
  periodName: string;
  /** Año académico de la prueba. */
  year: number;

  // --- estudiante ---
  studentId: string;
  studentName: string;
  studentCode: string;

  // --- ubicación académica ---
  courseId: string;
  courseName: string;
  groupId: string;
  groupName: string;

  // --- entrega ---
  /** Papeles escaneados de este estudiante en esta prueba (cuadernillos y
   *  reescaneos). */
  hojas: number;
  /** Cuadernillos distintos entregados (o formulaciones legacy). */
  cuadernillos: number;
  /** Estado de la hoja más reciente: calificada / observaciones / pendiente. */
  estado: EstadoCalificacion;
  /** Puntaje 0-10 con piso de 3 de la hoja más reciente. `null` si esa hoja
   *  todavía no tiene nota. */
  puntaje: number | null;
  /** Cuándo se escaneó la hoja más reciente. */
  escaneadaAt: Date;
}

/** Etiqueta de la prueba: "I Periodo · 2026". */
export function pruebaLabelDeEstudiante(
  r: Pick<EstudiantePruebaRow, "periodName" | "year">,
): string {
  return `${r.periodName} · ${r.year}`;
}

/**
 * Conteo por prueba: cuántos estudiantes hicieron cada una.
 *
 * Es lo que responde de un vistazo "cuántos chicos hicieron la prueba", que es
 * la pregunta que abre la consulta. `conNota` y `sinCalificar` son la misma
 * cuenta partida por estado, para ver de un vistazo cuántas falta procesar.
 */
export interface ResumenPrueba {
  periodId: string;
  periodName: string;
  year: number;
  /** Estudiantes que hicieron la prueba. */
  estudiantes: number;
  /** De esos, los que ya tienen nota. */
  conNota: number;
  /** De esos, los que todavía no tienen nota. */
  sinCalificar: number;
}

export function resumenPorPrueba(rows: readonly EstudiantePruebaRow[]): ResumenPrueba[] {
  const porPrueba = new Map<string, ResumenPrueba>();
  for (const r of rows) {
    const actual = porPrueba.get(r.periodId) ?? {
      periodId: r.periodId,
      periodName: r.periodName,
      year: r.year,
      estudiantes: 0,
      conNota: 0,
      sinCalificar: 0,
    };
    actual.estudiantes += 1;
    if (r.puntaje === null) actual.sinCalificar += 1;
    else actual.conNota += 1;
    porPrueba.set(r.periodId, actual);
  }
  // Año desc (lo más reciente primero) y luego el nombre de la prueba.
  return [...porPrueba.values()].sort(
    (a, b) => b.year - a.year || a.periodName.localeCompare(b.periodName, "es", { numeric: true }),
  );
}
