import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { moedaDaOrganizacao } from "@/lib/catalogo/moeda-da-org";
import { formatCents } from "@/lib/money";
import {
  cantidadDeLaUrl,
  leerMovimientos,
  MOVIMIENTOS_POR_TANDA,
  periodoDeLaUrl,
} from "@/lib/resultados-del-mes/datos-de-movimientos";
import { agruparPorMes, type Renglon } from "@/lib/resultados-del-mes/movimientos";
import { createClient } from "@/lib/supabase/server";

import { SORA } from "../_partes";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Movimientos" };

const DIA = new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "short", timeZone: "UTC" });
const MES = new Intl.DateTimeFormat("es-AR", { month: "long", timeZone: "UTC" });

const fecha = (dia: string) => new Date(`${dia}T12:00:00Z`);
const nombreDelMes = (mes: string) => MES.format(fecha(`${mes}-01`));
const mayuscula = (texto: string) => texto.charAt(0).toUpperCase() + texto.slice(1);
const tituloDelMes = (mes: string) => `${mayuscula(nombreDelMes(mes))} ${mes.slice(0, 4)}`;

/**
 * Historial de movimientos (issue #46 de Noventa Camisetas, R24): la plata que
 * entró y salió de la caja en el mes, el año o desde el principio, de lo más
 * nuevo a lo más viejo y de a tandas. Solo se mira: no carga, edita ni anula.
 * Solo Gerente y Administrador, igual que Resultados.
 */
export default async function MovimientosPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");

  const puedeVer =
    (user.is_platform_admin && !user.support) || ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager;
  if (!puedeVer) redirect("/app");

  const parametros = await searchParams;
  const { mes, periodo } = periodoDeLaUrl(parametros);
  const cantidad = cantidadDeLaUrl(parametros.cantidad);
  const anio = mes.slice(0, 4);

  const supabase = await createClient();
  const [{ renglones, hayMas }, moneda] = await Promise.all([
    leerMovimientos(supabase, activeOrg.orgId, periodo, cantidad),
    moedaDaOrganizacao(supabase, activeOrg.orgId),
  ]);

  const direccion = (ver: string, mas = 0) => {
    const params = new URLSearchParams({ mes });
    if (ver !== "mes") params.set("ver", ver);
    if (mas) params.set("cantidad", String(mas));
    return `/app/resultados/movimientos?${params}`;
  };
  const pestanas = [
    { id: "mes", nombre: tituloDelMes(mes) },
    { id: "anio", nombre: `Año ${anio}` },
    { id: "todo", nombre: "Todo" },
  ];
  const volver = {
    mes: { href: `/app/resultados?mes=${mes}`, texto: `Volver a ${nombreDelMes(mes)}` },
    anio: { href: `/app/resultados?anio=${anio}`, texto: `Volver al año ${anio}` },
    todo: { href: `/app/resultados?mes=${mes}`, texto: "Volver a Resultados" },
  }[periodo.vista];
  const sinMovimientos = {
    mes: `No hubo movimientos en ${nombreDelMes(mes)} de ${anio}.`,
    anio: `No hubo movimientos en ${anio}.`,
    todo: "Todavía no hay movimientos.",
  }[periodo.vista];

  const plata = (cents: number) =>
    cents < 0 ? `− ${formatCents(-cents, moneda)}` : `+ ${formatCents(cents, moneda)}`;

  return (
    <div className="flex min-h-0 max-w-4xl flex-1 flex-col gap-7">
      <header className="flex flex-col gap-3">
        <Link href={volver.href} className="self-start text-sm text-text-muted hover:text-text">
          ‹ {volver.texto}
        </Link>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold">Movimientos</h1>
            <p className="text-sm text-text-muted">
              La plata que entró y salió, de lo más nuevo a lo más viejo.
            </p>
          </div>
          <nav aria-label="Período" className="flex rounded-md border border-border p-1">
            {pestanas.map((p) => (
              <Link
                key={p.id}
                href={direccion(p.id)}
                aria-current={p.id === periodo.vista ? "page" : undefined}
                className={`flex min-h-9 items-center rounded-sm px-4 text-sm whitespace-nowrap ${
                  p.id === periodo.vista
                    ? "bg-surface-elevated font-semibold text-text"
                    : "text-text-muted hover:text-text"
                }`}
              >
                {p.nombre}
              </Link>
            ))}
          </nav>
        </div>
      </header>

      <p className="rounded-md bg-surface-elevated px-4 py-3 text-sm text-text-muted">
        <strong className="text-text">La suma de esta lista no es tu ganancia.</strong> Una compra
        sale de la caja en el momento, pero se descuenta de la ganancia cuando vendés cada unidad.
      </p>

      {renglones.length === 0 ? (
        <p className="rounded-md border border-border p-3 text-sm text-text-muted">
          {sinMovimientos}
        </p>
      ) : periodo.vista === "mes" ? (
        <TablaDeMovimientos renglones={renglones} plata={plata} />
      ) : (
        agruparPorMes(renglones).map((grupo) => (
          <section
            key={grupo.mes}
            aria-labelledby={`mes-${grupo.mes}`}
            className="flex flex-col gap-2.5"
          >
            <h2 id={`mes-${grupo.mes}`} className="text-sm font-semibold">
              {tituloDelMes(grupo.mes)}
            </h2>
            <TablaDeMovimientos renglones={grupo.renglones} plata={plata} />
          </section>
        ))
      )}

      {hayMas ? (
        <Link
          href={direccion(periodo.vista, cantidad + MOVIMIENTOS_POR_TANDA)}
          scroll={false}
          className="flex min-h-11 items-center justify-center self-center rounded-md border border-border px-5 text-sm font-semibold hover:bg-surface-elevated"
        >
          Ver más movimientos
        </Link>
      ) : null}
    </div>
  );
}

function TablaDeMovimientos({
  renglones,
  plata,
}: {
  renglones: Renglon[];
  plata: (cents: number) => string;
}) {
  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table aria-label="Movimientos" className="w-full min-w-[420px] text-sm">
        <tbody>
          {renglones.map((r) => (
            <tr key={r.id} className="border-b border-border/60 last:border-b-0">
              <td className="w-24 px-4 py-3 whitespace-nowrap text-text-muted">
                {DIA.format(fecha(r.fecha))}
              </td>
              <td className="px-4 py-3">
                {r.descripcion}
                {r.pendiente ? (
                  <span className="ml-2 rounded-full bg-warning-bg px-2 py-0.5 text-xs text-warning-fg">
                    Pendiente de pago
                  </span>
                ) : null}
              </td>
              <td
                className={`px-4 py-3 text-right whitespace-nowrap tabular-nums ${
                  r.montoCents > 0 ? "text-success-fg" : ""
                }`}
                style={SORA}
              >
                {plata(r.montoCents)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
