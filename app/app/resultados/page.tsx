import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { moedaDaOrganizacao } from "@/lib/catalogo/moeda-da-org";
import { formatCents } from "@/lib/money";
import { leerDatosDelMes, mesDeLaUrl } from "@/lib/resultados-del-mes/datos-del-mes";
import { anioDeLaUrl } from "@/lib/resultados-del-mes/resultado-del-anio";
import {
  gananciaPorProducto,
  resultadoDelMes,
  stockSinCosto,
  valorDelStock,
} from "@/lib/resultados-del-mes/resultado";
import { createClient } from "@/lib/supabase/server";

import { PanelDelAnio } from "./_anio";
import {
  AvisoSinCosto,
  BotonDeMovimientos,
  CLASE_DEL_CAMPO,
  Encabezado,
  MontoGrande,
  SORA,
} from "./_partes";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Resultados" };

/**
 * Resultados del mes (HU14 de Noventa Camisetas): ventas, costo de lo vendido,
 * ganancia bruta, otros gastos y resultado (R17); ganancia por producto (R18);
 * y el stock de hoy al costo. Con `?anio=AAAA` muestra el panel del año. Solo Gerente y Administrador: el menú la esconde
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

  const { mes: mesPedido, anio } = await searchParams;
  const supabase = await createClient();
  if (anio !== undefined) {
    return <PanelDelAnio supabase={supabase} orgId={activeOrg.orgId} anio={anioDeLaUrl(anio)} />;
  }

  const mes = mesDeLaUrl(mesPedido);
  const [datos, moneda] = await Promise.all([
    leerDatosDelMes(supabase, activeOrg.orgId, mes),
    moedaDaOrganizacao(supabase, activeOrg.orgId),
  ]);

  const resultado = resultadoDelMes(datos.ventas, datos.gastosCents, datos.ingresosCents);
  const porProducto = gananciaPorProducto(datos.ventas);
  const stock = valorDelStock(datos.productos);
  const sinCosto = stockSinCosto(datos.productos);

  const nombres = new Map(datos.productos.map((p) => [p.productoId, p.nombre]));
  const nombre = (id: string) => nombres.get(id) ?? "Producto";
  const plata = (cents: number) => formatCents(cents, moneda);
  const restar = (cents: number) => `− ${plata(cents)}`;
  const sumar = (cents: number) => `+ ${plata(cents)}`;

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
      <Encabezado
        vista="mes"
        mes={mes}
        descripcion="Cuánto vendiste, cuánto ganaste y cuánto gastaste en el mes."
      >
        <label htmlFor="mes" className="text-xs text-text-muted">
          Mes
        </label>
        <input
          key={mes}
          id="mes"
          name="mes"
          type="month"
          defaultValue={mes}
          required
          className={CLASE_DEL_CAMPO}
        />
      </Encabezado>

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
              ? "Los otros gastos del mes superaron la ganancia bruta y los otros ingresos."
              : "Ventas menos el costo de lo vendido, más los otros ingresos y menos los otros gastos del mes."}
          </p>
        </div>
        <dl className="flex flex-col rounded-md border border-border px-6 py-2 text-sm">
          <Linea nombre="Ventas" monto={plata(resultado.ventasCents)} />
          <Linea nombre="Costo de lo vendido" monto={restar(resultado.costoCents)} />
          <Linea nombre="Ganancia bruta" monto={plata(resultado.gananciaBrutaCents)} destacada />
          {/* Lo cargado a mano en Facturación (noventacamisetas#54). */}
          <Linea nombre="Otros ingresos" monto={sumar(resultado.ingresosCents)} />
          <Linea nombre="Otros gastos" monto={restar(resultado.gastosCents)} />
          <div className={`flex justify-between py-3 font-bold ${colorDelResultado}`}>
            <dt>{etiqueta}</dt>
            <dd className="font-medium tabular-nums" style={SORA}>
              {montoDelResultado}
            </dd>
          </div>
        </dl>
      </section>

      <AvisoSinCosto
        ventas={resultado.ventasSinCosto}
        productos={resultado.productosSinCosto.map(nombre)}
        periodo="este mes"
      />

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

      <BotonDeMovimientos
        href={`/app/resultados/movimientos?mes=${mes}`}
        texto={`Ver los movimientos de ${nombreDelMes}`}
      />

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
        {sinCosto.unidades > 0 ? (
          <p className="text-sm text-warning">
            Falta cargar el costo de{" "}
            {sinCosto.unidades === 1 ? "1 unidad" : `${sinCosto.unidades} unidades`} (
            {sinCosto.productos.map((p) => p.nombre).join(", ")}): por ahora cuentan como $ 0.{" "}
            <Link href="/app/products" className="underline underline-offset-2">
              Cargalo en Productos
            </Link>
            .
          </p>
        ) : null}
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
