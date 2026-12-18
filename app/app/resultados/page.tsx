import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { Button } from "@/components/ui/button";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { moedaDaOrganizacao } from "@/lib/catalogo/moeda-da-org";
import { formatCents } from "@/lib/money";
import { leerDatosDelMes, mesDeLaUrl } from "@/lib/resultados-del-mes/datos-del-mes";
import {
  gananciaPorProducto,
  resultadoDelMes,
  valorDelStock,
} from "@/lib/resultados-del-mes/resultado";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Letra fina para todos los números de la pantalla (Sora, una de las fuentes de Apariencia). */
const SORA = { fontFamily: "var(--fonte-sora), ui-sans-serif, system-ui, sans-serif" };

export const metadata: Metadata = { title: "Resultados" };

/**
 * Resultados del mes (HU14 de Noventa Camisetas): ventas, costo de lo vendido,
 * ganancia bruta, otros gastos y resultado (R17); ganancia por producto (R18);
 * y el stock de hoy al costo. Solo Gerente y Administrador: el menú la esconde
 * para los demás, y esta página vuelve a exigir el rol.
 */
export default async function ResultadosPage({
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

  const mes = mesDeLaUrl((await searchParams).mes);
  const supabase = await createClient();
  const [datos, moneda] = await Promise.all([
    leerDatosDelMes(supabase, activeOrg.orgId, mes),
    moedaDaOrganizacao(supabase, activeOrg.orgId),
  ]);

  const resultado = resultadoDelMes(datos.ventas, datos.gastosCents);
  const porProducto = gananciaPorProducto(datos.ventas);
  const stock = valorDelStock(datos.productos);

  const nombres = new Map(datos.productos.map((p) => [p.productoId, p.nombre]));
  const nombre = (id: string) => nombres.get(id) ?? "Producto";
  const plata = (cents: number) => formatCents(cents, moneda);
  const restar = (cents: number) => `− ${plata(cents)}`;

  const nombreDelMes = new Intl.DateTimeFormat("es-AR", { month: "long", timeZone: "UTC" }).format(
    new Date(`${mes}-01T12:00:00Z`),
  );
  const esPerdida = resultado.resultadoCents < 0;
  const etiqueta = esPerdida ? "Pérdida" : "Ganancia";
  const montoDelResultado = esPerdida
    ? restar(-resultado.resultadoCents)
    : plata(resultado.resultadoCents);
  const colorDelResultado = esPerdida ? "text-warning" : "";

  return (
    <div className="flex min-h-0 max-w-4xl flex-1 flex-col gap-7">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">Resultados</h1>
          <p className="text-sm text-text-muted">
            Cuánto vendiste, cuánto ganaste y cuánto gastaste en el mes.
          </p>
        </div>
        <form method="get" className="flex items-end gap-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="mes" className="text-xs text-text-muted">
              Mes
            </label>
            <input
              id="mes"
              name="mes"
              type="month"
              defaultValue={mes}
              required
              className="min-h-11 rounded-md border border-border bg-surface-elevated px-3 text-sm text-text"
            />
          </div>
          <Button type="submit" className="min-h-11">
            Ver
          </Button>
        </form>
      </header>

      <section aria-labelledby="resumen" className="grid gap-4 md:grid-cols-2">
        <div
          className="relative flex flex-col justify-between gap-6 overflow-hidden rounded-xl border border-border bg-surface-elevated p-7"
          style={SORA}
        >
          <div
            aria-hidden
            className="pointer-events-none absolute -top-24 -right-24 size-64 rounded-full opacity-[0.07] blur-3xl"
            style={{ background: "currentColor" }}
          />
          <h2
            id="resumen"
            className={`text-sm font-light tracking-wide ${colorDelResultado || "text-text-muted"}`}
          >
            {etiqueta} de {nombreDelMes}
          </h2>
          <MontoGrande texto={montoDelResultado} color={colorDelResultado} />
          <p className="text-sm font-light text-text-muted">
            {esPerdida
              ? "Los otros gastos del mes superaron la ganancia bruta."
              : "Ventas menos el costo de lo vendido y los otros gastos del mes."}
          </p>
        </div>
        <dl className="flex flex-col rounded-md border border-border px-6 py-2 text-sm">
          <Linea nombre="Ventas" monto={plata(resultado.ventasCents)} />
          <Linea nombre="Costo de lo vendido" monto={restar(resultado.costoCents)} />
          <Linea nombre="Ganancia bruta" monto={plata(resultado.gananciaBrutaCents)} destacada />
          <Linea nombre="Otros gastos" monto={restar(resultado.gastosCents)} />
          <div className={`flex justify-between py-3 font-bold ${colorDelResultado}`}>
            <dt>{etiqueta}</dt>
            <dd className="font-medium tabular-nums" style={SORA}>
              {montoDelResultado}
            </dd>
          </div>
        </dl>
      </section>

      {resultado.ventasSinCosto > 0 ? (
        <p className="-mt-3 text-xs text-text-muted">
          {resultado.ventasSinCosto === 1
            ? "1 venta de este mes no tiene costo cargado"
            : `${resultado.ventasSinCosto} ventas de este mes no tienen costo cargado`}{" "}
          ({resultado.productosSinCosto.map(nombre).join(", ")}): se cuenta con costo $ 0.
        </p>
      ) : null}

      <section aria-labelledby="por-producto" className="flex flex-col gap-3">
        <div>
          <h2 id="por-producto" className="text-base font-semibold">
            Por producto
          </h2>
          <p className="text-sm text-text-muted">De mayor a menor ganancia.</p>
        </div>
        {porProducto.length === 0 ? (
          <p className="rounded-md border border-border p-3 text-sm text-text-muted">
            No hay ventas en el mes.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full min-w-[520px] text-sm">
              <thead className="text-xs text-text-muted">
                <tr className="border-b border-border">
                  <th scope="col" className="px-4 py-3 text-left font-normal">
                    Producto
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-normal">
                    Unidades
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-normal">
                    Ventas
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-normal">
                    Ganancia
                  </th>
                </tr>
              </thead>
              <tbody>
                {porProducto.map((fila) => (
                  <tr key={fila.productoId} className="border-b border-border/60 last:border-b-0">
                    <th scope="row" className="px-4 py-3 text-left font-normal">
                      {nombre(fila.productoId)}
                    </th>
                    <td className="px-4 py-3 text-right font-light tabular-nums" style={SORA}>
                      {fila.unidades}
                    </td>
                    <td className="px-4 py-3 text-right font-light tabular-nums" style={SORA}>
                      {plata(fila.ventasCents)}
                    </td>
                    <td className="px-4 py-3 text-right font-medium tabular-nums" style={SORA}>
                      {plata(fila.gananciaCents)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="stock" className="flex flex-col gap-3">
        <div>
          <h2 id="stock" className="text-base font-semibold">
            Stock disponible hoy
          </h2>
          <p className="text-sm text-text-muted">
            Las camisetas que tenés ahora y lo que te costaron. No cuenta los productos que no
            controlan stock.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div className="flex flex-col gap-1.5 rounded-md border border-border px-5 py-4">
            <span className="text-xs text-text-muted">Unidades</span>
            <span className="text-3xl font-extralight tabular-nums" style={SORA}>
              {stock.unidades}
            </span>
          </div>
          <div className="flex flex-col gap-1.5 rounded-md border border-border px-5 py-4">
            <span className="text-xs text-text-muted">Lo que te costó</span>
            <span className="text-3xl font-extralight tabular-nums" style={SORA}>
              {plata(stock.valorCents)}
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}

function Linea({
  nombre,
  monto,
  destacada = false,
}: {
  nombre: string;
  monto: string;
  destacada?: boolean;
}) {
  return (
    <div
      className={`flex justify-between border-b border-border py-3 ${destacada ? "font-semibold" : ""}`}
    >
      <dt className={destacada ? "" : "text-text-muted"}>{nombre}</dt>
      <dd className={`tabular-nums ${destacada ? "font-medium" : "font-light"}`} style={SORA}>
        {monto}
      </dd>
    </div>
  );
}

/**
 * El monto del resultado en letra fina y grande: el signo y la moneda chicos,
 * los centavos apagados, para que se lea primero la parte entera.
 */
function MontoGrande({ texto, color }: { texto: string; color: string }) {
  const partes = /^(.*?)([\d.]+)(,\d+)?$/.exec(texto);
  if (!partes) return <p className={`text-5xl font-extralight tabular-nums ${color}`}>{texto}</p>;
  const [, antes, entero, centavos] = partes;
  return (
    <p
      className={`flex flex-wrap items-baseline gap-x-2 gap-y-1 leading-none tabular-nums ${color}`}
    >
      <span className="text-2xl font-light whitespace-nowrap opacity-70">{antes.trim()}</span>
      <span className="whitespace-nowrap">
        <span className="text-4xl font-extralight tracking-tight lg:text-5xl 2xl:text-6xl">
          {entero}
        </span>
        {centavos ? (
          <span className="ml-1 text-2xl font-extralight opacity-60">{centavos}</span>
        ) : null}
      </span>
    </p>
  );
}
