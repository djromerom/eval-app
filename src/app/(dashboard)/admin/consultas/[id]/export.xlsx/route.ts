/**
 * Route handler GET para descargar el listado filtrado como XLSX.
 *
 * URL:  GET /admin/consultas/formulaciones/export.xlsx?search=…&subject=…&year=…&status=…
 *      (los query params son opcionales; si no vienen, se exportan TODAS las filas)
 *      GET /admin/consultas/informe-grupo/export.xlsx?prueba=…&grupo=…  (ambos obligatorios)
 * Auth: requiere sesión con capability `run-queries`. Formulaciones: ECU_MASTER /
 *       SUPER_ADMIN y también ECU_LIDER (acotado a sus grados por el use case).
 *       "Docentes formuladores" y "Regla de conteo" siguen siendo solo de
 *       admin de institución. Informe por grupo: también ECU_LIDER (acotado a
 *       sus grados por el use case).
 *       El gate del padre (`/[id]/page.tsx`) ya filtra por rol; aquí se duplica
 *       porque los route handlers son entry-points independientes.
 *
 * Decisión de diseño — por qué re-correr el use case en lugar de aceptar
 * un payload del cliente: el cliente nunca pasa datos de filas al server
 * (vector de ataque + ancho de banda). El server es la única fuente de
 * verdad para los datos, los filtros son solo "qué subset ver".
 */
import { NextResponse, type NextRequest } from "next/server";

import { requireAuthenticatedUser } from "@/lib/session";
import { can } from "@/shared/application/capabilities";
import { hasRole } from "@/shared/application/authenticated-user";
import {
  applyFormulacionesFilters,
  applyPendientesFilters,
  parseFormulacionesFilters,
} from "@/modules/consultas/domain/queries/formulaciones/filters";
import {
  applyFormuladoresFilters,
  parseFormuladoresFilters,
} from "@/modules/consultas/domain/queries/formuladores/filters";
import {
  applyReglasConteoFilters,
  parseReglasConteoFilters,
} from "@/modules/consultas/domain/queries/reglas-conteo/filters";
import { reglaConteoRowsToWorksheet } from "@/modules/consultas/domain/queries/reglas-conteo/xlsx";
import { formuladorRowsToWorksheet } from "@/modules/consultas/domain/queries/formuladores/xlsx";
import { formulacionRowsToWorksheet } from "@/modules/consultas/domain/shared/xlsx-formatter";
import { informeGrupoToXlsx } from "@/modules/consultas/domain/queries/informe-grupo/xlsx";
import { pendientesRowsToWorksheet } from "@/modules/consultas/domain/queries/pendientes-calificacion/xlsx";
import { estudiantesPruebaRowsToWorksheet } from "@/modules/consultas/domain/queries/estudiantes-prueba/xlsx";
import {
  makeGetInformeGrupo,
  makeListAsignacionesPendientes,
  makeListFormulaciones,
  makeListFormuladores,
  makeListReglasConteo,
  makeListPendientesDePrueba,
  makeListEstudiantesPrueba,
} from "@/modules/consultas/infrastructure/container";

export const dynamic = "force-dynamic"; // siempre fresco; no cachear

function buildFilename(actor: { institutionId: string }): string {
  const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  return `formulaciones-${actor.institutionId}-${today}.xlsx`;
}

/** Nombre del archivo de la consulta "Docentes formuladores". */
function buildFormuladoresFilename(actor: { institutionId: string }): string {
  const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  return `formuladores-${actor.institutionId}-${today}.xlsx`;
}

/** Nombre del archivo de la consulta "Regla de conteo". */
function buildReglasFilename(actor: { institutionId: string }): string {
  const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  return `reglas-conteo-${actor.institutionId}-${today}.xlsx`;
}

/** Nombre del archivo de la consulta "Estudiantes por prueba". */
function buildEstudiantesPruebaFilename(actor: { institutionId: string }): string {
  const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  return `estudiantes-prueba-${actor.institutionId}-${today}.xlsx`;
}

const XLSX_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Nombre de archivo seguro: sin tildes, espacios ni separadores. */
function slug(s: string): string {
  return (
    s
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^A-Za-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "x"
  );
}

function xlsxResponse(buffer: Buffer, filename: string): Response {
  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": XLSX_CONTENT_TYPE,
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Content-Length": String(buffer.length),
      "Cache-Control": "no-store",
    },
  });
}

/** Informe detallado por grupo. El use case aplica el alcance del líder. */
async function exportInformeGrupo(req: NextRequest): Promise<Response> {
  const actor = await requireAuthenticatedUser("SUPER_ADMIN", "ECU_MASTER", "ECU_LIDER");
  if (!can("run-queries", actor.roles)) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  const periodId = req.nextUrl.searchParams.get("prueba") ?? "";
  const groupId = req.nextUrl.searchParams.get("grupo") ?? "";
  if (!periodId || !groupId) {
    return NextResponse.json({ error: "VALIDATION" }, { status: 400 });
  }

  const res = await makeGetInformeGrupo().execute({ actor, periodId, groupId });
  if (!res.ok) return NextResponse.json({ error: res.error.code }, { status: 403 });
  const { informe, error } = res.value;
  if (!informe) {
    const code = error?.code ?? "NOT_FOUND";
    const status = code === "FORBIDDEN" ? 403 : code === "VALIDATION" ? 400 : 404;
    return NextResponse.json({ error: code }, { status });
  }

  const buffer = await informeGrupoToXlsx(informe);
  return xlsxResponse(
    buffer,
    `informe-grupo-${slug(informe.grupo.name)}-${slug(informe.prueba.name)}.xlsx`,
  );
}

