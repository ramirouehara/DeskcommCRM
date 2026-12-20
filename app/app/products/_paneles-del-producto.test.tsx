/**
 * Los paneles de un producto (vender, ventas, comprar, editar) pueden estar
 * abiertos a la vez. Con la misma `key`, React los confunde: avisa con un error
 * y puede repetir un panel o dejarlo en pantalla después de cerrarlo.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn().mockResolvedValue({ data: [] }), post: vi.fn() },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { ProdutosClient } from "@/app/app/products/_client";
import type { Produto } from "@/lib/schemas/produtos";

const BOCA: Produto = {
  id: "11111111-1111-4111-8111-111111111111",
  codigo: "001",
  nome: "Camiseta de Boca",
  descricao: null,
  marca: null,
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

const errores = vi.spyOn(console, "error").mockImplementation(() => {});
afterEach(() => errores.mockClear());

describe("paneles de un producto", () => {
  it("se abren todos a la vez sin confundirse y se cierran bien", async () => {
    render(
      <ProdutosClient
        inicial={[BOCA]}
        total={1}
        pagina={1}
        porPagina={50}
        buscaInicial=""
        urlsDasFotos={{}}
        podeEditar
        podeVender
        podeAnular
        podeComprar
        textos={{ titulo: "Productos", descricao: "" } as never}
      />,
    );
    const botones = ["vender-001", "ventas-001", "comprar-001", "compras-001", "editar-001"];
    const tocarTodos = () => botones.forEach((b) => fireEvent.click(screen.getByTestId(b)));

    tocarTodos();
    await waitFor(() => expect(screen.getAllByTestId("compra-registrar")).toHaveLength(1));
    expect(screen.getAllByTestId("venta-precio")).toHaveLength(1);
    expect(screen.getAllByTestId("edicao-preco")).toHaveLength(1);

    tocarTodos();
    expect(screen.queryByTestId("compra-registrar")).toBeNull();
    expect(screen.queryByTestId("venta-precio")).toBeNull();
    expect(screen.queryByTestId("edicao-preco")).toBeNull();

    const clavesRepetidas = errores.mock.calls.filter(([m]) => String(m).includes("same key"));
    expect(clavesRepetidas).toEqual([]);
  });
});
