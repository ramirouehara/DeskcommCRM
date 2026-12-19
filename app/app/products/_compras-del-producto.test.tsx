import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn(), post: vi.fn() } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

import { ComprasDelProducto, type CompraDeLaLista } from "@/app/app/products/_compras-del-producto";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";
import { apiClient } from "@/lib/api/client";
import { formatCents } from "@/lib/money";
import type { Produto } from "@/lib/schemas/produtos";
import { toast } from "sonner";

const BOCA: Produto = {
  id: "11111111-1111-4111-8111-111111111111",
  codigo: "BOC-26-T",
  nome: "Camiseta Boca Juniors 2026 titular",
  descricao: null,
  marca: "Boca",
  categoria: null,
  capacidade: null,
  preco_cents: 50_000_00,
  moeda: "ARS",
  custo_cents: 34_000_00,
  controla_estoque: true,
  quantidade: 22,
  ativo: true,
  origem: "manual",
  imagem_url: null,
  fotos: [],
  updated_at: "2026-12-18T12:00:00.000Z",
};
const ars = (cents: number) => formatCents(cents, "ARS");

function compra(over: Partial<CompraDeLaLista>): CompraDeLaLista {
  return {
    id: "c1",
    supplier: "Textil Sur",
    quantity: 20,
    unit_price_cents: 35_000_00,
    total_cents: 700_000_00,
    stock_added: true,
    cost_before_cents: 30_000_00,
    cost_after_cents: 34_000_00,
    status: "registered",
    void_reason: null,
    created_at: "2026-12-18T15:00:00.000Z",
    payment_methods: { name: "Efectivo" },
    ...over,
  };
}

// De la más nueva a la más vieja, como las manda la ruta.
const ANULADA = compra({ id: "c3", status: "voided", void_reason: "Se cargó dos veces" });
const ULTIMA = compra({ id: "c2" });
const VIEJA = compra({ id: "c1", supplier: "Once" });

function abrir(compras: CompraDeLaLista[], over: Partial<Produto> = {}) {
  vi.mocked(apiClient.get).mockResolvedValue({ data: compras });
  render(
    <IdiomaProvider locale="es">
      <ComprasDelProducto produto={{ ...BOCA, ...over }} />
    </IdiomaProvider>,
  );
}

const panel = () => screen.getByTestId("anular-compra").textContent;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiClient.post).mockResolvedValue({ data: {} });
});

describe("Compras (N)", () => {
  it("muestra las compras del producto, con las anuladas y su motivo", async () => {
    abrir([ANULADA, ULTIMA, VIEJA]);
    const fila = (await screen.findByTestId("compra-c2")).textContent;
    expect(apiClient.get).toHaveBeenCalledWith(`/api/v1/compras-de-productos?producto=${BOCA.id}`);
    for (const texto of ["Textil Sur", "20", ars(700_000_00), "Efectivo", "Registrada"]) {
      expect(fila).toContain(texto);
    }
    // El costo de antes y el de después, cada uno en su columna.
    const titulos = screen.getAllByRole("columnheader").map((th) => th.textContent);
    const celdas = screen.getByTestId("compra-c2").children;
    expect(celdas[titulos.indexOf("Costo antes")]?.textContent).toBe(ars(30_000_00));
    expect(celdas[titulos.indexOf("Costo después")]?.textContent).toBe(ars(34_000_00));
    expect(screen.getByTestId("compra-c3").textContent).toContain("Motivo: Se cargó dos veces");
    expect(screen.queryByTestId("anular-compra-c3")).toBeNull();
  });

  it("sin compras lo dice", async () => {
    abrir([]);
    expect(await screen.findByTestId("sin-compras")).toBeTruthy();
  });

  it("anula la última con motivo: baja el stock, vuelve el costo y se compensa la caja", async () => {
    abrir([ANULADA, ULTIMA, VIEJA]);
    fireEvent.click(await screen.findByTestId("anular-compra-c2"));
    expect(panel()).toContain("El stock baja: 22 → 2.");
    expect(panel()).toContain(`El costo vuelve al anterior: ${ars(30_000_00)}.`);
    expect(panel()).toContain(`un ingreso de ${ars(700_000_00)}`);

    const confirmar = screen.getByTestId("anular-compra-confirmar");
    expect(confirmar).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByTestId("anular-compra-motivo"), { target: { value: "Precio mal" } });
    fireEvent.click(confirmar);

    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(apiClient.post).toHaveBeenCalledWith("/api/v1/compras-de-productos/c2/anular", {
      motivo: "Precio mal",
    });
    expect(toast.success).toHaveBeenCalledWith(
      `Compra anulada. Quedan 2 en stock. Costo: ${ars(30_000_00)}. Se anotó en la caja un ingreso de ${ars(700_000_00)}.`,
    );
    expect(apiClient.get).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("anular-compra")).toBeNull();
  });

  it("si hay una más nueva no deja y explica cómo corregirla", async () => {
    abrir([ANULADA, ULTIMA, VIEJA]);
    fireEvent.click(await screen.findByTestId("anular-compra-c1"));
    expect(screen.getByTestId("anular-compra-error").textContent).toBe(
      "Primero anulá la compra más nueva de este producto.",
    );
    expect(panel()).toContain("volvé a registrarlas bien");
    expect(screen.queryByTestId("anular-compra-confirmar")).toBeNull();
  });

  it("si ya se vendieron unidades no deja", async () => {
    abrir([ULTIMA], { quantidade: 19 });
    fireEvent.click(await screen.findByTestId("anular-compra-c2"));
    expect(screen.getByTestId("anular-compra-error").textContent).toBe(
      "No se puede anular: ya se vendieron unidades de esta compra.",
    );
    expect(screen.queryByTestId("anular-compra-confirmar")).toBeNull();
  });

  it("un regalo que no sumó stock solo devuelve el costo", async () => {
    abrir([
      compra({ id: "c2", unit_price_cents: 0, total_cents: 0, stock_added: false, cost_before_cents: null, payment_methods: null }),
    ]);
    expect((await screen.findByTestId("compra-c2")).textContent).toContain("Regalo");
    fireEvent.click(screen.getByTestId("anular-compra-c2"));
    expect(panel()).not.toContain("El stock baja");
    expect(panel()).toContain("El costo vuelve al anterior: sin cargar.");
    expect(panel()).toContain("no se anota nada en la caja");
  });

  it("si la ruta no deja, muestra el error y el cuadro queda abierto", async () => {
    const falla = new Error("409");
    vi.mocked(apiClient.post).mockRejectedValue(falla);
    abrir([ULTIMA]);
    fireEvent.click(await screen.findByTestId("anular-compra-c2"));
    fireEvent.change(screen.getByTestId("anular-compra-motivo"), { target: { value: "Precio mal" } });
    fireEvent.click(screen.getByTestId("anular-compra-confirmar"));
    await waitFor(() => expect(showApiError).toHaveBeenCalledWith(falla));
    expect(screen.getByTestId("anular-compra")).toBeTruthy();
  });
});
