/**
 * Lectura de los datos del mes para la pantalla "Resultados" (HU14 de
 * Noventa Camisetas). Se prueba con un cliente de Supabase simulado: el test
 * revisa la consulta que se arma y cómo se convierten las filas.
 */
import { describe, expect, it } from "vitest";

import { leerDatosDelMes, mesDeLaUrl, rangoDelMes } from "./datos-del-mes";

type Llamada = [metodo: string, ...args: unknown[]];

/** Cliente simulado: anota cada llamada por tabla y devuelve las filas dadas. */
function clienteSimulado(
  respuestas: Record<string, { data: unknown[] | null; error: { message: string } | null }>,
) {
  const llamadas: Record<string, Llamada[]> = {};
  const cliente = {
    from(tabla: string) {
      const registro: Llamada[] = (llamadas[tabla] = []);
      const consulta = {
        then: (resolver: (r: unknown) => unknown, rechazar?: (e: unknown) => unknown) =>
          Promise.resolve(respuestas[tabla]).then(resolver, rechazar),
      } as Record<string, unknown>;
      for (const metodo of ["select", "eq", "in", "gte", "lt"]) {
        consulta[metodo] = (...args: unknown[]) => {
          registro.push([metodo, ...args]);
          return consulta;
        };
      }
      return consulta;
    },
  };
  return { cliente, llamadas };
}

const sinFilas = { data: [], error: null };

describe("rangoDelMes", () => {
  it("marzo va del 1 de marzo al 1 de abril, en hora de Argentina", () => {
    expect(rangoDelMes("2026-03")).toEqual({
      desdeFecha: "2026-03-01",
      hastaFecha: "2026-04-01",
      desdeMomento: "2026-03-01T00:00:00-03:00",
      hastaMomento: "2026-04-01T00:00:00-03:00",
    });
  });

  it("diciembre termina el 1 de enero del año siguiente", () => {
    expect(rangoDelMes("2026-12").hastaFecha).toBe("2027-01-01");
  });
});

describe("mesDeLaUrl", () => {
  const hoy = new Date("2026-12-18T15:00:00Z");

  it("usa el mes de la dirección si es válido", () => {
    expect(mesDeLaUrl("2026-03", hoy)).toBe("2026-03");
  });

  it("sin mes, o con uno inválido, usa el mes actual", () => {
    expect(mesDeLaUrl(undefined, hoy)).toBe("2026-12");
    expect(mesDeLaUrl("2026-13", hoy)).toBe("2026-12");
    expect(mesDeLaUrl("marzo", hoy)).toBe("2026-12");
  });

  it("el mes actual es el de Argentina: el 1/1 a las 01:00 UTC todavía es diciembre", () => {
    expect(mesDeLaUrl(undefined, new Date("2027-01-01T01:00:00Z"))).toBe("2026-12");
  });
});

describe("leerDatosDelMes", () => {
  it("trae solo las ventas registradas de la organización en el mes", async () => {
    const { cliente, llamadas } = clienteSimulado({
      catalog_product_sales: {
        data: [
          { product_id: "boca", quantity: 2, unit_price_cents: 5_000_000, unit_cost_cents: null },
        ],
        error: null,
      },
      financial_entries: sinFilas,
      catalog_products: sinFilas,
    });

    const datos = await leerDatosDelMes(cliente as never, "org-1", "2026-03");

    expect(llamadas.catalog_product_sales).toEqual([
      ["select", "product_id, quantity, unit_price_cents, unit_cost_cents"],
      ["eq", "organization_id", "org-1"],
      ["eq", "status", "registered"],
      ["gte", "created_at", "2026-03-01T00:00:00-03:00"],
      ["lt", "created_at", "2026-04-01T00:00:00-03:00"],
    ]);
    expect(datos.ventas).toEqual([
      { productoId: "boca", cantidad: 2, precioUnitarioCents: 5_000_000, costoUnitarioCents: null },
    ]);
  });

  it("trae como gastos los egresos manuales y recurrentes del mes, pagados o pendientes", async () => {
    const { cliente, llamadas } = clienteSimulado({
      catalog_product_sales: sinFilas,
      financial_entries: {
        data: [{ amount_cents: 1_000_000 }, { amount_cents: 2_000_000 }],
        error: null,
      },
      catalog_products: sinFilas,
    });

    const datos = await leerDatosDelMes(cliente as never, "org-1", "2026-03");

    expect(llamadas.financial_entries).toEqual([
      ["select", "amount_cents"],
      ["eq", "organization_id", "org-1"],
      ["eq", "direction", "out"],
      ["in", "origin", ["manual", "recurring"]],
      ["gte", "entry_date", "2026-03-01"],
      ["lt", "entry_date", "2026-04-01"],
    ]);
    expect(datos.gastosCents).toEqual([1_000_000, 2_000_000]);
  });

  it("trae los productos de la organización con su nombre, stock y costo", async () => {
    const { cliente, llamadas } = clienteSimulado({
      catalog_product_sales: sinFilas,
      financial_entries: sinFilas,
      catalog_products: {
        data: [
          {
            id: "boca",
            nome: "Boca 2026",
            controla_estoque: true,
            quantidade: 4,
            custo_cents: 3_000_000,
          },
        ],
        error: null,
      },
    });

    const datos = await leerDatosDelMes(cliente as never, "org-1", "2026-03");

    expect(llamadas.catalog_products).toEqual([
      ["select", "id, nome, controla_estoque, quantidade, custo_cents"],
      ["eq", "organization_id", "org-1"],
    ]);
    expect(datos.productos).toEqual([
      {
        productoId: "boca",
        nombre: "Boca 2026",
        controlaStock: true,
        unidades: 4,
        costoUnitarioCents: 3_000_000,
      },
    ]);
  });

  it("si la base devuelve un error, avisa con un error en vez de mostrar números incompletos", async () => {
    const { cliente } = clienteSimulado({
      catalog_product_sales: sinFilas,
      financial_entries: { data: null, error: { message: "sin permiso" } },
      catalog_products: sinFilas,
    });

    await expect(leerDatosDelMes(cliente as never, "org-1", "2026-03")).rejects.toThrow(
      "No se pudieron leer los gastos del mes: sin permiso",
    );
  });
});
