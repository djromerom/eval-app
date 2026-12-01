/**
 * Implementación Prisma del `EstudiantesPruebaReader` (puerto en
 * `application/`).
 *
 * Una sola query con joins; sin N+1. Las decisiones que no son obvias:
 *
 * **Tenant.** `AnswerSheet` no tiene `institutionId` propio. El check
 * `AnswerSheet_target_xor_chk` garantiza que siempre cuelga de exactamente uno
 * entre `bundle` y `evaluation`, y ambos sí lo tienen: por ahí se filtra.
 *
 * **Solo hojas identificadas.** Una hoja cuyo QR no se resolvió no es
 * participación de ningún estudiante: se atiende en la revisión del lote.
 *
 * **La prueba sale del cuadernillo o de la formulación.** Una hoja cuelga de
 * un cuadernillo (`bundle.periodId`) o de una evaluación legacy
 * (`evaluation.periodId`). Si ninguna de las dos tiene periodo, la hoja no
 * pertenece a ninguna prueba y no aparece en esta consulta.
 *
 * **La deduplicación es en memoria, no un `DISTINCT ON`.** El filtro de
 * tenant y el recorte por grados ya corrieron en SQL, así que lo que llega
 * está acotado; y reescribir en SQL crudo los joins de esta query cambiaría
 * seguridad de tipos por un ahorro que a esta escala no se nota. Es el mismo
 * criterio que usa la consulta de calificaciones.
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/shared/infrastructure/db/prisma";
import { nombreCompleto } from "@/modules/students/domain/nombre-completo";
import type { EstudiantesPruebaReader } from "../application/list-estudiantes-prueba";
import { estadoDeHoja } from "../domain/queries/calificaciones/estado";
import { calcularPuntaje } from "../domain/queries/calificaciones/puntaje";
import type { EstudiantePruebaRow } from "../domain/queries/estudiantes-prueba/estudiante-prueba-row";

export class PrismaEstudiantesPruebaReader implements EstudiantesPruebaReader {
  async listByInstitution(
    institutionId: string,
    courseIds?: string[],
  ): Promise<EstudiantePruebaRow[]> {
    const delTenant: Prisma.AnswerSheetWhereInput = {
      OR: [{ bundle: { institutionId } }, { evaluation: { institutionId } }],
      // Sin estudiante no hay participación que reportar (ver cabecera).
      studentId: { not: null },
    };

    const delAlcance: Prisma.AnswerSheetWhereInput | undefined = courseIds
      ? { student: { group: { courseId: { in: courseIds } } } }
      : undefined;

    const hojas = await prisma.answerSheet.findMany({
      where: delAlcance ? { AND: [delTenant, delAlcance] } : delTenant,
      select: {
        id: true,
        bundleId: true,
        evaluationId: true,
        score: true,
        totalCorrect: true,
        totalQuestions: true,
        status: true,
        createdAt: true,
        updatedAt: true,
        student: {
          select: {
            id: true,
            code: true,
            lastName1: true,
            lastName2: true,
            firstName1: true,
            firstName2: true,
            group: {
              select: {
                id: true,
                name: true,
                courseId: true,
                course: { select: { name: true } },
              },
            },
          },
        },
        bundle: {
          select: {
            id: true,
            periodId: true,
            period: {
              select: { id: true, name: true, academicYear: { select: { year: true } } },
            },
          },
        },
        evaluation: {
          select: {
            id: true,
            periodId: true,
            period: {
              select: { id: true, name: true, academicYear: { select: { year: true } } },
            },
          },
        },
      },
      // Descendente por `updatedAt`: al agrupar, la primera de cada grupo es
      // la hoja vigente (la última que alguien tocó).
      orderBy: { updatedAt: "desc" },
    });

    // Agrupamos por (prueba × estudiante). Una fila por par.
    const grupos = new Map<string, typeof hojas>();
    for (const h of hojas) {
      const periodId = h.bundle?.periodId ?? h.evaluation?.periodId ?? null;
      // La hoja sin estudiante identificado no es participación de nadie.
      const studentId = h.student?.id ?? null;
      // Hoja sin prueba o sin estudiante: no hay fila que reportar.
      if (!periodId || !studentId) continue;
      const clave = `${periodId}|${studentId}`;
      grupos.set(clave, [...(grupos.get(clave) ?? []), h]);
    }

    const filas: EstudiantePruebaRow[] = [];
    for (const [clave, hojasDelPar] of grupos) {
      const vigente = hojasDelPar[0]!;
      const alumno = vigente.student;
      // `studentId: { not: null }` en el where garantiza el estudiante, pero
      // Prisma no lo puede expresar en el tipo: el guard mantiene el map total.
      if (!alumno) continue;
      const grupo = alumno.group;

      const period = vigente.bundle?.period ?? vigente.evaluation?.period;
      // El grupo clave ya se armó con un periodId que existe; si el periodo no
      // viene (relación eliminada), la fila no se puede ubicar.
      if (!period) continue;

      const cuadernillos = new Set(
        hojasDelPar.map((h) => h.bundleId ?? h.evaluationId).filter((x): x is string => x !== null),
      );

      filas.push({
        id: clave,
        periodId: period.id,
        periodName: period.name,
        year: period.academicYear.year,
        studentId: alumno.id,
        studentName: nombreCompleto(alumno),
        studentCode: alumno.code,
        courseId: grupo.courseId,
        courseName: grupo.course.name,
        groupId: grupo.id,
        groupName: grupo.name,
        hojas: hojasDelPar.length,
        cuadernillos: cuadernillos.size,
        estado: estadoDeHoja(vigente.score, vigente.status),
        puntaje:
          vigente.score === null
            ? null
            : calcularPuntaje(vigente.totalCorrect, vigente.totalQuestions),
        escaneadaAt: vigente.createdAt,
      });
    }

    // Orden de lectura: lo más reciente primero (año desc, luego prueba), y
    // dentro de la prueba por grado, grupo y apellido — que es como se lee
    // una lista de asistencia.
    return filas.sort(
      (a, b) =>
        b.year - a.year ||
        a.periodName.localeCompare(b.periodName, "es", { numeric: true }) ||
        a.courseName.localeCompare(b.courseName, "es", { numeric: true }) ||
        a.groupName.localeCompare(b.groupName, "es", { numeric: true }) ||
        a.studentName.localeCompare(b.studentName, "es") ||
        a.studentCode.localeCompare(b.studentCode, "es"),
    );
  }
}
