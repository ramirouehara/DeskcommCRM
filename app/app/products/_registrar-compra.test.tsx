import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn(), post: vi.fn() } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

import { RegistrarCompra } from "@/app/app/products/_registrar-compra";
import { showApiError } from "@/components/feedback/ApiErrorToast";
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
  quantidade: 5,
  ativo: true,
  origem: "manual",
  imagem_url: null,
  fotos: [],
  updated_at: "2026-12-18T12:00:00.000Z",
};
const EFECTIVO = { id: "22222222-2222-4222-8222-222222222222", name: "Efectivo" };
const ars = (cents: number) => formatCents(cents, "ARS");

function abrir(over: Partial<Produto> = {}) {
  const aoFechar = vi.fn();
  render(<RegistrarCompra produto={{ ...BOCA, ...over }} aoFechar={aoFechar} />);
  return aoFechar;
}

function escribir(campo: string, value: string) {
  fireEvent.change(screen.getByTestId(`compra-${campo}`), { target: { value } });
}

async function esperarFormaDePago() {
  await waitFor(() =>
    expect((screen.getByTestId("compra-forma-de-pago") as HTMLSelectElement).value).toBe(EFECTIVO.id),
  );
}

const boton = () => screen.getByTestId("compra-registrar") as HTMLButtonElement;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiClient.get).mockResolvedValue({ data: [EFECTIVO] });
  vi.mocked(apiClient.post).mockResolvedValue({
    data: { total_cents: 700_000_00, stock_nuevo: 25, costo_nuevo_cents: 34_000_00 },
  });
});

describe("Registrar compra", () => {
  it("abre sin precio, sin total y sin errores", async () => {
    abrir();
    await esperarFormaDePago();
    expect((screen.getByTestId("compra-precio") as HTMLInputElement).value).toBe("");
    expect(screen.getByTestId("compra-total").textContent).toBe("—");
    expect(screen.queryByTestId("compra-error")).toBeNull();
    expect(boton().disabled).toBe(true);
  });

  it("muestra el total, el stock y el costo promedio antes de confirmar", async () => {
    abrir();
    await esperarFormaDePago();
    escribir("cantidad", "20");
    escribir("precio", "35.000,00");
    expect(screen.getByTestId("compra-total").textContent).toBe(ars(700_000_00));
    expect(screen.getByTestId("compra-resultado").textContent).toBe(
      `Stock: 5 → 25. Costo: ${ars(30_000_00)} → ${ars(34_000_00)}.`,
    );
  });

  it("no deja registrar sin proveedor", async () => {
    abrir();
    await esperarFormaDePago();
    escribir("precio", "35.000,00");
    escribir("proveedor", "   ");
    expect(boton().disabled).toBe(true);
    escribir("proveedor", "Textil Sur");
    expect(boton().disabled).toBe(false);
  });

  it("registra la compra y avisa lo que pasó", async () => {
    const aoFechar = abrir();
    await esperarFormaDePago();
    escribir("proveedor", " Textil Sur ");
    escribir("cantidad", "20");
    escribir("precio", "35.000,00");
    fireEvent.click(boton());

    await waitFor(() => expect(aoFechar).toHaveBeenCalled());
    expect(apiClient.post).toHaveBeenCalledWith("/api/v1/compras-de-productos", {
      producto_id: BOCA.id,
      proveedor: "Textil Sur",
      cantidad: 20,
      precio_unitario_cents: 35_000_00,
      forma_de_pago_id: EFECTIVO.id,
    });
    expect(toast.success).toHaveBeenCalledWith(
      `Compra registrada: 20 × ${BOCA.nome}. Salió ${ars(700_000_00)} de la caja. Quedan 25 en stock. Costo: ${ars(34_000_00)}.`,
    );
    expect(refresh).toHaveBeenCalled();
  });

  it("con stock y sin costo avisa apenas se abre y no deja registrar", async () => {
    abrir({ custo_cents: null });
    await esperarFormaDePago();
    escribir("proveedor", "Textil Sur");
    expect(screen.getByTestId("compra-error").textContent).toBe(
      "Antes de registrar la compra, cargá el costo de este producto.",
    );
    escribir("precio", "35.000,00");
    expect(boton().disabled).toBe(true);
  });

  it("un producto sin control de stock no muestra unidades y su costo es lo que se pagó", async () => {
    abrir({ controla_estoque: false, quantidade: 0, custo_cents: null });
    await esperarFormaDePago();
    escribir("precio", "35.000,00");
    expect(screen.getByTestId("compra-resultado").textContent).toBe(
      `Sin control de stock. Costo: sin cargar → ${ars(35_000_00)}.`,
    );
  });

  it("una compra a $ 0 no pide forma de pago", async () => {
    abrir();
    await esperarFormaDePago();
    escribir("proveedor", "Textil Sur");
    escribir("precio", "0");
    expect(screen.queryByTestId("compra-forma-de-pago")).toBeNull();
    fireEvent.click(boton());
    await waitFor(() =>
      expect(apiClient.post).toHaveBeenCalledWith(
        "/api/v1/compras-de-productos",
        expect.objectContaining({ precio_unitario_cents: 0, forma_de_pago_id: null }),
      ),
    );
  });

  it("si la ruta no deja, muestra el error y el panel queda abierto", async () => {
    const falla = new Error("409");
    vi.mocked(apiClient.post).mockRejectedValue(falla);
    const aoFechar = abrir();
    await esperarFormaDePago();
    escribir("proveedor", "Textil Sur");
    escribir("precio", "35.000,00");
    fireEvent.click(boton());
    await waitFor(() => expect(showApiError).toHaveBeenCalledWith(falla));
    expect(aoFechar).not.toHaveBeenCalled();
  });
});
