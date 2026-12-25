import type { Row } from './api';
import { t } from './i18n';

/** Por qué no se puede usar un lenguaje de scripts, en el idioma de la administración (el servidor lo dice en inglés). */
export function scriptError(r: Row): string {
  switch (r.error_code) {
    case 'bad_path': return t('No existe "{0}". Revisa la ruta en {1}.', r.command, r.env);
    case 'not_found': return t('No se encontró "{0}" en el PATH ni en las carpetas comunes. Instálalo o indica la ruta con {1}.', r.command, r.env);
    case 'no_toolchain': return t('rustup está instalado pero no tiene un toolchain por defecto. Ejecuta: {0}', 'rustup default stable');
    default: return r.error ?? t('no disponible');
  }
}
