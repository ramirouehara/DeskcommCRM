/**
 * R17 — resultado del mes (HU14 de Noventa Camisetas).
 *
 * ventas − costo de lo vendido = ganancia bruta;
 * ganancia bruta − otros gastos = resultado (ganancia o pérdida).
 * Los montos van en centavos, como en todo el CRM.
 */
import { describe, expect, it } from "vitest";

import { gananciaPorProducto, resultadoDelMes, stockSinCosto, valorDelStock } from "./resultado";

describe("resultadoDelMes", () => {
  it("2 de Boca a $ 50.000 con costo $ 30.000 y $ 10.000 de envíos dan $ 30.000", () => {
    const ventas = [
      {
        productoId: "boca",
        cantidad: 2,
        precioUnitarioCents: 5_000_000,
        costoUnitarioCents: 3_000_000,
      },
    ];

    const r = resultadoDelMes(ventas, [1_000_000]);

    expect(r).toEqual({
      ventasCents: 10_000_000,
      costoCents: 6_000_000,
      gananciaBrutaCents: 4_000_000,
      ingresosCents: 0,
      gastosCents: 1_000_000,
      resultadoCents: 3_000_000,
      ventasSinCosto: 0,
      productosSinCosto: [],
    });
  });

  it("un ingreso cargado a mano de $ 10.000 suma al resultado (noventacamisetas#54)", () => {
    const ventas = [
      {
        productoId: "boca",
        cantidad: 2,
        precioUnitarioCents: 5_000_000,
        costoUnitarioCents: 3_000_000,
      },
    ];

    const r = resultadoDelMes(ventas, [1_000_000], [1_000_000]);

    // Ganancia bruta $ 40.000 + otros ingresos $ 10.000 − otros gastos $ 10.000.
    expect(r.gananciaBrutaCents).toBe(4_000_000);
    expect(r.ingresosCents).toBe(1_000_000);
    expect(r.resultadoCents).toBe(4_000_000);
  });

  it("sin ventas, los otros ingresos solos ya son ganancia", () => {
    const r = resultadoDelMes([], [], [500_000, 1_000_000]);

    expect(r.ingresosCents).toBe(1_500_000);
    expect(r.resultadoCents).toBe(1_500_000);
  });

  it("si los gastos superan la ganancia bruta, el resultado es negativo (pérdida)", () => {
    const ventas = [
      {
        productoId: "boca",
        cantidad: 2,
        precioUnitarioCents: 5_000_000,
        costoUnitarioCents: 3_000_000,
      },
    ];

    const r = resultadoDelMes(ventas, [5_000_000]);

    expect(r.gananciaBrutaCents).toBe(4_000_000);
    expect(r.resultadoCents).toBe(-1_000_000);
  });

  it("una venta sin costo cargado cuenta con costo $ 0 y se informa para el aviso", () => {
    const ventas = [
      {
        productoId: "boca",
        cantidad: 1,
        precioUnitarioCents: 5_000_000,
        costoUnitarioCents: 3_000_000,
      },
      {
        productoId: "racing",
        cantidad: 1,
        precioUnitarioCents: 4_500_000,
        costoUnitarioCents: null,
      },
    ];

    const r = resultadoDelMes(ventas, []);

    expect(r.costoCents).toBe(3_000_000);
    expect(r.ventasSinCosto).toBe(1);
    expect(r.productosSinCosto).toEqual(["racing"]);
  });

  it("dos ventas sin costo del mismo producto nombran al producto una sola vez", () => {
    const ventas = [
      {
        productoId: "racing",
        cantidad: 1,
        precioUnitarioCents: 4_500_000,
        costoUnitarioCents: null,
      },
      {
        productoId: "racing",
        cantidad: 2,
        precioUnitarioCents: 4_500_000,
        costoUnitarioCents: null,
      },
    ];

    const r = resultadoDelMes(ventas, []);

    expect(r.ventasSinCosto).toBe(2);
    expect(r.productosSinCosto).toEqual(["racing"]);
  });

  it("un mes sin ventas ni gastos da todo en $ 0", () => {
    expect(resultadoDelMes([], [])).toEqual({
      ventasCents: 0,
      costoCents: 0,
      gananciaBrutaCents: 0,
      ingresosCents: 0,
      gastosCents: 0,
      resultadoCents: 0,
      ventasSinCosto: 0,
      productosSinCosto: [],
    });
  });
});

