/**
 * ANULAR la venta de un producto del catálogo (HU12 de Noventa Camisetas).
 *
 * Anular corrige un error de carga: la venta no se borra, queda anulada con su
 * motivo. La ruta valida con la regla R15 (`calcularAnulacion`) y después llama
 * a `fn_anular_venta_de_producto`, que devuelve el stock que la venta restó y
 * anota en la caja el egreso que compensa el ingreso, en una transacción.
 *
 * ⚠️ Exige Gerente (`manager`): deshacer plata que ya entró es decisión de quien
 * responde por la caja. La función del banco lo vuelve a exigir.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";
import { calcularAnulacion } from "@/lib/ventas-de-productos/venta";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const anularSchema = z.object({ motivo: z.string() });

const SIN_MOTIVO = "Escribí el motivo de la anulación.";
const YA_ANULADA = "Esta venta ya está anulada.";
const NO_ENCONTRADA = "Venta no encontrada.";

type Traduccion = { code: string; status: number; texto: string };

/** Cada error del banco es una recusa a propósito de la función: acá tiene su mensaje. */
function traducirError(mensaje: string): Traduccion | null {
  if (mensaje.includes("anulacion_forbidden")) {
    return {
      code: "forbidden",
      status: 403,
      texto: "Solo un Gerente o un Administrador puede anular ventas.",
    };
  }
  if (mensaje.includes("venta_ya_anulada")) {
    return { code: "conflict", status: 409, texto: YA_ANULADA };
  }
  if (mensaje.includes("venta_no_encontrada")) {
    return { code: "not_found", status: 404, texto: NO_ENCONTRADA };
  }
  if (mensaje.includes("motivo_obligatorio")) {
    return { code: "validation_failed", status: 422, texto: SIN_MOTIVO };
  }
  return null;
}

export async function POST(req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("manager", { requestId, resource: "catalog_product_sales" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;

  const { id } = await ctx.params;
  const ventaLeida = z.string().uuid().safeParse(id);
  const leido = anularSchema.safeParse(await req.json().catch(() => ({})));
  if (!ventaLeida.success || !leido.success) {
    return fail("validation_failed", "Datos inválidos.", 422, { requestId });
  }
  const saleId = ventaLeida.data;

  const supabase = await createClient();
  const { data: venta, error: errorVenta } = await supabase
    .from("catalog_product_sales")
    .select("status, quantity, total_cents, stock_discounted")
    .eq("organization_id", orgId)
    .eq("id", saleId)
    .maybeSingle();
  if (errorVenta) {
    return fail("internal_error", errorVenta.message, 500, { requestId });
  }
  if (!venta) {
    return fail("not_found", NO_ENCONTRADA, 404, { requestId });
  }

  const anulacion = calcularAnulacion({
    venta: {
      anulada: venta.status === "voided",
      cantidad: venta.quantity,
      totalCents: venta.total_cents,
      descontoStock: venta.stock_discounted,
    },
    motivo: leido.data.motivo,
  });
  if (!anulacion.ok) {
    return anulacion.error === "ya_anulada"
      ? fail("conflict", YA_ANULADA, 409, { requestId })
      : fail("validation_failed", SIN_MOTIVO, 422, { requestId });
  }

  const { data, error } = await supabase.rpc("fn_anular_venta_de_producto", {
    p_org: orgId,
    p_sale: saleId,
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
    action: "venta_de_producto.anulada",
    actorUserId: authz.user.id,
    organizationId: orgId,
    resourceType: "catalog_product_sale",
    resourceId: saleId,
    requestId,
    metadata: {
      motivo: anulacion.motivo,
      stock_que_vuelve: anulacion.stockQueVuelve,
      egreso_cents: anulacion.egresoCents,
    },
  });

  return ok(data, { requestId });
}
