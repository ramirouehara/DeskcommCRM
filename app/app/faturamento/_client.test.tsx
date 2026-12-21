/**
 * Facturación sin servicios (issue #52 de Noventa Camisetas): con las Comandas
 * apagadas para la empresa (Configuración › Módulos), la pantalla muestra solo
 * lo que entró, lo que salió, el saldo y los movimientos. Con las Comandas
 * prendidas queda como siempre.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api/client";

import { Faturamento } from "./_client";

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/components/relatorios/rankings-de-negocios-ganhos", () => ({
  RankingsDeNegociosGanhos: () => <section>Negocios ganados</section>,
}));

const RELATORIO = {
  de: "2026-12-01",
  ate: "2026-12-21",
  entradas_cents: 127_000_000,
  saidas_cents: 136_000_000,
  saldo_cents: -9_000_000,
  comandas_finalizadas: 0,
  comandas_estornadas: 0,
  faturado_cents: 0,
  ticket_medio_cents: 0,
  por_forma: [],
  por_profissional: [],
  por_servico: [],
  por_cliente: [],
};

const LANCAMENTOS = [
  {
    id: "venta",
    direction: "in",
    amount_cents: 5_000_000,
    currency: "ARS",
    description: "Venta: 1 × Camiseta de Boca",
    entry_date: "2026-12-19",
    status: "paid",
    origin: "sale",
  },
  {
    id: "envio",
    direction: "out",
    amount_cents: 1_000_000,
    currency: "ARS",
    description: "Envío",
    entry_date: "2026-12-18",
    status: "paid",
    origin: "manual",
  },
];

beforeEach(() => {
  vi.mocked(apiClient.get).mockImplementation(async (path: string) => {
    if (path.startsWith("/api/v1/reports/financeiro")) return { data: RELATORIO };
    if (path.startsWith("/api/v1/financeiro/lancamentos")) return { data: LANCAMENTOS };
    return { data: [] };
  });
});

function renderizar(comServicos: boolean) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <Faturamento podeLancar moedaDaOrg="ARS" comServicos={comServicos} />
    </QueryClientProvider>,
  );
}

const BLOQUES_DE_SERVICIOS = [
  "Ticket médio",
  "Por forma de pagamento",
  "Serviços que mais faturaram",
  "Clientes que mais gastaram",
  "Comissão por pessoa",
  "Negocios ganados",
];

describe("Facturación con las Comandas apagadas", () => {
  it("muestra lo que entró, lo que salió y el saldo", async () => {
    renderizar(false);

    expect(await screen.findByText("Entrou")).toBeTruthy();
    expect(screen.getByText("Saiu")).toBeTruthy();
    expect(screen.getByText("Saldo")).toBeTruthy();
  });

  it("esconde los bloques de servicios", async () => {
    renderizar(false);
    await screen.findByText("Entrou");

    for (const bloque of BLOQUES_DE_SERVICIOS) expect(screen.queryByText(bloque)).toBeNull();
    expect(screen.queryByTestId("resumo-de-comandas")).toBeNull();
  });

  it("los movimientos de ventas no dicen que vienen de una comanda", async () => {
    renderizar(false);

    const venta = (await screen.findByText("Venta: 1 × Camiseta de Boca")).closest("tr")!;
    expect(within(venta).queryByText("de comanda")).toBeNull();
  });
});

describe("Facturación con las Comandas prendidas (como siempre)", () => {
  it("muestra los bloques de servicios", async () => {
    renderizar(true);
    await screen.findByText("Entrou");

    for (const bloque of BLOQUES_DE_SERVICIOS) expect(screen.getByText(bloque)).toBeTruthy();
    expect(screen.getByTestId("resumo-de-comandas")).toBeTruthy();
  });

  it("marca los movimientos que no se cargaron a mano", async () => {
    renderizar(true);

    const venta = (await screen.findByText("Venta: 1 × Camiseta de Boca")).closest("tr")!;
    expect(within(venta).getByText("de comanda")).toBeTruthy();
    const envio = screen.getByText("Envío").closest("tr")!;
    expect(within(envio).queryByText("de comanda")).toBeNull();
  });
});
