/**
 * R14 — calcular una venta de producto (HU12 de Noventa Camisetas).
 *
 * total = cantidad × precio; la venta guarda el costo del producto en ese
 * momento; si el producto controla stock, no se vende más de lo que hay.
 * Un regalo es una venta a $ 0: baja el stock pero no mueve la caja.
 * Los montos van en centavos, como en todo el CRM.
 */
import { describe, expect, it } from "vitest";

import {
  calcularAnulacion,
  calcularVenta,
  contarVentasPorProducto,
  mensajeDeVentaInvalida,
  mensajeSinStock,
  type ProductoParaVender,
  type VentaParaAnular,
} from "./venta";

const camisetaBoca = (over: Partial<ProductoParaVender> = {}): ProductoParaVender => ({
  controla_estoque: true,
  quantidade: 3,
  custo_cents: 3_000_000,
  ...over,
});

describe("calcularVenta", () => {
  it("2 camisetas a $ 50.000 dan $ 100.000 y guardan el costo de hoy", () => {
    expect(
      calcularVenta({ producto: camisetaBoca(), cantidad: 2, precioUnitarioCents: 5_000_000 }),
    ).toEqual({ ok: true, totalCents: 10_000_000, costoUnitarioCents: 3_000_000 });
  });

  it("no deja vender más de lo que hay y dice cuántas quedan", () => {
    expect(
      calcularVenta({ producto: camisetaBoca(), cantidad: 4, precioUnitarioCents: 5_000_000 }),
    ).toEqual({ ok: false, error: "sin_stock", disponible: 3 });
  });

  it("con una sola en stock no deja vender dos", () => {
    expect(
      calcularVenta({
        producto: camisetaBoca({ quantidade: 1 }),
        cantidad: 2,
        precioUnitarioCents: 5_000_000,
      }),
    ).toEqual({ ok: false, error: "sin_stock", disponible: 1 });
  });

  it("deja vender todo lo que queda", () => {
    expect(
      calcularVenta({ producto: camisetaBoca(), cantidad: 3, precioUnitarioCents: 5_000_000 }),
    ).toEqual({ ok: true, totalCents: 15_000_000, costoUnitarioCents: 3_000_000 });
  });

  it("si el producto no controla stock, no limita la cantidad", () => {
    expect(
      calcularVenta({
        producto: camisetaBoca({ controla_estoque: false, quantidade: 0 }),
        cantidad: 10,
        precioUnitarioCents: 5_000_000,
      }),
    ).toEqual({ ok: true, totalCents: 50_000_000, costoUnitarioCents: 3_000_000 });
  });

  it.each([0, -1, 1.5])("la cantidad %s no es válida", (cantidad) => {
    expect(
      calcularVenta({ producto: camisetaBoca(), cantidad, precioUnitarioCents: 5_000_000 }),
    ).toEqual({ ok: false, error: "cantidad_invalida" });
  });

  it("un regalo se registra con precio $ 0: baja el stock y guarda el costo", () => {
    expect(
      calcularVenta({ producto: camisetaBoca(), cantidad: 1, precioUnitarioCents: 0 }),
    ).toEqual({ ok: true, totalCents: 0, costoUnitarioCents: 3_000_000 });
  });

  it.each([-100, 0.5])("el precio %s no es válido", (precio) => {
    expect(
      calcularVenta({ producto: camisetaBoca(), cantidad: 1, precioUnitarioCents: precio }),
    ).toEqual({ ok: false, error: "precio_invalido" });
  });

  it.each([5_000_000, 0])("sin costo cargado no se vende, tampoco como regalo (precio %s)", (precio) => {
    const venta = calcularVenta({
      producto: camisetaBoca({ custo_cents: null }),
      cantidad: 1,
      precioUnitarioCents: precio,
    });
    expect(venta).toEqual({ ok: false, error: "sin_costo" });
    expect(venta.ok ? null : mensajeDeVentaInvalida(venta)).toBe(
      "Antes de registrar la venta, cargá el costo de este producto.",
    );
  });

  it("con costo $ 0 se vende", () => {
    expect(
      calcularVenta({
        producto: camisetaBoca({ custo_cents: 0 }),
        cantidad: 1,
        precioUnitarioCents: 5_000_000,
      }),
    ).toEqual({ ok: true, totalCents: 5_000_000, costoUnitarioCents: 0 });
  });
});

