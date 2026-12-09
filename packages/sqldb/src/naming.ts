/** labelize() de DreamFactory: "first_name" -> "First Name", "contactInfo" -> "Contact Info". */
export function labelize(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[_\s.]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

const IRREGULAR: Record<string, string> = { person: 'people', man: 'men', woman: 'women', child: 'children', mouse: 'mice', foot: 'feet', tooth: 'teeth', goose: 'geese' };
const UNCOUNTABLE = new Set(['equipment', 'information', 'rice', 'money', 'species', 'series', 'fish', 'sheep', 'data', 'news']);

function pluralWord(w: string): string {
  const lower = w.toLowerCase();
  if (UNCOUNTABLE.has(lower)) return w;
  if (IRREGULAR[lower]) {
    const p = IRREGULAR[lower];
    return w[0] === w[0].toUpperCase() ? p[0].toUpperCase() + p.slice(1) : p;
  }
  if (/[^aeiou]y$/i.test(w)) return w.slice(0, -1) + 'ies';
  if (/(s|x|z|ch|sh)$/i.test(w)) return w + 'es';
  if (/(her|potat|tomat|ech|torped|vet)o$/i.test(w)) return w + 'es';
  return w + 's';
}

/** Plural del último término, como Inflector::pluralize sobre la etiqueta. */
export function pluralize(label: string): string {
  const parts = label.split(' ');
  parts[parts.length - 1] = pluralWord(parts[parts.length - 1]);
  return parts.join(' ');
}
