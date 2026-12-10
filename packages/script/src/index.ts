import type { Platform, Row } from '@openfactory/core';
import { onEventScriptValidate, onScriptTypeVersions } from '@openfactory/system';
import { scriptVersions } from './versions.ts';
import { ENGINES } from './runner.ts';
import { registerEventScripts } from './handler.ts';
import { SCRIPT_SERVICE_TYPES, purgeScriptCache, scriptServiceType } from './service.ts';

export * from './runner.ts';
export * from './handler.ts';
export * from './service.ts';
export * from './engines/common.ts';
export { compiledCacheRoot } from './engines/compiled.ts';

/** Compila un script de un motor compilado (Go, Rust) para avisar de los errores al guardarlo. */
export async function validateScript(type: string, content: string, config: Row = {}): Promise<void> {
  const engine = ENGINES[type];
  if (engine?.prepare) await engine.prepare(content, (config.command_path as string | undefined) || undefined);
}

/** Registra los servicios de script y la ejecución de scripts de eventos. Llamar después de registerSystem. */
export function registerScripting(platform: Platform): void {
  for (const t of SCRIPT_SERVICE_TYPES) platform.services.addType(scriptServiceType(t));
  platform.services.onPurge((name) => purgeScriptCache(name));
  registerEventScripts(platform);
  onEventScriptValidate(validateScript);
  onScriptTypeVersions(scriptVersions);
}
