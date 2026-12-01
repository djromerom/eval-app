/**
 * Consulta "Estudiantes por prueba": qué estudiantes hicieron cada una de las
 * pruebas de la institución.
 *
 * **Sin filtros.** A diferencia de la consulta de calificaciones (que arranca
 * en la prueba en curso) o del informe por grupo (que exige prueba + grupo),
 * esta trae TODAS las pruebas de una vez: el cruce de todas es el dato, no un
 * recorte.
 *
 * Alcance por rol — el mismo de la consulta de calificaciones:
 *
 *   - `ECU_MASTER` / `SUPER_ADMIN`: ven toda la institución.
 *   - `ECU_LIDER`: ve **solo** los grados que tiene asignados en
 *     `LeaderCourseAssignment`. El recorte se hace en el servidor, no en la
 *     UI: las filas de otros grados nunca se serializan al cliente.
 *
 * Un usuario con ambos roles (líder y master) se trata como master: el rol
 * más amplio gana.
 */
import {
  requireRole,
  hasRole,
  type AuthenticatedUser,
} from "@/shared/application/authenticated-user";
import type { UseCase } from "@/shared/application/use-case";
import { type Result, ok } from "@/shared/domain/result";
import type { EstudiantePruebaRow } from "../domain/queries/estudiantes-prueba/estudiante-prueba-row";
import type { LeaderScopeReader } from "./list-calificaciones";

export interface EstudiantesPruebaReader {
  /** Todos los estudiantes que hicieron una prueba, con su grado resuelto.
   *
   *  `courseIds` acota el resultado a esos grados; `undefined` = sin acotar.
   *  Una lista **vacía** significa "ningún grado asignado" y debe devolver []:
   *  no confundir con `undefined`. */
  listByInstitution(institutionId: string, courseIds?: string[]): Promise<EstudiantePruebaRow[]>;
}

export interface ListEstudiantesPruebaInput {
  actor: AuthenticatedUser;
}

export class ListEstudiantesPrueba implements UseCase<
  ListEstudiantesPruebaInput,
  EstudiantePruebaRow[]
> {
  constructor(
    private readonly reader: EstudiantesPruebaReader,
    private readonly scope: LeaderScopeReader,
  ) {}

  async execute({ actor }: ListEstudiantesPruebaInput): Promise<Result<EstudiantePruebaRow[]>> {
    const authorized = requireRole(actor, "ECU_MASTER", "SUPER_ADMIN", "ECU_LIDER");
    if (!authorized.ok) return authorized;

    // El rol más amplio gana: un líder que además es master ve todo.
    if (hasRole(actor, "ECU_MASTER", "SUPER_ADMIN")) {
      return ok(await this.reader.listByInstitution(actor.institutionId));
    }

    const courseIds = await this.scope.listAssignedCourseIds(actor.institutionId, actor.userId);
    // Sin grados asignados no hay nada que ver. Cortamos antes de ir a la BD:
    // pasar [] a un `IN ()` es un error facil de cometer del otro lado.
    if (courseIds.length === 0) return ok([]);
    return ok(await this.reader.listByInstitution(actor.institutionId, courseIds));
  }
}
