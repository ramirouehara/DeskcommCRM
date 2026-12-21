import type { SupabaseClient } from "@supabase/supabase-js";
import Link from "next/link";

import { moedaDaOrganizacao } from "@/lib/catalogo/moeda-da-org";
import { formatCents } from "@/lib/money";
import { leerDatosDelAnio, leerPrimerAnio } from "@/lib/resultados-del-mes/datos-del-mes";
import {
  aniosParaElegir,
  mesesDelAnio,
  resultadoDelAnio,
} from "@/lib/resultados-del-mes/resultado-del-anio";

import {
  AvisoSinCosto,
  BotonDeMovimientos,
  CLASE_DEL_CAMPO,
  Encabezado,
  MontoGrande,
  SORA,
} from "./_partes";

/**
 * El año (issue #45 de Noventa Camisetas): ganancia y ventas en total, y una
 * fila por mes que lleva a su detalle. El rol ya lo exigió la página.
 */
export async function PanelDelAnio({
  supabase,
  orgId,
  anio,
}: {
  supabase: SupabaseClient;
  orgId: string;
  anio: string;
}) {
  const meses = mesesDelAnio(anio);
  const [datos, primerAnio, moneda] = await Promise.all([
    leerDatosDelAnio(supabase, orgId, meses),
    leerPrimerAnio(supabase, orgId),
    moedaDaOrganizacao(supabase, orgId),
  ]);
  const resultado = resultadoDelAnio(datos.meses);
  const nombres = new Map(datos.productos.map((p) => [p.productoId, p.nombre]));

  const plata = (cents: number) =>
    cents < 0 ? `− ${formatCents(-cents, moneda)}` : formatCents(cents, moneda);
  const esPerdida = resultado.resultadoCents < 0;

  return (
    <div className="flex min-h-0 max-w-4xl flex-1 flex-col gap-7">
      <Encabezado
        vista="anio"
        mes={meses[0] ?? `${anio}-12`}
        descripcion="Cuánto ganaste y cuánto vendiste en el año."
      >
        <label htmlFor="anio" className="text-xs text-text-muted">
          Año
        </label>
        <select
          key={anio}
          id="anio"
          name="anio"
          defaultValue={anio}
          className={`${CLASE_DEL_CAMPO} min-w-28`}
        >
          {aniosParaElegir(primerAnio, anio).map((a) => (
            <option key={a}>{a}</option>
          ))}
        </select>
      </Encabezado>

      <section aria-label={`Total de ${anio}`} className="grid gap-4 md:grid-cols-2">
        <Cartel
          titulo={`${esPerdida ? "Pérdida" : "Ganancia"} de ${anio}`}
          monto={plata(resultado.resultadoCents)}
          aclaracion="Lo que vendiste, menos lo que te costó, más los otros ingresos y menos los otros gastos."
          color={esPerdida ? "text-warning" : ""}
        />
        <Cartel
          titulo={`Ventas de ${anio}`}
          monto={plata(resultado.ventasCents)}
          aclaracion="Todo lo que vendiste en el año, sin contar los gastos."
        />
      </section>

      <AvisoSinCosto
        ventas={resultado.ventasSinCosto}
        productos={resultado.productosSinCosto.map((id) => nombres.get(id) ?? "Producto")}
        periodo="este año"
      />

      <section aria-labelledby="por-mes" className="flex flex-col gap-3">
        <div>
          <h2 id="por-mes" className="text-base font-semibold">
            Mes por mes
          </h2>
          <p className="text-sm text-text-muted">Tocá un mes para ver su detalle.</p>
        </div>
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full text-sm">
            <thead className="text-xs text-text-muted">
              <tr className="border-b border-border align-top">
                <th scope="col" className="px-2 py-3 text-left font-normal sm:px-4">
                  Mes
                </th>
                <Columna nombre="Ventas" aclaracion="Todo lo vendido, sin contar los gastos" />
                <Columna nombre="Ganancia" aclaracion="Ya descontados el costo y los gastos" />
              </tr>
            </thead>
            <tbody>
              {resultado.meses.map((m) => {
                const vacio = m.ventasCents === 0 && m.resultadoCents === 0;
                const perdida = m.resultadoCents < 0;
                return (
                  <tr
                    key={m.mes}
                    className={`border-b border-border/60 last:border-b-0 ${vacio ? "text-text-muted" : ""}`}
                  >
                    <th scope="row" className="text-left font-normal">
                      <Link
                        href={`/app/resultados?mes=${m.mes}`}
                        className="flex min-h-11 items-center gap-2 px-2 hover:text-accent sm:px-4"
                      >
                        {nombreDelMes(m.mes)}
                        <span aria-hidden className="text-text-muted">
                          ›
                        </span>
                      </Link>
                    </th>
                    <td
                      className="px-2 py-3 text-right font-light tabular-nums sm:px-4"
                      style={SORA}
                    >
                      {plata(m.ventasCents)}
                    </td>
                    <td
                      className={`px-2 py-3 text-right tabular-nums sm:px-4 ${vacio ? "font-light" : "font-medium"} ${perdida ? "text-warning" : ""}`}
                      style={SORA}
                    >
                      {perdida ? (
                        <span className="block text-xs font-normal sm:mr-2 sm:inline">Pérdida</span>
                      ) : null}
                      <span className="whitespace-nowrap">{plata(m.resultadoCents)}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <BotonDeMovimientos
        href={`/app/resultados/movimientos?mes=${meses[0] ?? `${anio}-12`}&ver=anio`}
        texto={`Ver los movimientos de ${anio}`}
      />
    </div>
  );
}

function nombreDelMes(mes: string): string {
  const nombre = new Intl.DateTimeFormat("es-AR", { month: "long", timeZone: "UTC" }).format(
    new Date(`${mes}-01T12:00:00Z`),
  );
  return nombre.charAt(0).toUpperCase() + nombre.slice(1);
}

function Columna({ nombre, aclaracion }: { nombre: string; aclaracion: string }) {
  return (
    <th scope="col" className="px-2 py-3 text-right font-normal sm:px-4">
      <span className="block text-sm font-semibold text-text">{nombre}</span>
      <span className="max-sm:sr-only">{aclaracion}</span>
    </th>
  );
}

function Cartel({
  titulo,
  monto,
  aclaracion,
  color = "",
}: {
  titulo: string;
  monto: string;
  aclaracion: string;
  color?: string;
}) {
  return (
    <div
      className="flex flex-col gap-5 rounded-xl border border-border bg-surface-elevated p-7"
      style={SORA}
    >
      <h2 className={`text-sm font-light tracking-wide ${color || "text-text-muted"}`}>{titulo}</h2>
      <MontoGrande texto={monto} color={color} />
      <p className="text-sm font-light text-text-muted">{aclaracion}</p>
    </div>
  );
}
