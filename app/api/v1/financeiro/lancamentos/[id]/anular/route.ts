/**
 * ANULAR un movimiento cargado a mano en Facturación (noventacamisetas#53).
 *
 * Un movimiento pagado no se borra ni se modifica: se anula con un movimiento
 * opuesto ligado por `reverses_entry_id`. La ruta valida con la regla
 * (`calcularAnulacionDeMovimiento`) y después llama a `fn_anular_movimiento_manual`,
 * que vuelve a controlar todo con el movimiento bloqueado y anota el opuesto.
 *
 * Solo movimientos `manual`: las ventas y compras de Productos se anulan desde
 * Productos. Un movimiento pendiente no se anula: se borra (DELETE de `[id]`).
 *
 * ⚠️ Exige Gerente (`manager`), como el resto de la caja (noventacamisetas#42).
 * La función del banco lo vuelve a exigir.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import {
  calcularAnulacionDeMovimiento,
  mensajeDeAnulacionDeMovimientoInvalida,
} from "@/lib/financeiro/anulacion-de-movimiento";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const anularSchema = z.object({ motivo: z.string() });

const NO_ENCONTRADO = "Movimiento no encontrado.";

/** Qué código HTTP lleva cada rechazo de la regla. */
const ESTADO_POR_ERROR = {
  motivo_obligatorio: ["validation_failed", 422],
  ya_anulado: ["conflict", 409],
  no_es_manual: ["conflict", 409],
  pendiente: ["conflict", 409],
} as const;

type Traduccion = { code: string; status: number; texto: string };

/** Cada error del banco es un rechazo a propósito de la función: acá tiene su mensaje. */
function traducirError(mensaje: string): Traduccion | null {
  if (mensaje.includes("anulacion_forbidden")) {
    return {
      code: "forbidden",
      status: 403,
      texto: "Solo un Gerente o un Administrador puede anular movimientos.",
    };
  }
  if (mensaje.includes("movimiento_no_encontrado")) {
    return { code: "not_found", status: 404, texto: NO_ENCONTRADO };
  }
  const rechazos = [
    // Dos pedidos al mismo tiempo: el índice único deja pasar uno solo.
    ["financial_entries_una_anulacion_idx", "ya_anulado"],
    ["movimiento_ya_anulado", "ya_anulado"],
    ["no_es_manual", "no_es_manual"],
    ["movimiento_pendiente", "pendiente"],
    ["motivo_obligatorio", "motivo_obligatorio"],
  ] as const;
  for (const [delBanco, error] of rechazos) {
    if (mensaje.includes(delBanco)) {
      const [code, status] = ESTADO_POR_ERROR[error];
      return { code, status, texto: mensajeDeAnulacionDeMovimientoInvalida({ ok: false, error }) };
    }
  }
  return null;
}

export async function POST(req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("manager", { requestId, resource: "financeiro" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;

  const { id } = await ctx.params;
  const idLeido = z.string().uuid().safeParse(id);
  const leido = anularSchema.safeParse(await req.json().catch(() => ({})));
  if (!idLeido.success || !leido.success) {
    return fail("validation_failed", "Datos inválidos.", 422, { requestId });
  }
  const entryId = idLeido.data;

  const supabase = await createClient();
  const { data: movimiento, error: errorMovimiento } = await supabase
    .from("financial_entries")
    .select("origin, paid_at, direction, amount_cents, description")
    .eq("organization_id", orgId)
    .eq("id", entryId)
    .maybeSingle();
  if (errorMovimiento) {
    return fail("internal_error", errorMovimiento.message, 500, { requestId });
  }
  if (!movimiento) {
    return fail("not_found", NO_ENCONTRADO, 404, { requestId });
  }

  const { data: anulacionPrevia, error: errorAnulacion } = await supabase
    .from("financial_entries")
    .select("id")
    .eq("organization_id", orgId)
    .eq("reverses_entry_id", entryId)
    .limit(1)
    .maybeSingle();
  if (errorAnulacion) {
    return fail("internal_error", errorAnulacion.message, 500, { requestId });
  }

  const anulacion = calcularAnulacionDeMovimiento({
    movimiento: {
      origen: movimiento.origin,
      pagado: movimiento.paid_at !== null,
      anulado: anulacionPrevia !== null,
      direccion: movimiento.direction as "in" | "out",
      montoCents: movimiento.amount_cents,
      descripcion: movimiento.description,
    },
    motivo: leido.data.motivo,
  });
  if (!anulacion.ok) {
    const [code, status] = ESTADO_POR_ERROR[anulacion.error];
    return fail(code, mensajeDeAnulacionDeMovimientoInvalida(anulacion), status, { requestId });
  }

  const { data, error } = await supabase.rpc("fn_anular_movimiento_manual", {
    p_org: orgId,
    p_entry: entryId,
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
    action: "movimiento_manual.anulado",
    actorUserId: authz.user.id,
    organizationId: orgId,
    resourceType: "financial_entry",
    resourceId: entryId,
    requestId,
    metadata: { motivo: anulacion.motivo, monto_cents: anulacion.montoCents },
  });

  return ok(data, { requestId });
}
