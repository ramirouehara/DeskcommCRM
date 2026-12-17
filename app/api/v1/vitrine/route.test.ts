import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api/auth-dual", () => ({
  resolveAuthDual: vi.fn(),
  tetoDeEscritaDoToken: vi.fn(async () => null),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import { resolveAuthDual } from "@/lib/api/auth-dual";
import { createAdminClient } from "@/lib/supabase/admin";

import { GET } from "./route";

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const OUTRA_ORG = "33333333-3333-4333-8333-333333333333";
const PRODUTO_ID = "44444444-4444-4444-8444-444444444444";
const FOTO = `${ORG_ID}/${PRODUTO_ID}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg`;

/** O que a rota pediu ao banco — é sobre isto que as asserções falam. */
let colunas: string | null;
let filtros: Array<[string, unknown]>;
let assinados: string[] | null;

function bancoCom(linhas: unknown[] | null, erro: unknown = null) {
  const consulta = {
    eq(coluna: string, valor: unknown) {
      filtros.push([coluna, valor]);
      return consulta;
    },
    order: () => consulta,
    limit: async () => ({ data: linhas, error: erro }),
  };
  return {
    from: (tabela: string) => {
      expect(tabela).toBe("catalog_products");
      return {
        select: (c: string) => {
          colunas = c;
          return consulta;
        },
      };
    },
  };
}

function autenticado(linhas: unknown[] | null, erro: unknown = null) {
  vi.mocked(resolveAuthDual).mockResolvedValue({
    ok: true,
    via: "token",
    organizationId: ORG_ID,
    actor: { type: "api_token", id: "tok-1" },
    supabase: bancoCom(linhas, erro),
  } as never);
}

const pedido = () => new NextRequest("http://localhost/api/v1/vitrine");

const linha = (extra: Record<string, unknown> = {}) => ({
  id: PRODUTO_ID,
  codigo: "BOCA-24",
  nome: "Camiseta Boca 2024",
  categoria: "Boca",
  controla_estoque: true,
  quantidade: 3,
  fotos: [FOTO],
  created_at: "2026-12-10T10:00:00Z",
  ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  colunas = null;
  filtros = [];
  assinados = null;
  vi.mocked(createAdminClient).mockReturnValue({
    storage: {
      from: (bucket: string) => {
        expect(bucket).toBe("catalog-photos");
        return {
          createSignedUrls: async (caminhos: string[], segundos: number) => {
            assinados = caminhos;
            expect(segundos).toBe(3600);
            return { data: caminhos.map((p) => ({ path: p, signedUrl: `https://cdn.test/${p}?t=1` })), error: null };
          },
        };
      },
    },
  } as never);
});

describe("GET /api/v1/vitrine", () => {
  it("devolve a resposta da autorização quando ela recusa", async () => {
    vi.mocked(resolveAuthDual).mockResolvedValue({ ok: false, response: new Response(null, { status: 401 }) } as never);

    const resposta = await GET(pedido());

    expect(resposta.status).toBe(401);
  });

  it("pede token admin com config:read", async () => {
    autenticado([]);

    await GET(pedido());

    expect(resolveAuthDual).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ scope: "config:read", tokenRole: "admin" }),
    );
  });

  it("lê só os produtos ativos da organização do token, sem preço nem custo", async () => {
    autenticado([]);

    await GET(pedido());

    expect(filtros).toEqual([
      ["organization_id", ORG_ID],
      ["ativo", true],
    ]);
    expect(colunas).toBe("id, codigo, nome, categoria, controla_estoque, quantidade, fotos, created_at");
  });

  it("devolve os campos públicos com o link assinado da capa", async () => {
    autenticado([linha({ fotos: [FOTO, `${ORG_ID}/${PRODUTO_ID}/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.png`] })]);

    const resposta = await GET(pedido());

    expect(resposta.status).toBe(200);
    expect(assinados).toEqual([FOTO]);
    expect(await resposta.json()).toEqual({
      data: [
        {
          codigo: "BOCA-24",
          nome: "Camiseta Boca 2024",
          categoria: "Boca",
          controla_estoque: true,
          quantidade: 3,
          foto_url: `https://cdn.test/${FOTO}?t=1`,
          created_at: "2026-12-10T10:00:00Z",
        },
      ],
    });
  });

  it("não assina caminho de outra organização gravado na linha", async () => {
    autenticado([linha({ fotos: [`${OUTRA_ORG}/${PRODUTO_ID}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg`] })]);

    const resposta = await GET(pedido());

    expect(assinados).toBeNull();
    expect((await resposta.json()).data[0].foto_url).toBeNull();
  });

  it("produto sem foto sai com foto_url nula", async () => {
    autenticado([linha({ fotos: null })]);

    const resposta = await GET(pedido());

    expect((await resposta.json()).data[0].foto_url).toBeNull();
  });

  it("produto sem categoria sai com categoria nula", async () => {
    autenticado([linha({ categoria: null })]);

    const resposta = await GET(pedido());

    expect((await resposta.json()).data[0].categoria).toBeNull();
  });

  it("responde 500 sem detalhes quando o banco falha", async () => {
    autenticado(null, { message: "connection refused" });

    const resposta = await GET(pedido());

    expect(resposta.status).toBe(500);
    expect(JSON.stringify(await resposta.json())).not.toContain("connection refused");
  });
});
