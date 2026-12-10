import { BadRequestException, BaseRestResource, ServiceResponse, type Row } from '@openfactory/core';
import { SYSTEM_RESOURCES, SystemResource, appModel, generateApiKey } from '@openfactory/system';
import { getFileService } from '@openfactory/file';
import { importCsv } from './csv-import.ts';
import { Exporter } from './exporter.ts';
import { Importer } from './importer.ts';
import { Package, extension } from './pkg.ts';
import { exportAppPackage, importAppPackage, PACKAGER_EXTENSION } from './packager.ts';

abstract class InputResource extends BaseRestResource {
  /** input() de Laravel: el cuerpo y luego la query. */
  protected input(name: string): unknown {
    const p = this.request.payload;
    if (p && typeof p === 'object' && !Array.isArray(p) && name in (p as Row)) return (p as Row)[name];
    return this.request.params[name];
  }
}

/** system/package (Package de df-system): manifiesto, exportación e importación de paquetes. */
export class PackageResource extends InputResource {
  protected async handleGET(): Promise<unknown> {
    const pkg = await Package.fromManifest(this.ctx, {});
    return new Exporter(this.ctx, pkg).getManifestOnly(this.request.paramBool('system_only'), this.request.paramBool('full_tree'));
  }

  protected async handlePOST(): Promise<unknown> {
    const uploaded = this.request.getFiles('files')?.[0];
    const url = uploaded ? undefined : this.input('import_url') as string | undefined;
    if (uploaded || url) {
      const name = uploaded ? uploaded.name : String(url);
      if (extension(name) === PACKAGER_EXTENSION) {
        return importAppPackage(this.ctx, uploaded ? { name: uploaded.name, data: uploaded.data } : String(url));
      }
      const password = (this.input('password') as string | undefined) ?? null;
      const overwrite = this.request.paramBool('overwrite');
      const pkg = await Package.fromFile(this.ctx, uploaded ? { name: uploaded.name, type: uploaded.type, data: uploaded.data } : String(url), password);
      // OpenFactory: keep_ids conserva los ids del paquete; id_conflict=abort|overwrite|renumber decide qué hacer si un id está ocupado.
      const keepIds = this.request.paramBool('keep_ids');
      const mode = String(this.request.param('id_conflict') ?? 'abort');
      const onIdConflict = mode === 'renumber' || mode === 'overwrite' ? mode : 'abort';
      const importer = new Importer(this.ctx, pkg, { overwrite, keepIds, onIdConflict });
      const imported = await importer.import();
      const log = importer.getLog();
      return new ServiceResponse({ success: imported, log: Object.keys(log).length ? log : [] }, imported ? 201 : 200);
    }
    const manifest = this.getPayload<Row>();
    const pkg = await Package.fromManifest(this.ctx, manifest && typeof manifest === 'object' ? manifest : {});
    const exporter = new Exporter(this.ctx, pkg);
    const path = await exporter.export();
    return { success: true, path, is_public: await exporter.isPublic() };
  }
}

/** system/import (Import de df-system): importa un CSV a una tabla nueva. */
export class ImportResource extends InputResource {
  protected async handleGET(): Promise<unknown> { return false; }

  protected async handlePOST(): Promise<unknown> {
    const f = this.request.getFiles('file')?.[0] ?? this.request.getFiles('files')?.[0];
    const service = String(this.input('service') ?? 'db');
    const resource = this.input('resource') as string | undefined;
    const url = f ? undefined : this.input('import_url') as string | undefined;
    if (!f && !url) {
      throw new BadRequestException('No import file supplied. Please upload a file or provide an URL of a file to import. Supported file type(s) is/are csv.');
    }
    const table = await importCsv(this.ctx, f ? { name: f.name, data: f.data } : String(url), service, resource || undefined);
    const origin = this.ctx.baseUrl ? new URL(this.ctx.baseUrl).origin : '';
    return { resource: `${origin}/api/v2/${service}/_table/${table}` };
  }
}