describe("mensajeSinStock", () => {
  it.each([
    [3, "Solo quedan 3 unidades."],
    [1, "Solo queda 1 unidad."],
    [0, "No quedan unidades."],
  ])("con %i en stock dice %j", (disponible, mensaje) => {
    expect(mensajeSinStock(disponible)).toBe(mensaje);
  });
});

/**
 * R15 — anular una venta: el stock vuelve y la caja se compensa. La venta no se
 * borra; queda anulada con su motivo. Devuelve solo el stock que la venta restó
 * (lo guarda al registrarse), no lo que diga hoy el producto.
 */
const ventaDeBoca = (over: Partial<VentaParaAnular> = {}): VentaParaAnular => ({
  anulada: false,
  cantidad: 2,
  totalCents: 10_000_000,
  descontoStock: true,
  ...over,
});

describe("calcularAnulacion", () => {
  it("anular 2 de Boca por $ 100.000 devuelve 2 al stock y saca $ 100.000 de la caja", () => {
    expect(calcularAnulacion({ venta: ventaDeBoca(), motivo: "Se cargó dos veces" })).toEqual({
      ok: true,
      stockQueVuelve: 2,
      egresoCents: 10_000_000,
      motivo: "Se cargó dos veces",
    });
  });

  it("anular un regalo devuelve el stock y no anota nada en la caja", () => {
    expect(
      calcularAnulacion({ venta: ventaDeBoca({ cantidad: 1, totalCents: 0 }), motivo: "No era regalo" }),
    ).toEqual({ ok: true, stockQueVuelve: 1, egresoCents: null, motivo: "No era regalo" });
  });

  it("si la venta no restó stock, al anular no vuelve nada", () => {
    expect(
      calcularAnulacion({ venta: ventaDeBoca({ descontoStock: false }), motivo: "Error de carga" }),
    ).toEqual({ ok: true, stockQueVuelve: 0, egresoCents: 10_000_000, motivo: "Error de carga" });
  });

  it("guarda el motivo sin espacios de más", () => {
    const resultado = calcularAnulacion({ venta: ventaDeBoca(), motivo: "  Precio mal cargado  " });
    expect(resultado).toMatchObject({ ok: true, motivo: "Precio mal cargado" });
  });

  it.each(["", "   "])("sin motivo (%j) no deja anular", (motivo) => {
    expect(calcularAnulacion({ venta: ventaDeBoca(), motivo })).toEqual({
      ok: false,
      error: "motivo_obligatorio",
    });
  });

  it("una venta ya anulada no se anula de nuevo", () => {
    expect(
      calcularAnulacion({ venta: ventaDeBoca({ anulada: true }), motivo: "Otra vez" }),
    ).toEqual({ ok: false, error: "ya_anulada" });
  });
});

describe("Ventas (N): cuántas ventas tiene cada producto", () => {
  it("cuenta las ventas de cada producto", () => {
    expect(
      contarVentasPorProducto([
        { product_id: "boca", status: "registered" },
        { product_id: "boca", status: "registered" },
        { product_id: "river", status: "registered" },
      ]),
    ).toEqual({ boca: 2, river: 1 });
  });

  it("las ventas anuladas no suman", () => {
    expect(
      contarVentasPorProducto([
        { product_id: "boca", status: "registered" },
        { product_id: "boca", status: "voided" },
        { product_id: "river", status: "voided" },
      ]),
    ).toEqual({ boca: 1 });
  });

  it("sin ventas, no hay números", () => {
    expect(contarVentasPorProducto([])).toEqual({});
  });
});

describe("el mensaje de una venta que no se puede registrar", () => {
  it("cantidad inválida", () => {
    expect(mensajeDeVentaInvalida({ ok: false, error: "cantidad_invalida" })).toBe(
      "La cantidad tiene que ser 1 o más.",
    );
  });

  it("precio inválido", () => {
    expect(mensajeDeVentaInvalida({ ok: false, error: "precio_invalido" })).toBe(
      "El precio no es válido.",
    );
  });

  it("sin stock, dice cuántas quedan", () => {
    expect(mensajeDeVentaInvalida({ ok: false, error: "sin_stock", disponible: 3 })).toBe(
      "Solo quedan 3 unidades.",
    );
  });
});
