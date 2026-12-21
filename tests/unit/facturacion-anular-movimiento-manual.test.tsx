/**
 * ANULAR en la lista de movimientos de Facturación (noventacamisetas#53).
 *
 * El botón aparece solo en el movimiento manual, pagado y sin anular: espeja la
 * regla `puedeAnularMovimiento` para no mostrar lo que la ruta va a rechazar.
 * Sin motivo no se confirma; con motivo, se llama a `onAnular`.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

import { ListaDeLancamentos, type Lancamento } from "@/app/app/faturamento/_lancamentos";

afterEach(cleanup);

const movimiento = (over: Partial<Lancamento>): Lancamento => ({
  id: "m",
  direction: "out",
  amount_cents: 3_000_000,
  currency: "ARS",
  description: "Compra a proveedor",
  entry_date: "2026-12-21",
  status: "paid",
  origin: "manual",
  anulado: false,
  ...over,
});

const LISTA = [
  movimiento({ id: "manual-pagado" }),
  movimiento({ id: "manual-anulado", anulado: true }),
  movimiento({ id: "manual-pendiente", status: "pending" }),
  movimiento({ id: "anulacion", origin: "reversal", direction: "in" }),
  movimiento({ id: "venta", origin: "sale", direction: "in" }),
  movimiento({ id: "compra", origin: "purchase" }),
];

function dibujar(onAnular = vi.fn(async () => true), podeLancar = true) {
  render(
    <ListaDeLancamentos
      lancamentos={LISTA}
      contas={[]}
      moeda="ARS"
      podeLancar={podeLancar}
      comServicos={false}
      onCriar={vi.fn()}
      onPagar={vi.fn()}
      onRemover={vi.fn()}
      onAnular={onAnular}
    />,
  );
  return onAnular;
}

describe("Anular en Facturación", () => {
  it("solo el movimiento manual, pagado y sin anular muestra Anular", () => {
    dibujar();

    expect(screen.getByTestId("anular-manual-pagado")).toBeTruthy();
    for (const id of ["manual-anulado", "manual-pendiente", "anulacion", "venta", "compra"]) {
      expect(screen.queryByTestId(`anular-${id}`), id).toBeNull();
    }
    expect(screen.getByTestId("anulado-manual-anulado").textContent).toBe("anulado");
  });

  it("quien no puede lanzar no ve Anular", () => {
    dibujar(undefined, false);

    expect(screen.queryByTestId("anular-manual-pagado")).toBeNull();
  });

  it("pide el motivo y anula con él", async () => {
    const onAnular = dibujar();

    fireEvent.click(screen.getByTestId("anular-manual-pagado"));
    const confirmar = screen.getByTestId("anular-movimiento-confirmar") as HTMLButtonElement;
    expect(confirmar.disabled).toBe(true);

    fireEvent.change(screen.getByTestId("anular-movimiento-motivo"), {
      target: { value: "Se cargó dos veces" },
    });
    expect(confirmar.disabled).toBe(false);
    fireEvent.click(confirmar);

    expect(onAnular).toHaveBeenCalledWith("manual-pagado", "Se cargó dos veces");
    await waitFor(() => expect(screen.queryByTestId("anular-movimiento")).toBeNull());
  });
});
