/**
 * R14 — calcular una venta de producto (HU12 de Noventa Camisetas).
 *
 * total = cantidad × precio; la venta guarda el costo del producto en ese
 * momento; si el producto controla stock, no se vende más de lo que hay.
 * Un regalo es una venta a $ 0: baja el stock pero no mueve la caja.
 * Los montos van en centavos, como en todo el CRM.
 */
import { describe, expect, it } from "vitest";

import { calcularVenta, type ProductoParaVender } from "./venta";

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

  it("un producto sin costo cargado se vende igual, con el costo vacío", () => {
    expect(
      calcularVenta({
        producto: camisetaBoca({ custo_cents: null }),
        cantidad: 1,
        precioUnitarioCents: 5_000_000,
      }),
    ).toEqual({ ok: true, totalCents: 5_000_000, costoUnitarioCents: null });
  });
});