/**
 * system/app (App de df-system): además del CRUD, exporta (?pkg=true) e importa (.dfpkg) paquetes
 * de app, regenera la API key (?regenerate=true) y borra los archivos de la app (?delete_storage=true).
 */
export class AppResource extends SystemResource {
  readonly model = appModel;

  private input(name: string): unknown {
    const p = this.request.payload;
    if (p && typeof p === 'object' && !Array.isArray(p) && name in (p as Row)) return (p as Row)[name];
    return this.request.params[name];
  }

  protected async handleGET(): Promise<unknown> {
    if (this.id && this.request.paramBool('pkg')) {
      const schemaString = this.request.param('schema');
      let schemas: Row = {};
      if (schemaString) { try { schemas = JSON.parse(schemaString) as Row; } catch { schemas = {}; } }
      const serviceString = this.request.param('service');
      const services = serviceString ? serviceString.split(',') : [];
      return exportAppPackage(this.ctx, this.id, services, schemas ?? {}, this.request.paramBool('include_files'));
    }
    return super.handleGET();
  }

  protected async handlePATCH(): Promise<unknown> {
    if (this.id && this.request.paramBool('regenerate')) {
      // DreamFactory 2.14 regenera por error la primera app (find()->first()); aquí se usa la app pedida.
      const app = (await this.ctx.db('app').where('id', Number(this.id)).first()) as Row | undefined;
      if (app) await this.ctx.db('app').where('id', app.id as number).update({ api_key: generateApiKey(String(app.name)) });
    }
    return super.handlePATCH();
  }

  protected async handlePOST(): Promise<unknown> {
    const uploaded = this.request.getFiles('file')?.[0];
    const p = this.request.payload;
    const importUrl = p && typeof p === 'object' && !Array.isArray(p) ? (p as Row).import_url : undefined;
    const ssId = this.input('storage_service_id');
    const container = this.input('storage_container');
    if (uploaded) return importAppPackage(this.ctx, { name: uploaded.name, data: uploaded.data }, ssId, container);
    if (importUrl) return importAppPackage(this.ctx, String(importUrl), ssId, container);
    return super.handlePOST();
  }

  protected async handleDELETE(): Promise<unknown> {
    const deleteStorage = this.request.paramBool('delete_storage');
    if (deleteStorage) {
      let fields = this.request.param('fields');
      if (!fields) fields = 'id,storage_service_id,storage_container';
      else if (fields !== '*') {
        const list = fields.split(',');
        for (const f of ['id', 'storage_service_id', 'storage_container']) if (!list.includes(f)) list.push(f);
        fields = list.join(',');
      }
      this.request.params.fields = fields;
    }
    const result = await super.handleDELETE();
    if (deleteStorage) {
      const content = result instanceof ServiceResponse ? result.content : result;
      const list = content && typeof content === 'object' && 'resource' in (content as Row) ? (content as Row).resource : content;
      for (const a of (Array.isArray(list) ? list : [list]) as Row[]) {
        if (!a || !a.storage_service_id || !a.storage_container) continue;
        if (await this.ctx.db('app').where('id', Number(a.id)).first()) continue;
        const fs = await getFileService(this.ctx, Number(a.storage_service_id));
        try {
          const folder = String(a.storage_container).replace(/\/*$/, '/');
          if (await fs.driver.folderExists(fs.container, folder)) await fs.driver.deleteFolder(fs.container, folder, true, false);
        } finally { await fs.driver.close?.().catch(() => undefined); }
      }
    }
    return result;
  }
}

/** Reemplaza los recursos app, import y package del servicio system. */
export function registerPackages(): void {
  for (const e of SYSTEM_RESOURCES) {
    if (e.name === 'package') e.factory = PackageResource as never;
    if (e.name === 'import') e.factory = ImportResource as never;
    if (e.name === 'app') e.factory = AppResource as never;
  }
}
