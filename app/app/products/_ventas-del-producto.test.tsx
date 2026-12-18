import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn(), post: vi.fn() } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

import { VentasDelProducto, type VentaDeLaLista } from "@/app/app/products/_ventas-del-producto";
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
  custo_cents: 30_000_00,
  controla_estoque: true,
  quantidade: 1,
  ativo: true,
  origem: "manual",
  imagem_url: null,
  fotos: [],
  updated_at: "2026-12-17T12:00:00.000Z",
};

function venta(over: Partial<VentaDeLaLista>): VentaDeLaLista {
  return {
    id: "v1",
    quantity: 2,
    unit_price_cents: 50_000_00,
    total_cents: 100_000_00,
    unit_cost_cents: 30_000_00,
    stock_discounted: true,
    currency: "ARS",
    status: "registered",
    void_reason: null,
    created_at: "2026-12-17T15:00:00.000Z",
    payment_methods: { name: "Transferencia" },
    contacts: { name: "Lucas", display_name: null },
    ...over,
  };
}

const REGISTRADA = venta({ id: "v3" });
const REGALO = venta({
  id: "v2",
  quantity: 1,
  unit_price_cents: 0,
  total_cents: 0,
  payment_methods: null,
  contacts: null,
});
const ANULADA = venta({ id: "v1", status: "voided", void_reason: "Se cargó dos veces" });

function abrir(podeAnular = true) {
  render(<VentasDelProducto produto={BOCA} podeAnular={podeAnular} />);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiClient.get).mockResolvedValue({ data: [REGISTRADA, REGALO, ANULADA] });
  vi.mocked(apiClient.post).mockResolvedValue({ data: {} });
});

describe("Ventas (N)", () => {
  it("muestra las ventas del producto, con las anuladas y su motivo", async () => {
    abrir();
    const fila = await screen.findByTestId("venta-v3");
    expect(apiClient.get).toHaveBeenCalledWith(`/api/v1/ventas-de-productos?producto=${BOCA.id}`);
    expect(fila.textContent).toContain(formatCents(100_000_00, "ARS"));
    expect(fila.textContent).toContain(formatCents(30_000_00, "ARS"));
    expect(fila.textContent).toContain("Transferencia");
    expect(fila.textContent).toContain("Lucas");
    expect(fila.textContent).toContain("Registrada");
    expect(screen.getByTestId("venta-v2").textContent).toContain("Regalo");

    const anulada = screen.getByTestId("venta-v1");
    expect(anulada.textContent).toContain("Anulada");
    expect(anulada.textContent).toContain("Motivo: Se cargó dos veces");
    expect(screen.queryByTestId("anular-v1")).toBeNull();
  });

  it("sin ventas lo dice", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [] });
    abrir();
    expect(await screen.findByTestId("sin-ventas")).toBeTruthy();
  });

  it("a quien no es Gerente ni Administrador no le muestra Anular", async () => {
    abrir(false);
    await screen.findByTestId("venta-v3");
    expect(screen.queryByTestId("anular-v3")).toBeNull();
  });

  it("anula con motivo: vuelve el stock y se anota el egreso", async () => {
    abrir();
    fireEvent.click(await screen.findByTestId("anular-v3"));

    const panel = screen.getByTestId("anular-venta");
    expect(panel.textContent).toContain("El stock vuelve: +2.");
    expect(panel.textContent).toContain(`un egreso de ${formatCents(100_000_00, "ARS")}`);
    const confirmar = within(panel).getByTestId("anular-confirmar");
    expect(confirmar).toHaveProperty("disabled", true);

    fireEvent.change(screen.getByTestId("anular-motivo"), { target: { value: "Se cargó dos veces" } });
    fireEvent.click(confirmar);

    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(apiClient.post).toHaveBeenCalledWith("/api/v1/ventas-de-productos/v3/anular", {
      motivo: "Se cargó dos veces",
    });
    expect(toast.success).toHaveBeenCalledWith(
      `Venta anulada. Volvieron 2 al stock. Se anotó en la caja un egreso de ${formatCents(100_000_00, "ARS")}.`,
    );
    expect(apiClient.get).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("anular-venta")).toBeNull();
  });

  it("anular un regalo no anota nada en la caja", async () => {
    abrir();
    fireEvent.click(await screen.findByTestId("anular-v2"));
    expect(screen.getByTestId("anular-venta").textContent).toContain(
      "Era un regalo: no se anota nada en la caja.",
    );
  });
});
