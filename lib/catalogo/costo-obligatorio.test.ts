/**
 * R23 — el costo es obligatorio (issue #48 de Noventa Camisetas).
 *
 * Al crear, editar o importar un producto el costo no puede quedar vacío. Un
 * costo de $ 0 es válido: es el de algo que no costó nada.
 */
import { describe, expect, it } from "vitest";

import { corpoDaEdicao, rascunhoDaEdicao } from "@/lib/catalogo/edicao-do-produto";
import { lerPlanilha } from "@/lib/catalogo/planilha";
import {
  CUSTO_OBRIGATORIO,
  type Produto,
  produtoCreateSchema,
  produtoPatchSchema,
} from "@/lib/schemas/produtos";

const t = (texto: string) => texto;
const boca = { codigo: "BOCA", nome: "Boca 2000", preco_cents: 5_000_000 };

function producto(custo_cents: number | null): Produto {
  return {
    ...boca,
    id: "p1",
    descricao: null,
    marca: null,
    categoria: null,
    capacidade: null,
    moeda: "ARS",
    custo_cents,
    controla_estoque: true,
    quantidade: 3,
    ativo: true,
    origem: "manual",
    imagem_url: null,
    fotos: [],
    updated_at: "2026-12-19T00:00:00.000Z",
  };
}

describe("crear un producto", () => {
  it("sin costo no se puede", () => {
    expect(produtoCreateSchema.safeParse(boca).success).toBe(false);
    expect(produtoCreateSchema.safeParse({ ...boca, custo_cents: null }).success).toBe(false);
  });

  it("con costo $ 0 se puede", () => {
    expect(produtoCreateSchema.safeParse({ ...boca, custo_cents: 0 }).success).toBe(true);
  });
});

describe("editar un producto", () => {
  it("el costo se puede cambiar", () => {
    const p = producto(3_000_000);
    const rascunho = { ...rascunhoDaEdicao(p), custo: "35.000,00" };
    expect(corpoDaEdicao(rascunho, p, t)).toEqual({ corpo: { custo_cents: 3_500_000 } });
  });

  it("el costo se puede pasar a $ 0", () => {
    const p = producto(3_000_000);
    const rascunho = { ...rascunhoDaEdicao(p), custo: "0" };
    expect(corpoDaEdicao(rascunho, p, t)).toEqual({ corpo: { custo_cents: 0 } });
  });

  it("el costo no se puede borrar", () => {
    const p = producto(3_000_000);
    const rascunho = { ...rascunhoDaEdicao(p), custo: " " };
    expect(corpoDaEdicao(rascunho, p, t)).toEqual({ corpo: {}, erro: CUSTO_OBRIGATORIO });
    expect(produtoPatchSchema.safeParse({ custo_cents: null }).success).toBe(false);
  });

  it("un producto viejo sin costo lo pide al guardar otro cambio", () => {
    const p = producto(null);
    const rascunho = { ...rascunhoDaEdicao(p), nome: "Boca 2001" };
    expect(corpoDaEdicao(rascunho, p, t)).toEqual({ corpo: {}, erro: CUSTO_OBRIGATORIO });
  });

  it("activar o desactivar un producto viejo no pide el costo", () => {
    expect(produtoPatchSchema.safeParse({ ativo: false }).success).toBe(true);
  });
});

describe("importar una planilla", () => {
  const leer = (csv: string) => lerPlanilha(csv, t, { custoObrigatorio: true });

  it("rechaza solo la fila sin costo y dice cuál es", () => {
    const r = leer("codigo;nome;preco;custo\nA;Boca;50000;30000\nB;River;50000;\nC;Racing;50000;0");
    if ("erro" in r) throw new Error(r.erro);
    expect(r.produtos.map((p) => [p.codigo, p.custo_cents])).toEqual([
      ["A", 3_000_000],
      ["C", 0],
    ]);
    expect(r.erros).toEqual([{ linha: 3, motivo: CUSTO_OBRIGATORIO }]);
  });

  it("sin la columna costo no entra nada y dice qué falta", () => {
    expect(leer("codigo;nome;preco\nA;Boca;50000")).toEqual({
      erro: "A planilha precisa de uma coluna de custo. Encontrei: codigo, nome, preco.",
    });
  });
});
