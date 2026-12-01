/**
 * Tests del use case `ListEstudiantesPrueba` con reader y scope in-memory.
 *
 * Lo que se fija acá es la regla de acceso, que es la razón de existir del use
 * case: el ECU_LIDER ve solo sus grados, y ese recorte ocurre en el servidor.
 * Un test que solo mirara la UI no lo probaría — el filtro de la tabla es UX.
 */
import { describe, expect, it } from "vitest";
import type { AuthenticatedUser } from "@/shared/application/authenticated-user";
import {
  ListEstudiantesPrueba,
  type EstudiantesPruebaReader,
} from "@/modules/consultas/application/list-estudiantes-prueba";
import type { LeaderScopeReader } from "@/modules/consultas/application/list-calificaciones";
import {
  resumenPorPrueba,
  type EstudiantePruebaRow,
} from "@/modules/consultas/domain/queries/estudiantes-prueba/estudiante-prueba-row";

const master: AuthenticatedUser = { userId: "u1", institutionId: "i1", roles: ["ECU_MASTER"] };
const lider: AuthenticatedUser = { userId: "u2", institutionId: "i1", roles: ["ECU_LIDER"] };
const teacher: AuthenticatedUser = { userId: "u3", institutionId: "i1", roles: ["TEACHER"] };
const liderYMaster: AuthenticatedUser = {
  userId: "u4",
  institutionId: "i1",
  roles: ["ECU_LIDER", "ECU_MASTER"],
};

function fila(over: Partial<EstudiantePruebaRow> = {}): EstudiantePruebaRow {
  return {
    id: "p1|s1",
    periodId: "p1",
    periodName: "I Periodo",
    year: 2026,
    studentId: "s1",
    studentName: "PEREZ, ANA",
    studentCode: "100",
    courseId: "c1",
    courseName: "6°",
    groupId: "g1",
    groupName: "6-01",
    hojas: 1,
    cuadernillos: 1,
    estado: "calificada",
    puntaje: 8,
    escaneadaAt: new Date("2026-09-01"),
    ...over,
  };
}

/** Registra con qué argumentos se llamó, para verificar el recorte. */
class ReaderFake implements EstudiantesPruebaReader {
  llamadas: { institutionId: string; courseIds?: string[] }[] = [];
  constructor(private readonly filas: EstudiantePruebaRow[] = []) {}
  async listByInstitution(institutionId: string, courseIds?: string[]) {
    this.llamadas.push({ institutionId, courseIds });
    return courseIds
      ? this.filas.filter((f) => f.courseId && courseIds.includes(f.courseId))
      : this.filas;
  }
}
class ScopeFake implements LeaderScopeReader {
  constructor(private readonly cursos: string[]) {}
  async listAssignedCourseIds() {
    return this.cursos;
  }
}

describe("ListEstudiantesPrueba — acceso", () => {
  it("el TEACHER no puede correr la consulta", async () => {
    const r = await new ListEstudiantesPrueba(new ReaderFake(), new ScopeFake([])).execute({
      actor: teacher,
    });
    expect(r.ok).toBe(false);
  });

  it("el ECU_MASTER ve toda la institución, sin recorte por grado", async () => {
    const reader = new ReaderFake([fila()]);
    const r = await new ListEstudiantesPrueba(reader, new ScopeFake([])).execute({ actor: master });
    expect(r.ok).toBe(true);
    expect(reader.llamadas[0]).toEqual({ institutionId: "i1", courseIds: undefined });
  });

  it("el ECU_LIDER se acota a sus grados asignados", async () => {
    const reader = new ReaderFake([
      fila({ courseId: "c1" }),
      fila({ id: "p1|s2", courseId: "c9" }),
    ]);
    const r = await new ListEstudiantesPrueba(reader, new ScopeFake(["c1"])).execute({
      actor: lider,
    });
    expect(r.ok).toBe(true);
    expect(reader.llamadas[0]!.courseIds).toEqual(["c1"]);
    if (r.ok) expect(r.value.map((f) => f.studentId)).toEqual(["s1"]);
  });

  it("un líder sin grados asignados no ve nada y no consulta la BD", async () => {
    const reader = new ReaderFake([fila()]);
    const r = await new ListEstudiantesPrueba(reader, new ScopeFake([])).execute({ actor: lider });
    expect(r.ok && r.value).toEqual([]);
    // Clave: [] no debe degradar a "sin filtro" y devolver toda la institución.
    expect(reader.llamadas).toHaveLength(0);
  });

  it("si es líder y master a la vez, gana el rol más amplio", async () => {
    const reader = new ReaderFake([fila()]);
    await new ListEstudiantesPrueba(reader, new ScopeFake(["c1"])).execute({ actor: liderYMaster });
    expect(reader.llamadas[0]!.courseIds).toBeUndefined();
  });

  it("siempre consulta con la institución del actor", async () => {
    const reader = new ReaderFake();
    await new ListEstudiantesPrueba(reader, new ScopeFake([])).execute({
      actor: { ...master, institutionId: "otra" },
    });
    expect(reader.llamadas[0]!.institutionId).toBe("otra");
  });
});

describe("resumenPorPrueba — conteo por prueba", () => {
  it("cuenta los estudiantes de cada prueba", () => {
    const filas = [
      fila({ id: "p1|s1", periodId: "p1", periodName: "I Periodo", year: 2026 }),
      fila({ id: "p1|s2", periodId: "p1", periodName: "I Periodo", year: 2026 }),
      fila({ id: "p2|s3", periodId: "p2", periodName: "II Periodo", year: 2026 }),
    ];
    const resumen = resumenPorPrueba(filas);
    expect(resumen).toHaveLength(2);
    expect(resumen[0]).toMatchObject({
      periodId: "p1",
      estudiantes: 2,
      conNota: 2,
      sinCalificar: 0,
    });
    expect(resumen[1]).toMatchObject({ periodId: "p2", estudiantes: 1 });
  });

  it("parte el conteo entre con nota y sin calificar", () => {
    const filas = [
      fila({ id: "p1|s1", puntaje: 7 }),
      fila({ id: "p1|s2", puntaje: null, estado: "pendiente" }),
      fila({ id: "p1|s3", puntaje: null, estado: "observaciones" }),
    ];
    const resumen = resumenPorPrueba(filas);
    expect(resumen[0]).toMatchObject({ estudiantes: 3, conNota: 1, sinCalificar: 2 });
  });

  it("sin filas no hay resumen", () => {
    expect(resumenPorPrueba([])).toEqual([]);
  });
});
