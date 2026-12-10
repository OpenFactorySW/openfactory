/**
 * Traducciones de la administración y el Launchpad.
 *
 * El texto fuente está en español y es la clave: t('Guardar'). Cada idioma tiene su archivo en
 * src/locales/<código>.ts con un objeto { 'texto en español': 'traducción' }. Lo que falte en un
 * archivo se muestra en español. Para agregar un idioma: copia locales/en.ts, tradúcelo y súmalo a LANGUAGES.
 *
 * Los parámetros van como {0}, {1}…: t('Caché de {0} vaciada', nombre).
 */

export interface Language { code: string; name: string; antd: string }

/** Idiomas disponibles, con su nombre nativo y el locale de Ant Design. */
export const LANGUAGES: Language[] = [
  { code: 'en', name: 'English', antd: 'en_US' },
  { code: 'es', name: 'Español', antd: 'es_ES' },
  { code: 'pt-BR', name: 'Português (Brasil)', antd: 'pt_BR' },
  { code: 'fr', name: 'Français', antd: 'fr_FR' },
  { code: 'de', name: 'Deutsch', antd: 'de_DE' },
  { code: 'zh-CN', name: '简体中文', antd: 'zh_CN' },
  { code: 'ja', name: '日本語', antd: 'ja_JP' },
];

export const DEFAULT_LANGUAGE = 'en';

type Dict = Record<string, string>;

const LOADERS: Record<string, () => Promise<{ default: Dict }>> = {
  en: () => import('./locales/en'),
  es: () => Promise.resolve({ default: {} }),
  'pt-BR': () => import('./locales/pt-BR'),
  fr: () => import('./locales/fr'),
  de: () => import('./locales/de'),
  'zh-CN': () => import('./locales/zh-CN'),
  ja: () => import('./locales/ja'),
};

let current = DEFAULT_LANGUAGE;
let dict: Dict = {};

export function currentLanguage(): string { return current; }

/** Traduce un texto fuente (en español) al idioma activo. */
export function t(text: string, ...args: unknown[]): string {
  const s = dict[text] ?? text;
  return args.length ? s.replace(/\{(\d+)\}/g, (m, i) => (Number(i) < args.length ? String(args[Number(i)] ?? '') : m)) : s;
}

/** Carga el diccionario de un idioma (o el predeterminado si no existe). */
export async function loadLanguage(code: string): Promise<void> {
  const lang = LOADERS[code] ? code : DEFAULT_LANGUAGE;
  dict = (await LOADERS[lang]()).default;
  current = lang;
  document.documentElement.lang = lang;
}

/** Idioma de la instancia, guardado en el servidor (Configuración → Idioma). Público, lo usa también el Launchpad. */
export async function fetchInstanceLanguage(): Promise<string> {
  try {
    const r = await fetch('/openfactory/settings', { headers: { Accept: 'application/json' } });
    if (r.ok) {
      const s = (await r.json()) as { locale?: string };
      if (s.locale && LOADERS[s.locale]) return s.locale;
    }
  } catch { /* sin servidor: idioma predeterminado */ }
  return DEFAULT_LANGUAGE;
}

/** Locale de Ant Design (fechas, paginación, textos de los componentes) del idioma activo. */
export async function antdLocale(): Promise<unknown> {
  const name = LANGUAGES.find((l) => l.code === current)?.antd ?? 'en_US';
  const mods: Record<string, () => Promise<{ default: unknown }>> = {
    en_US: () => import('antd/locale/en_US'),
    es_ES: () => import('antd/locale/es_ES'),
    pt_BR: () => import('antd/locale/pt_BR'),
    fr_FR: () => import('antd/locale/fr_FR'),
    de_DE: () => import('antd/locale/de_DE'),
    zh_CN: () => import('antd/locale/zh_CN'),
    ja_JP: () => import('antd/locale/ja_JP'),
  };
  return (await mods[name]()).default;
}
