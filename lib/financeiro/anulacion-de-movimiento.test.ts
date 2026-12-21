/**
 * Anular un movimiento cargado a mano en Facturación (noventacamisetas#53).
 *
 * Un movimiento pagado no se borra ni se modifica: se anula con un movimiento
 * opuesto (mismo monto, dirección contraria) ligado al original, con un motivo.
 * Los movimientos de ventas y compras de Productos se anulan desde Productos.
 */
import { describe, expect, it } from "vitest";

import {
  calcularAnulacionDeMovimiento,
  mensajeDeAnulacionDeMovimientoInvalida,
  puedeAnularMovimiento,
  type MovimientoParaAnular,
} from "./anulacion-de-movimiento";

const compraAProveedor = (over: Partial<MovimientoParaAnular> = {}): MovimientoParaAnular => ({
  origen: "manual",
  pagado: true,
  anulado: false,
  direccion: "out",
  montoCents: 3_000_000,
  descripcion: "Compra a proveedor",
  ...over,
});

describe("calcularAnulacionDeMovimiento", () => {
  it("un gasto pagado de $ 30.000 se anula con un ingreso de $ 30.000", () => {
    expect(
      calcularAnulacionDeMovimiento({
        movimiento: compraAProveedor(),
        motivo: "  Cargado dos veces  ",
      }),
    ).toEqual({
      ok: true,
      direccion: "in",
      montoCents: 3_000_000,
      descripcion: "Anulación: Compra a proveedor (motivo: Cargado dos veces)",
      motivo: "Cargado dos veces",
    });
  });

  it("un ingreso pagado se anula con un gasto", () => {
    const resultado = calcularAnulacionDeMovimiento({
      movimiento: compraAProveedor({ direccion: "in", descripcion: "Aporte" }),
      motivo: "No era",
    });
    expect(resultado).toMatchObject({ ok: true, direccion: "out" });
  });

  it("sin descripción, la anulación dice igual qué se anuló", () => {
    const resultado = calcularAnulacionDeMovimiento({
      movimiento: compraAProveedor({ descripcion: null }),
      motivo: "Error",
    });
    expect(resultado).toMatchObject({ descripcion: "Anulación: movimiento (motivo: Error)" });
  });

  it("sin motivo no se anula", () => {
    expect(
      calcularAnulacionDeMovimiento({ movimiento: compraAProveedor(), motivo: "   " }),
    ).toEqual({ ok: false, error: "motivo_obligatorio" });
  });

  it("un movimiento ya anulado no se anula dos veces", () => {
    expect(
      calcularAnulacionDeMovimiento({
        movimiento: compraAProveedor({ anulado: true }),
        motivo: "Otra vez",
      }),
    ).toEqual({ ok: false, error: "ya_anulado" });
  });

  it.each(["reversal", "sale", "purchase", "recurring"])(
    "un movimiento de origen %s no se anula desde Facturación",
    (origen) => {
      expect(
        calcularAnulacionDeMovimiento({
          movimiento: compraAProveedor({ origen }),
          motivo: "Error",
        }),
      ).toEqual({ ok: false, error: "no_es_manual" });
    },
  );

  it("un movimiento pendiente no se anula: se borra", () => {
    expect(
      calcularAnulacionDeMovimiento({
        movimiento: compraAProveedor({ pagado: false }),
        motivo: "Error",
      }),
    ).toEqual({ ok: false, error: "pendiente" });
  });
});

describe("puedeAnularMovimiento", () => {
  it("solo un movimiento manual, pagado y sin anular muestra Anular", () => {
    expect(puedeAnularMovimiento(compraAProveedor())).toBe(true);
    expect(puedeAnularMovimiento(compraAProveedor({ anulado: true }))).toBe(false);
    expect(puedeAnularMovimiento(compraAProveedor({ pagado: false }))).toBe(false);
    expect(puedeAnularMovimiento(compraAProveedor({ origen: "reversal" }))).toBe(false);
    expect(puedeAnularMovimiento(compraAProveedor({ origen: "sale" }))).toBe(false);
  });
});

describe("mensajeDeAnulacionDeMovimientoInvalida", () => {
  it("cada rechazo tiene su mensaje para la pantalla", () => {
    expect(mensajeDeAnulacionDeMovimientoInvalida({ ok: false, error: "motivo_obligatorio" })).toBe(
      "Escribí el motivo de la anulación.",
    );
    expect(mensajeDeAnulacionDeMovimientoInvalida({ ok: false, error: "ya_anulado" })).toBe(
      "Este movimiento ya está anulado.",
    );
    expect(mensajeDeAnulacionDeMovimientoInvalida({ ok: false, error: "no_es_manual" })).toBe(
      "Este movimiento no se anula desde Facturación.",
    );
    expect(mensajeDeAnulacionDeMovimientoInvalida({ ok: false, error: "pendiente" })).toBe(
      "Un movimiento pendiente no se anula: se puede borrar.",
    );
  });
});
