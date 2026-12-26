/** Reads what people type for a figure. Ambiguous input ("1.234", "1,234") reports the other reading instead of hiding it. */
export interface ParsedNumber { value: number; alternative?: number }

const WORDS: [RegExp, number][] = [
  [/^(k|thousand|tsd\.?|tausend|mil)$/, 1e3],
  [/^(m|mn|mio\.?|mill?\.?|millions?|millionen)$/, 1e6],
  [/^(b|bn|bio\.?|billions?|mrd\.?|milliarden?|milliards?)$/, 1e9],
  [/^(t|tn|trn|trillions?|billionen)$/, 1e12],
];
const NOISE = /(us\$|usd|eur|dollars?|euros?|[$€£%°]|per\s?cent|prozent|people|persons?|inhabitants|einwohner|years?|jahre|tonnes?|tons|births?|km²|km2|sq\.?\s?km|met(?:er|re)s?|\/.*$|\bper\b.*$)/g;

export function parseNumber(input: string, opts: { decimals?: number; unit?: string } = {}): ParsedNumber | null {
  let s = input.trim().toLowerCase().replace(NOISE, ' ').trim();
  if (opts.unit && /^m\b/.test(opts.unit)) s = s.replace(/(\d)\s*m$/, '$1'); // "8848 m" is metres, not millions
  const m = /^([+-]?)\s*([\d.,'’_\s]*\d[\d.,'’_\s]*?)(e[+]?\d{1,2})?\s*([a-z.]*)$/.exec(s);
  if (!m) return null;
  const word = m[4]!, factor = word ? WORDS.find(([re]) => re.test(word))?.[1] : 1;
  if (!factor) return null;
  const read = readDigits(m[2]!, !!word, opts.decimals ?? 0);
  if (!read) return null;
  const k = (m[1] === '-' ? -1 : 1) * factor * (m[3] ? 10 ** Number(m[3].slice(1)) : 1);
  const tidy = (v: number) => Number((v * k).toPrecision(15));
  const value = tidy(read.value);
  if (!Number.isFinite(value)) return null;
  // "1.234 people" makes no sense, so a whole-number figure offers no fractional reading.
  return read.alternative === undefined || (!opts.decimals && !Number.isInteger(tidy(read.alternative))) ? { value } : { value, alternative: tidy(read.alternative) };
}

function readDigits(raw: string, scaled: boolean, decimals: number): ParsedNumber | null {
  let s = raw.trim();
  if (/[\s'’_]/.test(s)) {
    if (!/^\d{1,3}([\s'’_]\d{3})+([.,]\d+)?$/.test(s)) return null;
    s = s.replace(/[\s'’_]/g, '');
    if (/[.,]/.test(s)) return { value: Number(s.replace(',', '.')) };
  }
  const dots = s.split('.').length - 1, commas = s.split(',').length - 1;
  const num = (v: string) => (/^(\d+\.?\d*|\.\d+)$/.test(v) ? { value: Number(v) } : null);
  if (dots && commas) {
    const dec = s.lastIndexOf('.') > s.lastIndexOf(',') ? '.' : ',', group = dec === '.' ? ',' : '.';
    const [whole, frac, extra] = s.split(dec);
    if (extra !== undefined || !grouped(whole!, group)) return null;
    return num(`${whole!.replaceAll(group, '')}.${frac}`);
  }
  const sep = dots ? '.' : ',';
  if (dots + commas === 0) return num(s);
  if (dots + commas > 1) return grouped(s, sep) ? num(s.replaceAll(sep, '')) : null;
  const decimal = Number(s.replace(',', '.'));
  if (Number.isNaN(decimal)) return null;
  if (!/^[1-9]\d{0,2}[.,]\d{3}$/.test(s)) return { value: decimal };
  // One separator followed by exactly three digits reads both ways.
  const thousands = Number(s.replace(sep, ''));
  const asDecimal = sep === '.' ? scaled || decimals > 0 : false;
  return asDecimal ? { value: decimal, alternative: thousands } : { value: thousands, alternative: decimal };
}

const grouped = (s: string, sep: string) => {
  const g = s.split(sep);
  return g.length === 1 || (/^\d{1,3}$/.test(g[0]!) && /^\d{3}$/.test(g.at(-1)!) && g.slice(1, -1).every((x) => (sep === ',' ? /^\d{2,3}$/ : /^\d{3}$/).test(x)));
};

export const withUnit = (n: string, unit: string) => (/^(US)?\$$/.test(unit) ? `$${n}` : unit === '%' ? `${n}%` : unit ? `${n} ${unit}` : n);
