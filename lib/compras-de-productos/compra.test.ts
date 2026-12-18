/**
 * R16 — calcular una compra al proveedor (HU13 de Noventa Camisetas).
 *
 * total = cantidad × precio; el stock sube lo comprado y el costo pasa a ser
 * el promedio ponderado de todo lo que hay en stock.
 * Los montos van en centavos, como en todo el CRM.
 */
import { describe, expect, it } from "vitest";

import {
  calcularAnulacionDeCompra,
  calcularCompra,
  mensajeDeAnulacionDeCompraInvalida,
  mensajeDeCompraInvalida,
  type CompraParaAnular,
  type ProductoParaComprar,
} from "./compra";

const camisetaBoca = (over: Partial<ProductoParaComprar> = {}): ProductoParaComprar => ({
  controla_estoque: true,
  quantidade: 5,
  custo_cents: 3_000_000,
  ...over,
});

describe("calcularCompra", () => {
  it("20 camisetas a $ 30.000 dan $ 600.000 y el stock sube 20", () => {
    expect(
      calcularCompra({ producto: camisetaBoca(), cantidad: 20, precioUnitarioCents: 3_000_000 }),
    ).toEqual({ ok: true, totalCents: 60_000_000, stockNuevo: 25, costoNuevoCents: 3_000_000 });
  });

  it("5 a $ 30.000 más 20 a $ 35.000 dejan el costo promedio en $ 34.000", () => {
    expect(
      calcularCompra({ producto: camisetaBoca(), cantidad: 20, precioUnitarioCents: 3_500_000 }),
    ).toEqual({ ok: true, totalCents: 70_000_000, stockNuevo: 25, costoNuevoCents: 3_400_000 });
  });

  it("con el stock en 0, el costo es el de la compra", () => {
    expect(
      calcularCompra({
        producto: camisetaBoca({ quantidade: 0, custo_cents: null }),
        cantidad: 20,
        precioUnitarioCents: 3_500_000,
      }),
    ).toEqual({ ok: true, totalCents: 70_000_000, stockNuevo: 20, costoNuevoCents: 3_500_000 });
  });

  it("redondea el costo promedio al centavo", () => {
    // (2 × 30.000 + 10 × 40.000) ÷ 12 = 38.333,33…
    expect(
      calcularCompra({
        producto: camisetaBoca({ quantidade: 2 }),
        cantidad: 10,
        precioUnitarioCents: 4_000_000,
      }),
    ).toEqual({ ok: true, totalCents: 40_000_000, stockNuevo: 12, costoNuevoCents: 3_833_333 });
  });

  it("un producto que no controla stock no suma unidades y su costo es el precio de la compra", () => {
    expect(
      calcularCompra({
        producto: camisetaBoca({ controla_estoque: false, quantidade: 0, custo_cents: 4_000_000 }),
        cantidad: 1,
        precioUnitarioCents: 3_500_000,
      }),
    ).toEqual({ ok: true, totalCents: 3_500_000, stockNuevo: 0, costoNuevoCents: 3_500_000 });
  });

  it("no deja comprar si hay stock sin costo cargado", () => {
    expect(
      calcularCompra({
        producto: camisetaBoca({ custo_cents: null }),
        cantidad: 20,
        precioUnitarioCents: 3_500_000,
      }),
    ).toEqual({ ok: false, error: "stock_sin_costo" });
  });

  it("con costo $ 0 cargado sí deja comprar: se promedia con $ 0", () => {
    expect(
      calcularCompra({
        producto: camisetaBoca({ quantidade: 1, custo_cents: 0 }),
        cantidad: 1,
        precioUnitarioCents: 3_000_000,
      }),
    ).toEqual({ ok: true, totalCents: 3_000_000, stockNuevo: 2, costoNuevoCents: 1_500_000 });
  });

  it("una compra a $ 0 es un regalo del proveedor: suma stock y baja el costo promedio", () => {
    expect(
      calcularCompra({ producto: camisetaBoca(), cantidad: 1, precioUnitarioCents: 0 }),
    ).toEqual({ ok: true, totalCents: 0, stockNuevo: 6, costoNuevoCents: 2_500_000 });
  });

  it.each([0, -1, 1.5])("no deja comprar %s unidades", (cantidad) => {
    expect(
      calcularCompra({ producto: camisetaBoca(), cantidad, precioUnitarioCents: 3_000_000 }),
    ).toEqual({ ok: false, error: "cantidad_invalida" });
  });

  it.each([-1, 1.5])("no deja comprar a un precio de %s centavos", (precioUnitarioCents) => {
    expect(
      calcularCompra({ producto: camisetaBoca(), cantidad: 1, precioUnitarioCents }),
    ).toEqual({ ok: false, error: "precio_invalido" });
  });
});

