import type { Readable } from 'node:stream';
import { BlobServiceClient, StorageSharedKeyCredential, type ContainerClient } from '@azure/storage-blob';
import { InternalServerErrorException, NotFoundException, type Row } from '@openfactory/core';
import { httpDate } from '../util.ts';
import type { BlobStore } from './remote.ts';
import type { FileStream } from './types.ts';

/** Almacén de Azure Blob Storage (AzureBlobFileSystem de df-azure, con el SDK oficial). */
export class AzureStore implements BlobStore {
  private service: BlobServiceClient;

  constructor(cfg: Row) {
    const account = String(cfg.account_name ?? '');
    const key = String(cfg.account_key ?? '');
    const protocol = String(cfg.protocol || 'https');
    // AZURE_STORAGE_ENDPOINT permite usar Azurite u otro endpoint compatible.
    const endpoint = (cfg.endpoint as string | undefined) || process.env.AZURE_STORAGE_ENDPOINT || `${protocol}://${account}.blob.core.windows.net`;
    try {
      this.service = new BlobServiceClient(endpoint, new StorageSharedKeyCredential(account, key));
    } catch (e) {
      throw new InternalServerErrorException(`Azure Blob Storage Exception: ${(e as Error).message}`);
    }
  }

  private cc(c: string): ContainerClient { return this.service.getContainerClient(c); }

  async containerExists(c: string): Promise<boolean> {
    try { return await this.cc(c).exists(); } catch { return false; }
  }

  async createContainer(c: string): Promise<void> {
    try { await this.cc(c).createIfNotExists(); } catch (e) {
      throw new InternalServerErrorException(`Failed to create container '${c}': ${(e as Error).message}`);
    }
  }

  async listBlobs(c: string, prefix: string, delimiter: string): Promise<Row[]> {
    const out: Row[] = [];
    const client = this.cc(c);
    if (delimiter) {
      for await (const item of client.listBlobsByHierarchy(delimiter, { prefix: prefix || undefined })) {
        if (item.kind === 'prefix') {
          if (item.name.toLowerCase() !== prefix.toLowerCase()) out.push({ name: item.name, content_type: null, content_length: 0, last_modified: null });
        } else if (item.name.toLowerCase() !== prefix.toLowerCase()) {
          out.push({
            name: item.name, content_type: item.properties.contentType ?? null, content_length: Number(item.properties.contentLength ?? 0),
            last_modified: item.properties.lastModified ? httpDate(item.properties.lastModified) : null,
          });
        }
      }
      // Un objeto "carpeta/" y su prefijo común aparecen una sola vez.
      const seen = new Set<string>();
      return out.filter((r) => (seen.has(String(r.name)) ? false : (seen.add(String(r.name)), true)));
    }
    for await (const item of client.listBlobsFlat({ prefix: prefix || undefined })) {
      if (item.name.toLowerCase() === prefix.toLowerCase()) continue;
      out.push({
        name: item.name, content_type: item.properties.contentType ?? null, content_length: Number(item.properties.contentLength ?? 0),
        last_modified: item.properties.lastModified ? httpDate(item.properties.lastModified) : null,
      });
    }
    return out;
  }

  async blobExists(c: string, name: string): Promise<boolean> {
    try { return await this.cc(c).getBlobClient(name).exists(); } catch { return false; }
  }

  async getBlobProperties(c: string, name: string): Promise<Row> {
    try {
      const p = await this.cc(c).getBlobClient(name).getProperties();
      return { name, content_type: p.contentType ?? null, content_length: Number(p.contentLength ?? 0), last_modified: p.lastModified ? httpDate(p.lastModified) : null };
    } catch (e) {
      throw new InternalServerErrorException(`Failed to list blob metadata: ${(e as Error).message}`);
    }
  }

  async getBlobData(c: string, name: string): Promise<Buffer> {
    try { return await this.cc(c).getBlobClient(name).downloadToBuffer(); } catch (e) {
      throw new InternalServerErrorException(`Failed to retrieve blob "${name}": ${(e as Error).message}`);
    }
  }

  async putBlobData(c: string, name: string, data: Buffer, type?: string): Promise<void> {
    try {
      await this.cc(c).getBlockBlobClient(name).uploadData(data, { blobHTTPHeaders: type ? { blobContentType: type } : undefined });
    } catch (e) {
      throw new InternalServerErrorException(`Failed to create blob "${name}": ${(e as Error).message}`);
    }
  }

  async copyBlob(c: string, name: string, srcC: string, srcName: string): Promise<void> {
    try {
      const src = this.cc(srcC).getBlobClient(srcName);
      const poller = await this.cc(c).getBlobClient(name).beginCopyFromURL(src.url);
      await poller.pollUntilDone();
    } catch (e) {
      throw new InternalServerErrorException(`Failed to copy blob "${name}": ${(e as Error).message}`);
    }
  }

  async deleteBlob(c: string, name: string, noCheck = false): Promise<void> {
    if (!noCheck && !(await this.blobExists(c, name))) throw new NotFoundException(`File '${name}' was not found.`);
    try { await this.cc(c).getBlobClient(name).deleteIfExists(); } catch (e) {
      throw new InternalServerErrorException(`Failed to delete blob "${name}": ${(e as Error).message}`);
    }
  }

  async streamBlob(c: string, name: string): Promise<FileStream> {
    const r = await this.cc(c).getBlobClient(name).download();
    return {
      body: r.readableStreamBody as unknown as Readable, size: Number(r.contentLength ?? 0),
      contentType: r.contentType ?? 'application/octet-stream', lastModified: r.lastModified ?? null,
    };
  }
}