/**
 * R18 — ganancia por producto: unidades, ventas y ganancia de cada producto,
 * de mayor a menor ganancia.
 */
describe("gananciaPorProducto", () => {
  it("ordena de mayor a menor ganancia aunque se haya vendido después", () => {
    const ventas = [
      {
        productoId: "river",
        cantidad: 1,
        precioUnitarioCents: 4_000_000,
        costoUnitarioCents: 2_500_000,
      },
      {
        productoId: "boca",
        cantidad: 3,
        precioUnitarioCents: 5_000_000,
        costoUnitarioCents: 3_000_000,
      },
    ];

    expect(gananciaPorProducto(ventas)).toEqual([
      { productoId: "boca", unidades: 3, ventasCents: 15_000_000, gananciaCents: 6_000_000 },
      { productoId: "river", unidades: 1, ventasCents: 4_000_000, gananciaCents: 1_500_000 },
    ]);
  });

  it("junta en una fila las ventas del mismo producto", () => {
    const ventas = [
      {
        productoId: "boca",
        cantidad: 1,
        precioUnitarioCents: 5_000_000,
        costoUnitarioCents: 3_000_000,
      },
      {
        productoId: "boca",
        cantidad: 2,
        precioUnitarioCents: 4_500_000,
        costoUnitarioCents: 3_000_000,
      },
    ];

    expect(gananciaPorProducto(ventas)).toEqual([
      { productoId: "boca", unidades: 3, ventasCents: 14_000_000, gananciaCents: 5_000_000 },
    ]);
  });

  it("una venta sin costo cuenta con costo $ 0 en la ganancia del producto", () => {
    const ventas = [
      {
        productoId: "racing",
        cantidad: 1,
        precioUnitarioCents: 4_500_000,
        costoUnitarioCents: null,
      },
    ];

    expect(gananciaPorProducto(ventas)).toEqual([
      { productoId: "racing", unidades: 1, ventasCents: 4_500_000, gananciaCents: 4_500_000 },
    ]);
  });

  it("un mes sin ventas da una lista vacía", () => {
    expect(gananciaPorProducto([])).toEqual([]);
  });
});

describe("valorDelStock", () => {
  it("suma las unidades que quedan y lo que valen al costo actual", () => {
    const productos = [
      { controlaStock: true, unidades: 4, costoUnitarioCents: 3_000_000 },
      { controlaStock: true, unidades: 2, costoUnitarioCents: 2_500_000 },
    ];

    expect(valorDelStock(productos)).toEqual({ unidades: 6, valorCents: 17_000_000 });
  });

  it("un producto sin costo suma unidades pero vale $ 0", () => {
    const productos = [{ controlaStock: true, unidades: 3, costoUnitarioCents: null }];

    expect(valorDelStock(productos)).toEqual({ unidades: 3, valorCents: 0 });
  });

  it("no cuenta los productos que no controlan stock", () => {
    const productos = [
      { controlaStock: false, unidades: 10, costoUnitarioCents: 3_000_000 },
      { controlaStock: true, unidades: 1, costoUnitarioCents: 3_000_000 },
    ];

    expect(valorDelStock(productos)).toEqual({ unidades: 1, valorCents: 3_000_000 });
  });
});

describe("stockSinCosto", () => {
  const producto = (nombre: string, unidades: number, costoUnitarioCents: number | null) => ({
    nombre,
    controlaStock: true,
    unidades,
    costoUnitarioCents,
  });

  it("dice cuántas unidades no tienen costo cargado y de qué productos son", () => {
    const racing = producto("Racing", 4, null);
    const tevez = producto("Tevez 2008", 1, null);

    expect(stockSinCosto([producto("Boca", 2, 3_000_000), racing, tevez])).toEqual({
      unidades: 5,
      productos: [racing, tevez],
    });
  });

  it("no avisa por productos sin unidades, que no controlan stock o con costo $ 0 cargado", () => {
    const productos = [
      producto("Agotada", 0, null),
      { ...producto("Servicio", 3, null), controlaStock: false },
      producto("Regalo", 2, 0),
    ];

    expect(stockSinCosto(productos)).toEqual({ unidades: 0, productos: [] });
  });
});