describe("mensajeDeCompraInvalida", () => {
  it("explica qué está mal para la pantalla", () => {
    expect(mensajeDeCompraInvalida({ ok: false, error: "cantidad_invalida" })).toBe(
      "La cantidad tiene que ser 1 o más.",
    );
    expect(mensajeDeCompraInvalida({ ok: false, error: "precio_invalido" })).toBe(
      "El precio no es válido.",
    );
    expect(mensajeDeCompraInvalida({ ok: false, error: "stock_sin_costo" })).toBe(
      "Antes de registrar la compra, cargá el costo de este producto.",
    );
  });
});

const compraDeBoca = (over: Partial<CompraParaAnular> = {}): CompraParaAnular => ({
  id: "compra-1",
  anulada: false,
  cantidad: 20,
  totalCents: 70_000_000,
  sumoStock: true,
  costoAnteriorCents: 3_000_000,
  ...over,
});

describe("calcularAnulacionDeCompra", () => {
  it("tenía 5 a $ 30.000, compró 20 a $ 35.000, vendió 3 y anula: quedan 2 a $ 30.000", () => {
    expect(
      calcularAnulacionDeCompra({
        compra: compraDeBoca(),
        ultimaCompraId: "compra-1",
        motivo: "Cargué mal la cantidad",
        stockActual: 22,
      }),
    ).toEqual({ ok: true, stockNuevo: 2, costoNuevoCents: 3_000_000, ingresoCents: 70_000_000, motivo: "Cargué mal la cantidad" });
  });

  it("solo se anula la última compra del producto", () => {
    expect(
      calcularAnulacionDeCompra({
        compra: compraDeBoca(),
        ultimaCompraId: "compra-2",
        motivo: "Cargué mal la cantidad",
        stockActual: 22,
      }),
    ).toEqual({ ok: false, error: "no_es_la_ultima" });
  });

  it("no deja anular si el stock quedaría negativo", () => {
    expect(
      calcularAnulacionDeCompra({
        compra: compraDeBoca(),
        ultimaCompraId: "compra-1",
        motivo: "Cargué mal la cantidad",
        stockActual: 15,
      }),
    ).toEqual({ ok: false, error: "unidades_vendidas" });
  });

  it("una compra que no sumó stock no resta unidades al anularla", () => {
    expect(
      calcularAnulacionDeCompra({
        compra: compraDeBoca({ cantidad: 1, totalCents: 3_500_000, sumoStock: false, costoAnteriorCents: 4_000_000 }),
        ultimaCompraId: "compra-1",
        motivo: "Cargué mal la cantidad",
        stockActual: 0,
      }),
    ).toEqual({ ok: true, stockNuevo: 0, costoNuevoCents: 4_000_000, ingresoCents: 3_500_000, motivo: "Cargué mal la cantidad" });
  });

  it("si el producto no tenía costo antes de la compra, vuelve a no tenerlo", () => {
    expect(
      calcularAnulacionDeCompra({
        compra: compraDeBoca({ costoAnteriorCents: null }),
        ultimaCompraId: "compra-1",
        motivo: "Cargué mal la cantidad",
        stockActual: 20,
      }),
    ).toEqual({ ok: true, stockNuevo: 0, costoNuevoCents: null, ingresoCents: 70_000_000, motivo: "Cargué mal la cantidad" });
  });

  it("pide un motivo para anular", () => {
    expect(
      calcularAnulacionDeCompra({
        compra: compraDeBoca(),
        ultimaCompraId: "compra-1",
        motivo: "   ",
        stockActual: 22,
      }),
    ).toEqual({ ok: false, error: "motivo_obligatorio" });
  });

  it("una compra anulada no se anula de nuevo", () => {
    expect(
      calcularAnulacionDeCompra({
        compra: compraDeBoca({ anulada: true }),
        ultimaCompraId: "compra-1",
        motivo: "Cargué mal la cantidad",
        stockActual: 22,
      }),
    ).toEqual({ ok: false, error: "ya_anulada" });
  });
});

describe("mensajeDeAnulacionDeCompraInvalida", () => {
  it("explica por qué no se puede anular", () => {
    expect(mensajeDeAnulacionDeCompraInvalida({ ok: false, error: "no_es_la_ultima" })).toBe(
      "Primero anulá la compra más nueva de este producto.",
    );
    expect(mensajeDeAnulacionDeCompraInvalida({ ok: false, error: "unidades_vendidas" })).toBe(
      "No se puede anular: ya se vendieron unidades de esta compra.",
    );
    expect(mensajeDeAnulacionDeCompraInvalida({ ok: false, error: "ya_anulada" })).toBe(
      "Esta compra ya está anulada.",
    );
    expect(mensajeDeAnulacionDeCompraInvalida({ ok: false, error: "motivo_obligatorio" })).toBe(
      "Escribí el motivo de la anulación.",
    );
  });
});
