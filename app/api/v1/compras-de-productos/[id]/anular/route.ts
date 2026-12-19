/**
 * ANULAR la compra de un producto al proveedor (HU13 de Noventa Camisetas).
 *
 * Anular corrige un error de carga: la compra no se borra, queda anulada con su
 * motivo. La ruta valida con la regla R16 (`calcularAnulacionDeCompra`) y
 * después llama a `fn_anular_compra_de_producto`, que vuelve a controlar todo
 * con el producto bloqueado y en una transacción: resta el stock que la compra
 * sumó, devuelve el costo guardado y anota en la caja el ingreso que compensa.
 *
 * ⚠️ Exige Gerente (`manager`), como registrar. La función del banco lo vuelve a exigir.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import {
  calcularAnulacionDeCompra,
  mensajeDeAnulacionDeCompraInvalida,
} from "@/lib/compras-de-productos/compra";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const anularSchema = z.object({ motivo: z.string() });

const NO_ENCONTRADA = "Compra no encontrada.";

type Traduccion = { code: string; status: number; texto: string };

/** Qué código HTTP lleva cada recusa de la regla. */
const ESTADO_POR_ERROR = {
  motivo_obligatorio: ["validation_failed", 422],
  ya_anulada: ["conflict", 409],
  no_es_la_ultima: ["conflict", 409],
  unidades_vendidas: ["conflict", 409],
} as const;

/** Cada error del banco es una recusa a propósito de la función: acá tiene su mensaje. */
function traducirError(mensaje: string): Traduccion | null {
  if (mensaje.includes("anulacion_forbidden")) {
    return {
      code: "forbidden",
      status: 403,
      texto: "Solo un Gerente o un Administrador puede anular compras.",
    };
  }
  if (mensaje.includes("compra_no_encontrada")) {
    return { code: "not_found", status: 404, texto: NO_ENCONTRADA };
  }
  const recusas = [
    ["compra_ya_anulada", "ya_anulada"],
    ["no_es_la_ultima", "no_es_la_ultima"],
    ["unidades_vendidas", "unidades_vendidas"],
    ["motivo_obligatorio", "motivo_obligatorio"],
  ] as const;
  for (const [delBanco, error] of recusas) {
    if (mensaje.includes(delBanco)) {
      const [code, status] = ESTADO_POR_ERROR[error];
      return { code, status, texto: mensajeDeAnulacionDeCompraInvalida({ ok: false, error }) };
    }
  }
  return null;
}

export async function POST(req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("manager", { requestId, resource: "catalog_product_purchases" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;

  const { id } = await ctx.params;
  const compraLeida = z.string().uuid().safeParse(id);
  const leido = anularSchema.safeParse(await req.json().catch(() => ({})));
  if (!compraLeida.success || !leido.success) {
    return fail("validation_failed", "Datos inválidos.", 422, { requestId });
  }
  const purchaseId = compraLeida.data;

  const supabase = await createClient();
  const { data: compra, error: errorCompra } = await supabase
    .from("catalog_product_purchases")
    .select("id, product_id, status, quantity, total_cents, stock_added, cost_before_cents")
    .eq("organization_id", orgId)
    .eq("id", purchaseId)
    .maybeSingle();
  if (errorCompra) {
    return fail("internal_error", errorCompra.message, 500, { requestId });
  }
  if (!compra) {
    return fail("not_found", NO_ENCONTRADA, 404, { requestId });
  }

  // Para la regla: cuál es la última compra registrada del producto y cuánto
  // stock hay. El banco lo vuelve a mirar con el producto bloqueado.
  const [ultima, producto] = await Promise.all([
    supabase
      .from("catalog_product_purchases")
      .select("id")
      .eq("organization_id", orgId)
      .eq("product_id", compra.product_id)
      .eq("status", "registered")
      .order("created_at", { ascending: false })
      .limit(1),
    supabase
      .from("catalog_products")
      .select("quantidade")
      .eq("organization_id", orgId)
      .eq("id", compra.product_id)
      .maybeSingle(),
  ]);
  const errorDeLectura = ultima.error ?? producto.error;
  if (errorDeLectura) {
    return fail("internal_error", errorDeLectura.message, 500, { requestId });
  }

  const anulacion = calcularAnulacionDeCompra({
    compra: {
      id: compra.id,
      anulada: compra.status === "voided",
      cantidad: compra.quantity,
      totalCents: compra.total_cents,
      sumoStock: compra.stock_added,
      costoAnteriorCents: compra.cost_before_cents,
    },
    ultimaCompraId: ultima.data?.[0]?.id ?? null,
    motivo: leido.data.motivo,
    stockActual: producto.data?.quantidade ?? 0,
  });
  if (!anulacion.ok) {
    const [code, status] = ESTADO_POR_ERROR[anulacion.error];
    return fail(code, mensajeDeAnulacionDeCompraInvalida(anulacion), status, { requestId });
  }

  const { data, error } = await supabase.rpc("fn_anular_compra_de_producto", {
    p_org: orgId,
    p_purchase: purchaseId,
    p_motivo: anulacion.motivo,
  });

  if (error) {
    const traducido = traducirError(error.message);
    if (traducido) {
      return fail(traducido.code, traducido.texto, traducido.status, { requestId });
    }
    return fail("internal_error", error.message, 500, { requestId });
  }

  await audit({
    action: "compra_de_producto.anulada",
    actorUserId: authz.user.id,
    organizationId: orgId,
    resourceType: "catalog_product_purchase",
    resourceId: purchaseId,
    requestId,
    metadata: {
      motivo: anulacion.motivo,
      stock_nuevo: anulacion.stockNuevo,
      ingreso_cents: anulacion.ingresoCents,
    },
  });

  return ok(data, { requestId });
}