/** Pendientes de calificación. El Excel lleva TODOS los grados de la prueba
 *  en una sola hoja (el pedido del docente): el filtro de grupo de la
 *  pantalla no acota la exportación, solo la prueba. El use case aplica el
 *  alcance del líder ECU (solo sus grados). */
async function exportPendientesCalificacion(req: NextRequest): Promise<Response> {
  const actor = await requireAuthenticatedUser("SUPER_ADMIN", "ECU_MASTER", "ECU_LIDER");
  if (!can("run-queries", actor.roles)) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  const periodId = req.nextUrl.searchParams.get("prueba") ?? "";
  if (!periodId) {
    return NextResponse.json({ error: "VALIDATION" }, { status: 400 });
  }

  const res = await makeListPendientesDePrueba().execute({ actor, periodId });
  if (!res.ok) return NextResponse.json({ error: res.error.code }, { status: 403 });

  const buffer = pendientesRowsToWorksheet(res.value.filas);
  return xlsxResponse(buffer, `pendientes-${slug(res.value.periodo.name)}.xlsx`);
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  if (id === "informe-grupo") return exportInformeGrupo(req);
  if (id === "pendientes-calificacion") return exportPendientesCalificacion(req);

  const actor = await requireAuthenticatedUser("SUPER_ADMIN", "ECU_MASTER", "ECU_LIDER");
  if (!can("run-queries", actor.roles)) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  // El ECU_LIDER entra al módulo de consultas, pero estas dos siguen siendo
  // solo de admin de institución: las ve en el listado, pero no las exporta.
  if (
    (id === "reglas-conteo" || id === "formuladores") &&
    !hasRole(actor, "ECU_MASTER", "SUPER_ADMIN")
  ) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  // Estudiantes por prueba: la consulta no tiene filtros, así que el Excel
  // lleva TODAS las filas (el alcance por grado del líder lo aplica el use
  // case, igual que en la pantalla).
  if (id === "estudiantes-prueba") {
    const res = await makeListEstudiantesPrueba().execute({ actor });
    if (!res.ok) {
      return NextResponse.json({ error: res.error.code }, { status: 500 });
    }

    const buffer = estudiantesPruebaRowsToWorksheet(res.value);
    return xlsxResponse(buffer, buildEstudiantesPruebaFilename(actor));
  }

  if (id === "reglas-conteo") {
    const filters = parseReglasConteoFilters({
      periodId: req.nextUrl.searchParams.get("prueba") ?? undefined,
      courseName: req.nextUrl.searchParams.get("grado") ?? undefined,
      subjectName: req.nextUrl.searchParams.get("asignatura") ?? undefined,
    });

    const res = await makeListReglasConteo().execute({ actor });
    if (!res.ok) {
      return NextResponse.json({ error: res.error.code }, { status: 500 });
    }
    const rows = applyReglasConteoFilters(res.value, filters);

    const buffer = reglaConteoRowsToWorksheet(rows);
    return xlsxResponse(buffer, buildReglasFilename(actor));
  }

  if (id === "formuladores") {
    const filters = parseFormuladoresFilters({
      search: req.nextUrl.searchParams.get("search") ?? undefined,
      cuadernillo: req.nextUrl.searchParams.get("cuadernillo") ?? undefined,
      grado: req.nextUrl.searchParams.get("grado") ?? undefined,
      asignatura: req.nextUrl.searchParams.get("asignatura") ?? undefined,
      estado: req.nextUrl.searchParams.get("estado") ?? undefined,
    });

    const res = await makeListFormuladores().execute({ actor });
    if (!res.ok) {
      return NextResponse.json({ error: res.error.code }, { status: 500 });
    }
    const rows = applyFormuladoresFilters(res.value, filters);

    const buffer = formuladorRowsToWorksheet(rows);
    return xlsxResponse(buffer, buildFormuladoresFilename(actor));
  }

  if (id !== "formulaciones") {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  const filters = parseFormulacionesFilters({
    search: req.nextUrl.searchParams.get("search") ?? undefined,
    subjectName: req.nextUrl.searchParams.get("subject") ?? undefined,
    courseName: req.nextUrl.searchParams.get("course") ?? undefined,
    periodIds: req.nextUrl.searchParams.get("prueba") ?? undefined,
    academicYearYear: req.nextUrl.searchParams.get("year") ?? undefined,
    status: req.nextUrl.searchParams.get("status") ?? undefined,
  });

  const [res, pendientesRes] = await Promise.all([
    makeListFormulaciones().execute({ actor }),
    makeListAsignacionesPendientes().execute({ actor }),
  ]);
  if (!res.ok) {
    return NextResponse.json({ error: res.error.code }, { status: 500 });
  }
  const rows = applyFormulacionesFilters(res.value, filters);
  // Las asignaciones pendientes de la prueba van al final del Excel: son
  // parte del listado (el admin las ve en pantalla) pero no son formulaciones.
  const pendientes = pendientesRes.ok ? applyPendientesFilters(pendientesRes.value, filters) : [];

  const buffer = formulacionRowsToWorksheet(rows, pendientes);

  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${buildFilename(actor)}"`,
      "Content-Length": String(buffer.length),
      "Cache-Control": "no-store",
    },
  });
}
