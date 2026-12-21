/**
 * Lectura de los datos del mes para la pantalla "Resultados" (HU14 de
 * Noventa Camisetas). Se prueba con un cliente de Supabase simulado: el test
 * revisa la consulta que se arma y cómo se convierten las filas.
 */
import { describe, expect, it } from "vitest";

import {
  leerDatosDelAnio,
  leerDatosDelMes,
  leerPrimerAnio,
  mesDeLaUrl,
  rangoDelMes,
} from "./datos-del-mes";

type Llamada = [metodo: string, ...args: unknown[]];

/** Supabase corta cada respuesta en 1000 filas, sin avisar. */
const TOPE_DE_SUPABASE = 1000;

/**
 * Cliente simulado: anota las llamadas por tabla y devuelve las filas dadas,
 * respetando el tramo pedido y el tope de Supabase. `llamadas` guarda la
 * primera consulta a cada tabla; `tramos`, el `range` de todas.
 *
 * La consulta de las anulaciones (`origin = 'reversal'`) y la de los otros
 * ingresos (`direction = 'in'`) también leen `financial_entries`: se responden
 * y se anotan aparte, como `financial_entries:anulaciones` y
 * `financial_entries:ingresos`, y sin respuesta dada no traen filas.
 */
function clienteSimulado(
  respuestas: Record<string, { data: unknown[] | null; error: { message: string } | null }>,
) {
  const llamadas: Record<string, Llamada[]> = {};
  const tramos: Record<string, unknown[][]> = {};
  const cliente = {
    from(tabla: string) {
      const registro: Llamada[] = [];
      let desde = 0;
      let hasta = Infinity;
      const consulta = {
        then: (resolver: (r: unknown) => unknown, rechazar?: (e: unknown) => unknown) => {
          const esAnulacion = registro.some(
            ([metodo, columna, valor]) =>
              metodo === "eq" && columna === "origin" && valor === "reversal",
          );
          const esIngreso = registro.some(
            ([metodo, columna, valor]) =>
              metodo === "eq" && columna === "direction" && valor === "in",
          );
          const clave = esAnulacion
            ? `${tabla}:anulaciones`
            : esIngreso
              ? `${tabla}:ingresos`
              : tabla;
          llamadas[clave] ??= registro;
          const { data, error } = respuestas[clave] ?? sinFilas;
          const filas = data?.slice(desde, hasta + 1).slice(0, TOPE_DE_SUPABASE) ?? null;
          return Promise.resolve({ data: filas, error }).then(resolver, rechazar);
        },
      } as Record<string, unknown>;
      for (const metodo of ["select", "eq", "in", "gte", "lt", "order", "limit", "range"]) {
        consulta[metodo] = (...args: unknown[]) => {
          registro.push([metodo, ...args]);
          if (metodo === "range") {
            [desde, hasta] = args as [number, number];
            (tramos[tabla] ??= []).push(args);
          }
          return consulta;
        };
      }
      return consulta;
    },
  };
  return { cliente, llamadas, tramos };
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
          {
            product_id: "boca",
            quantity: 2,
            unit_price_cents: 5_000_000,
            unit_cost_cents: null,
            created_at: "2026-03-10T15:00:00+00:00",
          },
        ],
        error: null,
      },
      financial_entries: sinFilas,
      catalog_products: sinFilas,
    });

    const datos = await leerDatosDelMes(cliente as never, "org-1", "2026-03");

    expect(llamadas.catalog_product_sales).toEqual([
      ["select", "product_id, quantity, unit_price_cents, unit_cost_cents, created_at"],
      ["eq", "organization_id", "org-1"],
      ["eq", "status", "registered"],
      ["gte", "created_at", "2026-03-01T00:00:00-03:00"],
      ["lt", "created_at", "2026-04-01T00:00:00-03:00"],
      ["order", "created_at"],
      ["order", "id"],
      ["range", 0, 499],
    ]);
    expect(datos.ventas).toEqual([
      { productoId: "boca", cantidad: 2, precioUnitarioCents: 5_000_000, costoUnitarioCents: null },
    ]);
  });

  it("trae como gastos los egresos manuales y recurrentes del mes, pagados o pendientes", async () => {
    const { cliente, llamadas } = clienteSimulado({
      catalog_product_sales: sinFilas,
      financial_entries: {
        data: [
          { amount_cents: 1_000_000, entry_date: "2026-03-01" },
          { amount_cents: 2_000_000, entry_date: "2026-03-31" },
        ],
        error: null,
      },
      catalog_products: sinFilas,
    });

    const datos = await leerDatosDelMes(cliente as never, "org-1", "2026-03");

    expect(llamadas.financial_entries).toEqual([
      ["select", "id, amount_cents, entry_date"],
      ["eq", "organization_id", "org-1"],
      ["eq", "direction", "out"],
      ["in", "origin", ["manual", "recurring"]],
      ["gte", "entry_date", "2026-03-01"],
      ["lt", "entry_date", "2026-04-01"],
      ["order", "entry_date"],
      ["order", "id"],
      ["range", 0, 499],
    ]);
    expect(datos.gastosCents).toEqual([1_000_000, 2_000_000]);
  });

  it("un gasto anulado no cuenta (noventacamisetas#53)", async () => {
    const { cliente, llamadas } = clienteSimulado({
      catalog_product_sales: sinFilas,
      financial_entries: {
        data: [
          { id: "g-1", amount_cents: 1_000_000, entry_date: "2026-03-01" },
          { id: "g-2", amount_cents: 3_000_000, entry_date: "2026-03-10" },
        ],
        error: null,
      },
      "financial_entries:anulaciones": {
        data: [{ reverses_entry_id: "g-2" }],
        error: null,
      },
      catalog_products: sinFilas,
    });

    const datos = await leerDatosDelMes(cliente as never, "org-1", "2026-03");

    expect(datos.gastosCents).toEqual([1_000_000]);
    // Las anulaciones se leen sin mirar la fecha, porque la anulación lleva
    // la fecha del día en que se hizo. Sirven para gastos y para ingresos.
    expect(llamadas["financial_entries:anulaciones"]).toEqual([
      ["select", "reverses_entry_id"],
      ["eq", "organization_id", "org-1"],
      ["eq", "origin", "reversal"],
      ["order", "id"],
      ["range", 0, 499],
    ]);
  });

  it("trae como otros ingresos los ingresos manuales y recurrentes del mes, sin los anulados (noventacamisetas#54)", async () => {
    const { cliente, llamadas } = clienteSimulado({
      catalog_product_sales: sinFilas,
      financial_entries: sinFilas,
      "financial_entries:ingresos": {
        data: [
          { id: "i-1", amount_cents: 1_000_000, entry_date: "2026-03-02" },
          { id: "i-2", amount_cents: 500_000, entry_date: "2026-03-20" },
        ],
        error: null,
      },
      "financial_entries:anulaciones": { data: [{ reverses_entry_id: "i-2" }], error: null },
      catalog_products: sinFilas,
    });

    const datos = await leerDatosDelMes(cliente as never, "org-1", "2026-03");

    expect(datos.ingresosCents).toEqual([1_000_000]);
    // Solo los cargados a mano: los ingresos de las ventas ya están en "Ventas".
    expect(llamadas["financial_entries:ingresos"]).toEqual([
      ["select", "id, amount_cents, entry_date"],
      ["eq", "organization_id", "org-1"],
      ["eq", "direction", "in"],
      ["in", "origin", ["manual", "recurring"]],
      ["gte", "entry_date", "2026-03-01"],
      ["lt", "entry_date", "2026-04-01"],
      ["order", "entry_date"],
      ["order", "id"],
      ["range", 0, 499],
    ]);
  });

  it("el año tampoco cuenta los gastos anulados", async () => {
    const { cliente } = clienteSimulado({
      catalog_product_sales: sinFilas,
      financial_entries: {
        data: [
          { id: "g-1", amount_cents: 1_000_000, entry_date: "2026-02-01" },
          { id: "g-2", amount_cents: 3_000_000, entry_date: "2026-03-10" },
        ],
        error: null,
      },
      "financial_entries:anulaciones": { data: [{ reverses_entry_id: "g-1" }], error: null },
      catalog_products: sinFilas,
    });

    const { meses } = await leerDatosDelAnio(cliente as never, "org-1", ["2026-03", "2026-02"]);

    expect(meses.map((m) => [m.mes, m.gastosCents])).toEqual([
      ["2026-03", [3_000_000]],
      ["2026-02", []],
    ]);
  });

  it("el año reparte los otros ingresos en su mes y no cuenta los anulados", async () => {
    const { cliente } = clienteSimulado({
      catalog_product_sales: sinFilas,
      financial_entries: sinFilas,
      "financial_entries:ingresos": {
        data: [
          { id: "i-1", amount_cents: 1_000_000, entry_date: "2026-02-05" },
          { id: "i-2", amount_cents: 700_000, entry_date: "2026-03-05" },
          { id: "i-3", amount_cents: 200_000, entry_date: "2026-03-09" },
        ],
        error: null,
      },
      "financial_entries:anulaciones": { data: [{ reverses_entry_id: "i-3" }], error: null },
      catalog_products: sinFilas,
    });

    const { meses } = await leerDatosDelAnio(cliente as never, "org-1", ["2026-03", "2026-02"]);

    expect(meses.map((m) => [m.mes, m.ingresosCents])).toEqual([
      ["2026-03", [700_000]],
      ["2026-02", [1_000_000]],
    ]);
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
      ["order", "id"],
      ["range", 0, 499],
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
      "No se pudieron leer los gastos: sin permiso",
    );
  });
});

