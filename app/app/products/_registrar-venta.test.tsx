import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn(), post: vi.fn() } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

import { RegistrarVenta } from "@/app/app/products/_registrar-venta";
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
  quantidade: 3,
  ativo: true,
  origem: "manual",
  imagem_url: null,
  fotos: [],
  updated_at: "2026-12-17T12:00:00.000Z",
};

const TRANSFERENCIA = { id: "22222222-2222-4222-8222-222222222222", name: "Transferencia" };
const JUAN = { id: "33333333-3333-4333-8333-333333333333", display_name: "Juan Pérez" };

function abrir() {
  const aoFechar = vi.fn();
  const aoVerVentas = vi.fn();
  render(<RegistrarVenta produto={BOCA} aoFechar={aoFechar} aoVerVentas={aoVerVentas} />);
  return { aoFechar, aoVerVentas };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiClient.get).mockImplementation(async (url: string) =>
    url.startsWith("/api/v1/contacts") ? { data: [JUAN] } : { data: [TRANSFERENCIA] },
  );
  vi.mocked(apiClient.post).mockResolvedValue({
    data: { total_cents: 100_000_00, stock_restante: 1 },
  });
});

describe("Registrar venta", () => {
  it("el precio viene cargado con el del producto y se puede cambiar", () => {
    abrir();
    const precio = screen.getByTestId("venta-precio") as HTMLInputElement;
    expect(precio.value).toBe("50.000,00");

    fireEvent.change(precio, { target: { value: "45.000,00" } });
    fireEvent.change(screen.getByTestId("venta-cantidad"), { target: { value: "2" } });
    expect(screen.getByTestId("venta-total").textContent).toBe(formatCents(90_000_00, "ARS"));
  });

  it("no deja vender más de lo que hay en stock", () => {
    abrir();
    fireEvent.change(screen.getByTestId("venta-cantidad"), { target: { value: "4" } });
    expect(screen.getByTestId("venta-error").textContent).toBe("Solo quedan 3 unidades.");
    expect(screen.getByTestId("venta-registrar")).toHaveProperty("disabled", true);
    // Sin venta válida no hay total: "$ 0,00" parecería un regalo.
    expect(screen.getByTestId("venta-total").textContent).toBe("—");
  });

  it("registra 2 por transferencia y avisa lo que pasó", async () => {
    const { aoFechar, aoVerVentas } = abrir();
    fireEvent.change(screen.getByTestId("venta-cantidad"), { target: { value: "2" } });
    await waitFor(() =>
      expect((screen.getByTestId("venta-forma-de-pago") as HTMLSelectElement).value).toBe(TRANSFERENCIA.id),
    );

    fireEvent.click(screen.getByTestId("venta-registrar"));

    await waitFor(() => expect(aoFechar).toHaveBeenCalled());
    expect(apiClient.post).toHaveBeenCalledWith("/api/v1/ventas-de-productos", {
      producto_id: BOCA.id,
      cantidad: 2,
      precio_unitario_cents: 50_000_00,
      forma_de_pago_id: TRANSFERENCIA.id,
      contacto_id: null,
    });
    expect(toast.success).toHaveBeenCalledWith(
      `Venta registrada: 2 × ${BOCA.nome}. Entró ${formatCents(100_000_00, "ARS")} a la caja. Quedan 1 en stock.`,
      { action: { label: "Ver ventas", onClick: aoVerVentas } },
    );
    expect(refresh).toHaveBeenCalled();
  });

  it("un regalo ($ 0) no pide forma de pago", async () => {
    abrir();
    fireEvent.change(screen.getByTestId("venta-precio"), { target: { value: "0" } });
    expect(screen.queryByTestId("venta-forma-de-pago")).toBeNull();

    fireEvent.click(screen.getByTestId("venta-registrar"));

    await waitFor(() =>
      expect(apiClient.post).toHaveBeenCalledWith(
        "/api/v1/ventas-de-productos",
        expect.objectContaining({ precio_unitario_cents: 0, forma_de_pago_id: null }),
      ),
    );
  });

  it("el contacto es opcional y se puede elegir de WhatsApp", async () => {
    abrir();
    fireEvent.change(screen.getByTestId("venta-contacto"), { target: { value: "Juan" } });
    fireEvent.click(await screen.findByText("Juan Pérez"));
    expect(screen.getByTestId("venta-contacto-elegido").textContent).toContain("Juan Pérez");

    fireEvent.click(screen.getByTestId("venta-registrar"));

    await waitFor(() =>
      expect(apiClient.post).toHaveBeenCalledWith(
        "/api/v1/ventas-de-productos",
        expect.objectContaining({ contacto_id: JUAN.id }),
      ),
    );
  });
});
