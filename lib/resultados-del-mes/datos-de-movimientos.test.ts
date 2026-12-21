/**
 * Lectura del historial de movimientos (issue #46 de Noventa Camisetas). Se
 * prueba con un cliente de Supabase simulado: el test revisa la consulta que se
 * arma, el corte de a tandas y el manejo de errores.
 */
import { describe, expect, it } from "vitest";

import {
  cantidadDeLaUrl,
  leerMovimientos,
  MOVIMIENTOS_POR_TANDA,
  periodoDeLaUrl,
} from "./datos-de-movimientos";
import type { FilaDeLaCaja } from "./movimientos";

type Llamada = [metodo: string, ...args: unknown[]];

/** Supabase corta cada respuesta en 1000 filas, sin avisar. */
const TOPE_DE_SUPABASE = 1000;

/**
 * Cliente simulado de una sola tabla: devuelve las filas dadas respetando el
 * tramo pedido y el tope de Supabase. `llamadas` guarda la primera consulta;
 * `tramos`, el `range` de todas.
 */
function clienteSimulado(filas: FilaDeLaCaja[] | null, error: { message: string } | null = null) {
  const llamadas: Llamada[] = [];
  const tramos: [number, number][] = [];
  const tablas: string[] = [];
  const cliente = {
    from(tabla: string) {
      tablas.push(tabla);
      const primera = tablas.length === 1;
      let desde = 0;
      let hasta = Infinity;
      const consulta = {
        then: (resolver: (r: unknown) => unknown, rechazar?: (e: unknown) => unknown) => {
          const data = filas?.slice(desde, hasta + 1).slice(0, TOPE_DE_SUPABASE) ?? null;
          return Promise.resolve({ data, error }).then(resolver, rechazar);
        },
      } as Record<string, unknown>;
      for (const metodo of ["select", "eq", "gte", "lt", "order", "range"]) {
        consulta[metodo] = (...args: unknown[]) => {
          if (primera) llamadas.push([metodo, ...args]);
          if (metodo === "range") {
            [desde, hasta] = args as [number, number];
            tramos.push([desde, hasta]);
          }
          return consulta;
        };
      }
      return consulta;
    },
  };
  return { cliente, llamadas, tramos, tablas };
}

const fila = (n: number, datos: Partial<FilaDeLaCaja> = {}): FilaDeLaCaja => ({
  id: `m${n}`,
  direction: "out",
  amount_cents: 100,
  description: `Movimiento ${n}`,
  entry_date: "2026-12-19",
  status: "paid",
  ...datos,
});

const filas = (cantidad: number) => Array.from({ length: cantidad }, (_, i) => fila(i + 1));

describe("periodoDeLaUrl", () => {
  const ahora = new Date("2026-12-20T15:00:00Z");

  it("desde un mes, muestra ese mes", () => {
    expect(periodoDeLaUrl({ mes: "2026-11" }, ahora)).toEqual({
      mes: "2026-11",
      periodo: { vista: "mes", mes: "2026-11" },
    });
  });

  it("la pestaña del año muestra el año de ese mes", () => {
    expect(periodoDeLaUrl({ mes: "2025-12", ver: "anio" }, ahora)).toEqual({
      mes: "2025-12",
      periodo: { vista: "anio", anio: "2025" },
    });
  });

  it("todo muestra la historia completa y recuerda de qué mes se vino", () => {
    expect(periodoDeLaUrl({ mes: "2026-11", ver: "todo" }, ahora)).toEqual({
      mes: "2026-11",
      periodo: { vista: "todo" },
    });
  });

  it("sin mes, o con uno inválido, usa el mes actual en Argentina", () => {
    for (const mes of [undefined, "2026-13", "diciembre"]) {
      expect(periodoDeLaUrl({ mes }, ahora).periodo).toEqual({ vista: "mes", mes: "2026-12" });
    }
  });
});

