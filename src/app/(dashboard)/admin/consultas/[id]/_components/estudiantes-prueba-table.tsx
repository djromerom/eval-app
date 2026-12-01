"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/page-header";
import { etiquetaEstado } from "@/modules/consultas/domain/queries/calificaciones/estado";
import {
  pruebaLabelDeEstudiante,
  resumenPorPrueba,
  type EstudiantePruebaRow,
} from "@/modules/consultas/domain/queries/estudiantes-prueba/estudiante-prueba-row";

/**
 * Consulta "Estudiantes por prueba": PageHeader + resumen por prueba + tabla.
 *
 * **Sin filtros.** A diferencia de las otras consultas del módulo, acá no hay
 * fila de filtros: la pregunta es "quién hizo cada prueba", y el cruce de
 * todas las pruebas de una vez ES la respuesta. Filtrar por una sola prueba
 * dejaría el resto fuera y el conteo por prueba se perdería.
 *
 * Sin paginación, igual que el resto de consultas del módulo.
 */
export function EstudiantesPruebaTable({
  rows,
  title,
  description,
  actions,
}: {
  rows: EstudiantePruebaRow[];
  /** Título del PageHeader (viene del registry: `consulta.title`). */
  title: string;
  /** Descripción del PageHeader. */
  description: ReactNode;
  /** Slot adicional de actions. El botón "Descargar XLSX" se añade SIEMPRE
   *  al lado derecho por este componente. */
  actions?: ReactNode;
}) {
  const resumen = resumenPorPrueba(rows);

  return (
    <>
      <PageHeader
        title={title}
        description={description}
        actions={
          <>
            {actions}
            <DownloadEstudiantesPruebaXlsxButton />
          </>
        }
      />

      <div className="space-y-3">
        {resumen.length > 0 ? (
          <div className="bg-card overflow-x-auto rounded-xl border">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-muted-foreground text-xs font-medium tracking-wide uppercase">
                <tr>
                  <th className="px-3 py-2 text-left">Prueba</th>
                  <th className="px-3 py-2 text-right">Estudiantes</th>
                  <th className="px-3 py-2 text-right">Con nota</th>
                  <th className="px-3 py-2 text-right">Sin calificar</th>
                </tr>
              </thead>
              <tbody>
                {resumen.map((p) => (
                  <tr key={p.periodId} className="hover:bg-muted/20 border-t">
                    <td className="px-3 py-2 font-medium">
                      {p.periodName} · {p.year}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{p.estudiantes}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{p.conNota}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{p.sinCalificar}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        <p className="text-muted-foreground text-sm">
          Mostrando {rows.length} estudiantes en {resumen.length} pruebas
        </p>

        <div className="bg-card overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-muted-foreground text-xs font-medium tracking-wide uppercase">
              <tr>
                <th className="px-3 py-2 text-left">Prueba</th>
                <th className="px-3 py-2 text-left">Estudiante</th>
                <th className="px-3 py-2 text-left">Código</th>
                <th className="px-3 py-2 text-left">Grado</th>
                <th className="px-3 py-2 text-left">Grupo</th>
                <th className="px-3 py-2 text-right">Hojas</th>
                <th className="px-3 py-2 text-left">Estado</th>
                <th className="px-3 py-2 text-right">Puntaje</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="text-muted-foreground px-3 py-6 text-center text-sm">
                    No hay hojas identificadas de estudiantes en los grados a los que tienes acceso.
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.id} className="hover:bg-muted/20 border-t">
                    <td className="text-muted-foreground px-3 py-2 text-xs whitespace-nowrap">
                      {pruebaLabelDeEstudiante(r)}
                    </td>
                    <td className="px-3 py-2 font-medium">{r.studentName}</td>
                    <td className="px-3 py-2 tabular-nums">{r.studentCode}</td>
                    <td className="px-3 py-2">{r.courseName}</td>
                    <td className="px-3 py-2">{r.groupName}</td>
                    <td
                      className="px-3 py-2 text-right tabular-nums"
                      title="Papeles escaneados del estudiante en esta prueba (cuadernillos y reescaneos)"
                    >
                      {r.hojas}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={
                          "rounded-md border px-2 py-0.5 text-xs font-medium " +
                          (r.estado === "calificada"
                            ? "border-green-600/40 bg-green-600/10 text-green-700"
                            : r.estado === "observaciones"
                              ? "border-amber-600/40 bg-amber-600/10 text-amber-700"
                              : "border-border text-muted-foreground")
                        }
                      >
                        {etiquetaEstado(r.estado)}
                      </span>
                    </td>
                    <td
                      className="px-3 py-2 text-right tabular-nums"
                      title="Puntaje de la hoja más reciente del estudiante en esta prueba"
                    >
                      {r.puntaje === null ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        r.puntaje.toFixed(1)
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

/**
 * Botón "Descargar XLSX": exporta TODAS las filas (la consulta no tiene
 * filtros). El `<a>` con `download` deja que el browser haga la descarga sin
 * JS adicional.
 */
function DownloadEstudiantesPruebaXlsxButton() {
  const pathname = usePathname();
  return (
    <a
      href={`${pathname}/export.xlsx`}
      download
      className="border-input bg-background hover:bg-accent hover:text-accent-foreground inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-medium transition-colors"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        className="size-4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      >
        <path strokeLinecap="round" strokeLinejoin="round" d="M8 2v8m0 0 3-3m-3 3-3-3M3 13h10" />
      </svg>
      Descargar XLSX
    </a>
  );
}
