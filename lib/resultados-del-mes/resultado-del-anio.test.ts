/**
 * R21 — resultado del año (issue #45 de Noventa Camisetas): una fila por mes,
 * calculada con la misma regla del mes (R17), y el total como suma de las filas.
 */
import { describe, expect, it } from "vitest";

import { resultadoDelMes, type VentaDelMes } from "./resultado";
import { anioDeLaUrl, aniosParaElegir, mesesDelAnio, resultadoDelAnio } from "./resultado-del-anio";

const venta = (datos: Partial<VentaDelMes> = {}): VentaDelMes => ({
  productoId: "boca",
  cantidad: 2,
  precioUnitarioCents: 5_000_000,
  costoUnitarioCents: 3_000_000,
  ...datos,
});

describe("resultadoDelAnio", () => {
  const meses = [
    { mes: "2026-03", ventas: [venta()], gastosCents: [1_000_000] },
    { mes: "2026-02", ventas: [], gastosCents: [4_000_000] },
    { mes: "2026-01", ventas: [], gastosCents: [] },
  ];

  it("cada mes tiene las mismas ventas y la misma ganancia que su detalle", () => {
    const { meses: filas } = resultadoDelAnio(meses);

    expect(filas).toEqual(
      meses.map(({ mes, ventas, gastosCents }) => {
        const { ventasCents, resultadoCents } = resultadoDelMes(ventas, gastosCents);
        return { mes, ventasCents, resultadoCents };
      }),
    );
  });

  it("el total del año es la suma de los meses que se muestran", () => {
    const anio = resultadoDelAnio(meses);

    expect(anio.ventasCents).toBe(10_000_000);
    expect(anio.resultadoCents).toBe(-1_000_000);
    expect(anio.resultadoCents).toBe(anio.meses.reduce((t, m) => t + m.resultadoCents, 0));
  });

  it("un mes sin ventas pero con gastos es una pérdida; sin nada, queda en $ 0", () => {
    const { meses: filas } = resultadoDelAnio(meses);

    expect(filas[1]).toEqual({ mes: "2026-02", ventasCents: 0, resultadoCents: -4_000_000 });
    expect(filas[2]).toEqual({ mes: "2026-01", ventasCents: 0, resultadoCents: 0 });
  });

  it("los otros ingresos de cada mes suman a su ganancia y al total del año (noventacamisetas#54)", () => {
    const anio = resultadoDelAnio([
      { mes: "2026-02", ventas: [], gastosCents: [], ingresosCents: [1_000_000] },
      { mes: "2026-01", ventas: [venta()], gastosCents: [1_000_000], ingresosCents: [500_000] },
    ]);

    expect(anio.meses).toEqual([
      { mes: "2026-02", ventasCents: 0, resultadoCents: 1_000_000 },
      { mes: "2026-01", ventasCents: 10_000_000, resultadoCents: 3_500_000 },
    ]);
    expect(anio.resultadoCents).toBe(4_500_000);
  });

  it("informa las ventas sin costo de todo el año, con los productos sin repetir", () => {
    const sinCosto = venta({ costoUnitarioCents: null });
    const anio = resultadoDelAnio([
      { mes: "2026-02", ventas: [sinCosto], gastosCents: [] },
      { mes: "2026-01", ventas: [sinCosto, venta()], gastosCents: [] },
    ]);

    expect(anio.ventasSinCosto).toBe(2);
    expect(anio.productosSinCosto).toEqual(["boca"]);
  });
});

describe("mesesDelAnio", () => {
  const hoy = new Date("2026-03-18T15:00:00Z");

  it("en el año actual, del mes de hoy para atrás: los que no llegaron no aparecen", () => {
    expect(mesesDelAnio("2026", hoy)).toEqual(["2026-03", "2026-02", "2026-01"]);
  });

  it("en un año anterior, los 12 meses, del más nuevo al más viejo", () => {
    const meses = mesesDelAnio("2025", hoy);
    expect(meses).toHaveLength(12);
    expect(meses[0]).toBe("2025-12");
    expect(meses[11]).toBe("2025-01");
  });
});

describe("anioDeLaUrl", () => {
  const hoy = new Date("2026-12-18T15:00:00Z");

  it("usa el año de la dirección si es válido", () => {
    expect(anioDeLaUrl("2025", hoy)).toBe("2025");
  });

  it("con uno inválido o que todavía no llegó, usa el actual", () => {
    expect(anioDeLaUrl("", hoy)).toBe("2026");
    expect(anioDeLaUrl("veinte", hoy)).toBe("2026");
    expect(anioDeLaUrl("2027", hoy)).toBe("2026");
  });

  it("el año actual es el de Argentina: el 1/1 a las 01:00 UTC todavía es el anterior", () => {
    expect(anioDeLaUrl(undefined, new Date("2027-01-01T01:00:00Z"))).toBe("2026");
  });
});

describe("aniosParaElegir", () => {
  const hoy = new Date("2027-05-01T15:00:00Z");

  it("va del año actual al primero con movimientos", () => {
    expect(aniosParaElegir("2025", "2027", hoy)).toEqual(["2027", "2026", "2025"]);
  });

  it("sin movimientos, solo el actual; y siempre incluye el año que se está viendo", () => {
    expect(aniosParaElegir(null, "2027", hoy)).toEqual(["2027"]);
    expect(aniosParaElegir("2027", "2026", hoy)).toEqual(["2027", "2026"]);
  });
});