const filaDeVenta = (created_at: string) => ({
  product_id: "boca",
  quantity: 1,
  unit_price_cents: 100,
  unit_cost_cents: 60,
  created_at,
});

describe("más de 1000 filas", () => {
  const muchasVentas = {
    catalog_product_sales: {
      data: Array.from({ length: 2300 }, () => filaDeVenta("2026-03-10T15:00:00+00:00")),
      error: null,
    },
    financial_entries: {
      data: Array.from({ length: 1200 }, () => ({ amount_cents: 1, entry_date: "2026-03-05" })),
      error: null,
    },
    catalog_products: sinFilas,
  };

  it("el mes las cuenta todas, leyendo de a 500", async () => {
    const { cliente, tramos } = clienteSimulado(muchasVentas);

    const datos = await leerDatosDelMes(cliente as never, "org-1", "2026-03");

    expect(datos.ventas).toHaveLength(2300);
    expect(datos.gastosCents).toHaveLength(1200);
    expect(tramos.catalog_product_sales).toEqual([
      [0, 499],
      [500, 999],
      [1000, 1499],
      [1500, 1999],
      [2000, 2499],
    ]);
  });

  it("el año también", async () => {
    const { cliente } = clienteSimulado(muchasVentas);

    const { meses } = await leerDatosDelAnio(cliente as never, "org-1", ["2026-03", "2026-02"]);

    expect(meses.map((m) => [m.ventas.length, m.gastosCents.length])).toEqual([
      [2300, 1200],
      [0, 0],
    ]);
  });
});