describe("cantidadDeLaUrl", () => {
  it("sin cantidad, muestra la primera tanda", () => {
    expect(cantidadDeLaUrl(undefined)).toBe(MOVIMIENTOS_POR_TANDA);
  });

  it("acepta una cantidad de tandas completas", () => {
    expect(cantidadDeLaUrl(String(MOVIMIENTOS_POR_TANDA * 3))).toBe(MOVIMIENTOS_POR_TANDA * 3);
  });

  it("una cantidad inválida vuelve a la primera tanda", () => {
    for (const valor of ["0", "-50", "abc", "75", "1e3", ""]) {
      expect(cantidadDeLaUrl(valor)).toBe(MOVIMIENTOS_POR_TANDA);
    }
  });
});

describe("leerMovimientos", () => {
  it("lee la caja de la empresa en el período, de lo más nuevo a lo más viejo", async () => {
    const { cliente, llamadas, tablas } = clienteSimulado([]);

    await leerMovimientos(cliente as never, "org-1", { vista: "mes", mes: "2026-12" }, 50);

    expect(tablas[0]).toBe("financial_entries");
    expect(llamadas).toEqual([
      ["select", "id, direction, amount_cents, description, entry_date, status"],
      ["eq", "organization_id", "org-1"],
      ["gte", "entry_date", "2026-12-01"],
      ["lt", "entry_date", "2027-01-01"],
      ["order", "entry_date", { ascending: false }],
      ["order", "created_at", { ascending: false }],
      ["order", "id", { ascending: false }],
      ["range", 0, 50],
    ]);
  });

  it("todo no filtra por fecha", async () => {
    const { cliente, llamadas } = clienteSimulado([]);

    await leerMovimientos(cliente as never, "org-1", { vista: "todo" }, 50);

    expect(llamadas.map(([metodo]) => metodo)).not.toContain("gte");
    expect(llamadas.map(([metodo]) => metodo)).not.toContain("lt");
  });

  it("devuelve la cantidad pedida, con su signo, y avisa si hay más", async () => {
    const { cliente } = clienteSimulado([
      fila(1, { direction: "in", amount_cents: 5_000 }),
      fila(2, { direction: "out", amount_cents: 2_000, status: "pending" }),
      fila(3),
    ]);

    const { renglones, hayMas } = await leerMovimientos(
      cliente as never,
      "org-1",
      { vista: "todo" },
      2,
    );

    expect(renglones.map((r) => [r.id, r.montoCents, r.pendiente])).toEqual([
      ["m1", 5_000, false],
      ["m2", -2_000, true],
    ]);
    expect(hayMas).toBe(true);
  });

  it("cuando no quedan más, no ofrece ver más", async () => {
    const { cliente } = clienteSimulado(filas(50));

    const { renglones, hayMas } = await leerMovimientos(
      cliente as never,
      "org-1",
      { vista: "todo" },
      50,
    );

    expect(renglones).toHaveLength(50);
    expect(hayMas).toBe(false);
  });

  it("pasando las 1000 filas lee de a tandas, sin cortar ni repetir", async () => {
    const { cliente, tramos } = clienteSimulado(filas(1_300));

    const { renglones, hayMas } = await leerMovimientos(
      cliente as never,
      "org-1",
      { vista: "todo" },
      1_200,
    );

    expect(renglones.map((r) => r.id)).toEqual(filas(1_200).map((f) => f.id));
    expect(hayMas).toBe(true);
    expect(tramos).toEqual([
      [0, 499],
      [500, 999],
      [1_000, 1_200],
    ]);
  });

  it("si la base falla, avisa con un error claro", async () => {
    const { cliente } = clienteSimulado(null, { message: "sin conexión" });

    await expect(leerMovimientos(cliente as never, "org-1", { vista: "todo" }, 50)).rejects.toThrow(
      "No se pudieron leer los movimientos: sin conexión",
    );
  });
});
