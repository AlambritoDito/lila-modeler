/**
 * The line of one series of a KPI (#969, RM-05 § 6.3): its values placed by date and joined in order,
 * and the target. Data in, SVG out; which values go on it is `kpiSeries`'s. A gap is only the line
 * going on to the next date: nothing is made up between two values, and none is drawn as 0.
 */
import { useId } from 'react';
import { useAncho } from './GraficasSvg';
import { useStrings } from './i18n';

/** A value as stored, to the 12 digits its status is judged on. */
export const numero = (value: number): string => String(Number(value.toPrecision(12)));

interface Props {
  /** Oldest first. */
  readonly points: readonly { readonly date: string; readonly value: number }[];
  readonly target?: number | undefined;
  readonly unit?: string | undefined;
  readonly titulo: string;
  /** Fixed width; without it the line follows its container. */
  readonly ancho?: number | undefined;
}

const ALTO = 180;
const ARRIBA = 28;
const DERECHA = 8;
const CAR = 7;

/** The 12 digits a value is shown and judged with. */
const redondo = (v: number): number => Number(v.toPrecision(12));

/** Round ticks holding `lo`..`hi`, or `null` when to 12 digits there is no room between them. */
function redondas(lo: number, hi: number): number[] | null {
  [lo, hi] = [redondo(lo), redondo(hi)];
  // In halves, as `y` divides: the smallest numbers have none.
  if (!(lo / 2 < hi / 2)) return null;
  const crudo = hi / 4 - lo / 4;
  const potencia = 10 ** Math.floor(Math.log10(crudo));
  const paso = potencia * [1, 2, 5, 10].find((m) => m * potencia >= crudo)!;
  const desde = Math.floor(lo / paso) * paso;
  const cuantas = Math.round((Math.ceil(hi / paso) * paso - desde) / paso);
  // Values at the edge of what a number holds have no round step: their own ends then.
  if (!(cuantas >= 1 && cuantas <= 12)) return [lo, hi];
  const marcas = Array.from({ length: cuantas + 1 }, (_, i) => redondo(desde + i * paso));
  if (!marcas.every(Number.isFinite)) return [lo, hi];
  return new Set(marcas).size === marcas.length ? marcas : null;
}

/** The ticks of the axis; ends that round to the same get room above and below, as equal values. */
export function marcasY(lo: number, hi: number): number[] {
  const marcas = redondas(lo, hi);
  if (marcas !== null) return marcas;
  const centro = lo / 2 + hi / 2;
  const holgura = Math.abs(centro) * 0.1 || 1;
  const dentro = (v: number): number => Math.max(-Number.MAX_VALUE, Math.min(Number.MAX_VALUE, v));
  const [bajo, alto] = [dentro(centro - holgura), dentro(centro + holgura)];
  return redondas(bajo, alto) ?? [bajo, alto];
}

export function KpiLine({ points, target, unit, titulo, ancho }: Props): React.JSX.Element {
  const S = useStrings();
  const D = S.detalleKpi;
  const id = useId();
  const [ref, medido] = useAncho();
  const conUnidad = (v: number): string => (unit === undefined || unit === '' ? numero(v) : `${numero(v)} ${unit}`);

  let lo = target ?? Infinity;
  let hi = target ?? -Infinity;
  for (const p of points) { lo = Math.min(lo, p.value); hi = Math.max(hi, p.value); }
  const marcas = marcasY(lo, hi);
  const [bajo, alto] = [marcas[0]!, marcas[marcas.length - 1]!];

  const W = Math.max(200, ancho ?? medido);
  const x0 = Math.min(W / 3, Math.max(...marcas.map((m) => numero(m).length)) * CAR + 8);
  const base = ARRIBA + ALTO;
  const H = base + 24;
  const dia = (date: string): number => Date.parse(`${date}T00:00:00Z`);
  const primero = points[0]!;
  const ultimo = points[points.length - 1]!;
  const [t0, t1] = [dia(primero.date), dia(ultimo.date)];
  // Half the radius of a point at each end, so none is cut by the edge.
  const izquierda = x0 + 6;
  const x = (date: string): number => (t0 === t1 ? (izquierda + W - DERECHA) / 2 : izquierda + ((dia(date) - t0) / (t1 - t0)) * (W - DERECHA - izquierda));
  // Halves, so that the span of two huge values of opposite sign stays a number.
  const y = (v: number): number => base - ((v / 2 - bajo / 2) / (alto / 2 - bajo / 2)) * ALTO;
  const radio = points.length > 60 ? 2 : 4;

  return (
    <div ref={ref} className="grafica kpi-linea">
      <svg role="img" aria-labelledby={`${id}-t`} aria-describedby={`${id}-d`} width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
        <title id={`${id}-t`}>{titulo}</title>
        <desc id={`${id}-d`}>
          {D.descripcion(points.length, primero.date, conUnidad(ultimo.value), ultimo.date, target === undefined ? null : conUnidad(target))}
        </desc>
        {marcas.map((m) => (
          <g key={m}>
            <line className="kpi-reja" x1={x0} x2={W - DERECHA} y1={y(m)} y2={y(m)} />
            <text className="kpi-eje" x={x0 - 4} y={y(m) + 4} textAnchor="end">{numero(m)}</text>
          </g>
        ))}
        {target !== undefined && <g className="kpi-meta" data-meta={target}>
          {/* Dashed and named: told apart from the values without its colour. */}
          <line x1={x0} x2={W - DERECHA} y1={y(target)} y2={y(target)} />
          <line x1={x0} x2={x0 + 20} y1={12} y2={12} />
          <text x={x0 + 26} y={16}>{D.meta(conUnidad(target))}</text>
        </g>}
        {points.length > 1 && <polyline className="kpi-trazo" points={points.map((p) => `${x(p.date)},${y(p.value)}`).join(' ')} />}
        {points.map((p) => (
          <circle key={p.date} className="kpi-punto" cx={x(p.date)} cy={y(p.value)} r={radio} data-fecha={p.date} data-valor={p.value}>
            <title>{S.graficas.valor(p.date, conUnidad(p.value))}</title>
          </circle>
        ))}
        {t0 === t1
          ? <text className="kpi-eje" x={x(primero.date)} y={base + 16} textAnchor="middle">{primero.date}</text>
          : <>
            <text className="kpi-eje" x={x0} y={base + 16}>{primero.date}</text>
            <text className="kpi-eje" x={W - DERECHA} y={base + 16} textAnchor="end">{ultimo.date}</text>
          </>}
      </svg>
    </div>
  );
}