describe("leerDatosDelAnio", () => {
  it("lee del primer mes al último y reparte cada fila en su mes, en hora de Argentina", async () => {
    const { cliente, llamadas } = clienteSimulado({
      catalog_product_sales: {
        data: [
          filaDeVenta("2026-01-31T15:00:00+00:00"),
          // 22 h del 31 de enero en Argentina: todavía es enero.
          filaDeVenta("2026-02-01T01:00:00+00:00"),
          filaDeVenta("2026-02-01T03:00:00+00:00"),
        ],
        error: null,
      },
      financial_entries: {
        data: [{ amount_cents: 700, entry_date: "2026-03-01" }],
        error: null,
      },
      catalog_products: sinFilas,
    });

    const { meses } = await leerDatosDelAnio(cliente as never, "org-1", [
      "2026-03",
      "2026-02",
      "2026-01",
    ]);

    expect(llamadas.catalog_product_sales).toContainEqual([
      "gte",
      "created_at",
      "2026-01-01T00:00:00-03:00",
    ]);
    expect(llamadas.catalog_product_sales).toContainEqual([
      "lt",
      "created_at",
      "2026-04-01T00:00:00-03:00",
    ]);
    expect(llamadas.catalog_product_sales).toContainEqual(["eq", "status", "registered"]);
    expect(meses.map((m) => [m.mes, m.ventas.length, m.gastosCents])).toEqual([
      ["2026-03", 0, [700]],
      ["2026-02", 1, []],
      ["2026-01", 2, []],
    ]);
  });
});

describe("leerPrimerAnio", () => {
  it("es el año más viejo entre la primera venta y el primer gasto", async () => {
    const { cliente } = clienteSimulado({
      catalog_product_sales: { data: [{ created_at: "2026-01-01T01:00:00+00:00" }], error: null },
      financial_entries: { data: [{ entry_date: "2026-04-01" }], error: null },
    });
    expect(await leerPrimerAnio(cliente as never, "org-1")).toBe("2025");
  });

  it("sin ventas ni gastos no hay primer año", async () => {
    const { cliente } = clienteSimulado({
      catalog_product_sales: sinFilas,
      financial_entries: sinFilas,
    });
    expect(await leerPrimerAnio(cliente as never, "org-1")).toBeNull();
  });
});
