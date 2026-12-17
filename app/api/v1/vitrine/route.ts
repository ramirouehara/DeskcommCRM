/**
 * GET /api/v1/vitrine — o catálogo público da organização, para uma vitrine
 * externa (site de catálogo) que lê com token `dsk_…` guardado no servidor dela.
 *
 * Diferente de `GET /api/v1/products`: só produtos ativos, só os campos que se
 * mostram ao público (nunca `preco_cents`, `custo_cents` nem `origem`) e a capa
 * (`fotos[0]`) já como URL assinada de 1 h — o bucket `catalog-photos` é privado.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { fail, ok } from "@/lib/api/wrappers";
import { BUCKET_DAS_FOTOS, fotoPertenceAoProduto } from "@/lib/catalogo/fotos";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const COLUNAS = "id, codigo, nome, categoria, controla_estoque, quantidade, fotos, created_at";
const VALIDADE_DO_LINK = 3600;

type Linha = {
  id: string;
  codigo: string;
  nome: string;
  categoria: string | null;
  controla_estoque: boolean;
  quantidade: number;
  fotos: string[] | null;
  created_at: string;
};

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "catalog_products",
    role: "viewer",
    scope: "config:read",
    tokenRole: "admin",
  });
  if (!authz.ok) return authz.response;
  const teto = await tetoDeEscritaDoToken(authz, "vitrine", requestId);
  if (teto) return teto;

  // Com token o cliente não tem RLS: o filtro da organização é este `.eq`.
  const { data, error } = await authz.supabase
    .from("catalog_products")
    .select(COLUNAS)
    .eq("organization_id", authz.organizationId)
    .eq("ativo", true)
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) return fail("internal_error", "Erro ao listar a vitrine.", 500, { requestId });

  const produtos = (data ?? []) as Linha[];
  const capa = (p: Linha) => {
    const caminho = p.fotos?.[0];
    return caminho && fotoPertenceAoProduto(caminho, authz.organizationId, p.id) ? caminho : null;
  };

  const caminhos = produtos.map(capa).filter((c): c is string => c !== null);
  const urls: Record<string, string> = {};
  if (caminhos.length > 0) {
    const { data: assinadas } = await createAdminClient()
      .storage.from(BUCKET_DAS_FOTOS)
      .createSignedUrls(caminhos, VALIDADE_DO_LINK);
    for (const a of assinadas ?? []) {
      if (a.path && a.signedUrl) urls[a.path] = a.signedUrl;
    }
  }

  return ok(
    produtos.map((p) => {
      const caminho = capa(p);
      return {
        codigo: p.codigo,
        nome: p.nome,
        categoria: p.categoria,
        controla_estoque: p.controla_estoque,
        quantidade: p.quantidade,
        foto_url: caminho ? (urls[caminho] ?? null) : null,
        created_at: p.created_at,
      };
    }),
    { requestId },
  );
}
