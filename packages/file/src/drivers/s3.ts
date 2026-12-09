import { Readable } from 'node:stream';
import {
  CopyObjectCommand, CreateBucketCommand, DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, HeadObjectCommand,
  ListObjectsV2Command, PutObjectCommand, S3Client, type S3ClientConfig,
} from '@aws-sdk/client-s3';
import { InternalServerErrorException, NotFoundException, type Row } from '@openfactory/core';
import { httpDate } from '../util.ts';
import type { BlobStore } from './remote.ts';
import type { FileStream } from './types.ts';

/** Almacén de objetos de AWS S3 (S3FileSystem de df-aws, con el SDK v3 de AWS). */
export class S3Store implements BlobStore {
  private client: S3Client;
  private known = new Set<string>();

  constructor(cfg: Row) {
    const conf: S3ClientConfig = { region: String(cfg.region || 'us-east-1') };
    if (cfg.key && cfg.secret) conf.credentials = { accessKeyId: String(cfg.key), secretAccessKey: String(cfg.secret) };
    // Compatibles con S3 (MinIO, etc.): AWS_ENDPOINT_URL_S3 o endpoint en la configuración.
    const endpoint = (cfg.endpoint as string | undefined) || process.env.AWS_ENDPOINT_URL_S3;
    if (endpoint) { conf.endpoint = endpoint; conf.forcePathStyle = true; }
    this.client = new S3Client(conf);
  }

  async containerExists(c: string): Promise<boolean> {
    if (this.known.has(c)) return true;
    try { await this.client.send(new HeadBucketCommand({ Bucket: c })); this.known.add(c); return true; } catch { return false; }
  }

  async createContainer(c: string): Promise<void> {
    try { await this.client.send(new CreateBucketCommand({ Bucket: c })); this.known.add(c); } catch (e) {
      throw new InternalServerErrorException(`Failed to create container '${c}': ${(e as Error).message}`);
    }
  }

  async listBlobs(c: string, prefix: string, delimiter: string): Promise<Row[]> {
    const keys = new Map<string, boolean>();
    let token: string | undefined;
    do {
      const r = await this.client.send(new ListObjectsV2Command({ Bucket: c, Prefix: prefix || undefined, Delimiter: delimiter || undefined, ContinuationToken: token, MaxKeys: 1000 }));
      for (const o of r.Contents ?? []) if (o.Key && o.Key.toLowerCase() !== prefix.toLowerCase()) keys.set(o.Key, true);
      for (const p of r.CommonPrefixes ?? []) if (p.Prefix && p.Prefix.toLowerCase() !== prefix.toLowerCase() && !keys.has(p.Prefix)) keys.set(p.Prefix, false);
      token = r.IsTruncated ? r.NextContinuationToken : undefined;
    } while (token);
    const out: Row[] = [];
    for (const [name, isObject] of keys) {
      if (isObject) out.push(await this.getBlobProperties(c, name));
      else out.push({ name, content_type: null, content_length: 0, last_modified: null });
    }
    return out;
  }

  async blobExists(c: string, name: string): Promise<boolean> {
    try { await this.client.send(new HeadObjectCommand({ Bucket: c, Key: name })); return true; } catch { return false; }
  }

  async getBlobProperties(c: string, name: string): Promise<Row> {
    try {
      const r = await this.client.send(new HeadObjectCommand({ Bucket: c, Key: name }));
      return { name, content_type: r.ContentType ?? null, content_length: Number(r.ContentLength ?? 0), last_modified: r.LastModified ? httpDate(r.LastModified) : null };
    } catch (e) {
      throw new InternalServerErrorException(`Failed to list blob metadata: ${(e as Error).message}`);
    }
  }

  async getBlobData(c: string, name: string): Promise<Buffer> {
    try {
      const r = await this.client.send(new GetObjectCommand({ Bucket: c, Key: name }));
      return Buffer.from(await r.Body!.transformToByteArray());
    } catch (e) {
      throw new InternalServerErrorException(`Failed to retrieve blob "${name}": ${(e as Error).message}`);
    }
  }

  async putBlobData(c: string, name: string, data: Buffer, type?: string): Promise<void> {
    try {
      await this.client.send(new PutObjectCommand({ Bucket: c, Key: name, Body: data, ContentType: type || undefined }));
    } catch (e) {
      throw new InternalServerErrorException(`Failed to create blob "${name}": ${(e as Error).message}`);
    }
  }

  async copyBlob(c: string, name: string, srcC: string, srcName: string): Promise<void> {
    try {
      await this.client.send(new CopyObjectCommand({ Bucket: c, Key: name, CopySource: encodeURIComponent(`${srcC}/${srcName}`) }));
    } catch (e) {
      throw new InternalServerErrorException(`Failed to copy blob "${name}": ${(e as Error).message}`);
    }
  }

  async deleteBlob(c: string, name: string, noCheck = false): Promise<void> {
    if (!noCheck && !(await this.blobExists(c, name))) throw new NotFoundException(`File '${name}' was not found.'`);
    try { await this.client.send(new DeleteObjectCommand({ Bucket: c, Key: name })); } catch (e) {
      throw new InternalServerErrorException(`Failed to delete blob "${name}": ${(e as Error).message}`);
    }
  }

  async streamBlob(c: string, name: string): Promise<FileStream> {
    const r = await this.client.send(new GetObjectCommand({ Bucket: c, Key: name }));
    return {
      body: r.Body as Readable, size: Number(r.ContentLength ?? 0),
      contentType: r.ContentType ?? 'application/octet-stream', lastModified: r.LastModified ?? null,
    };
  }
}
