import type { Readable } from 'node:stream';
import type { Row } from '@openfactory/core';

/** Archivo listo para enviar (streamFile). */
export interface FileStream {
  body: Buffer | Readable;
  size: number;
  contentType: string;
  lastModified: Date | null;
}

/**
 * Sistema de archivos de un servicio (FileSystemInterface de df-core). Las rutas de carpeta
 * terminan en "/"; "container" es el bucket o contenedor en los servicios remotos.
 */
export interface FileDriver {
  /** true si el zip de una carpeta guarda las rutas completas (local) en vez de relativas (remotos). */
  readonly zipWithFullPath: boolean;
  folderExists(container: string, path: string): Promise<boolean>;
  getFolder(container: string, path: string, includeFiles: boolean, includeFolders: boolean, fullTree: boolean): Promise<Row[]>;
  getFolderProperties(container: string, path: string): Promise<Row>;
  createFolder(container: string, path: string, properties?: unknown, checkExist?: boolean): Promise<void>;
  copyFolder(container: string, dest: string, srcContainer: string, src: string, checkExist: boolean): Promise<void>;
  updateContainerProperties(container: string, properties: unknown): Promise<void>;
  updateFolderProperties(container: string, path: string, properties: unknown): Promise<void>;
  deleteFolder(container: string, path: string, force: boolean, contentOnly: boolean): Promise<void>;
  fileExists(container: string, path: string): Promise<boolean>;
  getFileContent(container: string, path: string): Promise<Buffer>;
  getFileProperties(container: string, path: string, includeContent: boolean, base64: boolean): Promise<Row>;
  updateFileProperties(container: string, path: string, properties: unknown): Promise<void>;
  writeFile(container: string, path: string, content: Buffer, checkExist: boolean): Promise<void>;
  copyFile(container: string, dest: string, srcContainer: string, src: string, checkExist: boolean): Promise<void>;
  deleteFile(container: string, path: string, noCheck: boolean): Promise<void>;
  streamFile(container: string, path: string): Promise<FileStream>;
  /** Cierra conexiones (FTP, SFTP). */
  close?(): Promise<void>;
}
