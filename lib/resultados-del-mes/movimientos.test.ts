/**
 * R24 — historial de movimientos (issue #46 de Noventa Camisetas): la plata que
 * entró y salió de la caja, de lo más nuevo a lo más viejo. Solo se muestra.
 */
import { describe, expect, it } from "vitest";

import {
  agruparPorMes,
  aRenglon,
  rangoDelPeriodo,
  type FilaDeLaCaja,
  type Renglon,
} from "./movimientos";

const fila = (datos: Partial<FilaDeLaCaja> = {}): FilaDeLaCaja => ({
  id: "m1",
  direction: "in",
  amount_cents: 5_000_000,
  description: "Venta: 1 × Camiseta de Boca",
  entry_date: "2026-12-19",
  status: "paid",
  ...datos,
});

describe("rangoDelPeriodo", () => {
  it("un mes va del día 1 al día 1 del mes siguiente, sin incluirlo", () => {
    expect(rangoDelPeriodo({ vista: "mes", mes: "2026-12" })).toEqual({
      desdeFecha: "2026-12-01",
      hastaFecha: "2027-01-01",
    });
  });

  it("un año va del 1 de enero al 1 de enero del año siguiente, sin incluirlo", () => {
    expect(rangoDelPeriodo({ vista: "anio", anio: "2026" })).toEqual({
      desdeFecha: "2026-01-01",
      hastaFecha: "2027-01-01",
    });
  });

  it("todo no tiene límite de fechas", () => {
    expect(rangoDelPeriodo({ vista: "todo" })).toBeNull();
  });
});

describe("aRenglon", () => {
  it("la plata que entra va con signo +", () => {
    expect(aRenglon(fila({ direction: "in", amount_cents: 5_000_000 })).montoCents).toBe(5_000_000);
  });

  it("la plata que sale va con signo −", () => {
    expect(aRenglon(fila({ direction: "out", amount_cents: 2_000_000 })).montoCents).toBe(
      -2_000_000,
    );
  });

  it("un gasto sin pagar queda marcado como pendiente de pago", () => {
    expect(aRenglon(fila({ direction: "out", status: "pending" })).pendiente).toBe(true);
    expect(aRenglon(fila({ status: "paid" })).pendiente).toBe(false);
  });

  it("conserva la fecha y la descripción tal como están en la caja", () => {
    expect(aRenglon(fila())).toEqual({
      id: "m1",
      fecha: "2026-12-19",
      descripcion: "Venta: 1 × Camiseta de Boca",
      montoCents: 5_000_000,
      pendiente: false,
    });
  });
});

describe("agruparPorMes", () => {
  const renglon = (id: string, fecha: string): Renglon => ({
    id,
    fecha,
    descripcion: id,
    montoCents: 100,
    pendiente: false,
  });

  it("pone un título por mes y respeta el orden de lo más nuevo a lo más viejo", () => {
    const grupos = agruparPorMes([
      renglon("a", "2026-12-19"),
      renglon("b", "2026-12-02"),
      renglon("c", "2026-11-30"),
      renglon("d", "2025-12-31"),
    ]);

    expect(grupos.map((g) => [g.mes, g.renglones.map((r) => r.id)])).toEqual([
      ["2026-12", ["a", "b"]],
      ["2026-11", ["c"]],
      ["2025-12", ["d"]],
    ]);
  });

  it("al traer más movimientos, el mes que ya estaba no se repite", () => {
    const primeraTanda = [renglon("a", "2026-12-19"), renglon("b", "2026-12-10")];
    const segundaTanda = [renglon("c", "2026-12-02"), renglon("d", "2026-11-30")];

    const grupos = agruparPorMes([...primeraTanda, ...segundaTanda]);

    expect(grupos.map((g) => [g.mes, g.renglones.length])).toEqual([
      ["2026-12", 3],
      ["2026-11", 1],
    ]);
  });

  it("sin movimientos no hay grupos", () => {
    expect(agruparPorMes([])).toEqual([]);
  });
});
