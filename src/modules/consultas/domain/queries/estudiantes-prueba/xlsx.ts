/**
 * Formatter XLSX de la consulta "Estudiantes por prueba".
 * **Función pura** (no toca I/O, ni Next, ni BD) → testeable sin setup.
 *
 * Usa SheetJS (`xlsx`, ya en el repo) igual que el resto de consultas del
 * módulo: el dataset es de cientos de filas, no de millones, así que el modo
 * sync alcanza y sobra.
 *
 * Decisión de columnas: las mismas 9 que muestra la tabla en pantalla (Prueba,
 * Año, Estudiante, Código, Grado, Grupo, Hojas, Estado, Puntaje), más una
 * columna de Cuadernillos y otra de fecha de escaneo — que en el papel
 * questions cuándo se entregó. El Excel es el entregable que se archiva, así
 * que no pierde datos que la pantalla sí muestra.
 */
import * as XLSX from "xlsx";

import { etiquetaEstado } from "../calificaciones/estado";
import type { EstudiantePruebaRow } from "./estudiante-prueba-row";

const HEADERS = [
  "Prueba",
  "Año",
  "Estudiante",
  "Código",
  "Grado",
  "Grupo",
  "Hojas",
  "Cuadernillos",
  "Estado",
  "Puntaje",
  "Escaneada",
] as const;

function rowToCells(r: EstudiantePruebaRow): (string | number)[] {
  return [
    r.periodName,
    r.year,
    r.studentName,
    r.studentCode,
    r.courseName,
    r.groupName,
    r.hojas,
    r.cuadernillos,
    etiquetaEstado(r.estado),
    // "" en lugar de null → SheetJS genera celda vacía legible por
    // sheet_to_json (una hoja sin nota NO es un 3).
    r.puntaje ?? "",
    r.escaneadaAt.toISOString(),
  ];
}

/** Serializa las filas a un `Buffer` XLSX listo para devolver como
 *  `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`. */
export function estudiantesPruebaRowsToWorksheet(rows: EstudiantePruebaRow[]): Buffer {
  const aoa: (string | number)[][] = [HEADERS as unknown as (string | number)[]];
  for (const r of rows) aoa.push(rowToCells(r));

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Estudiantes por prueba");

  // type 'buffer' devuelve Node Buffer directamente (evita pasar por base64).
  const buf = XLSX.write(wb, { bookType: "xlsx", type: "buffer" });
  return buf as Buffer;
}
