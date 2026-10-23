/**
 * Shared document metadata and manifest types for vxir.
 */

export interface DocumentMetadata {
  year?: string;
  section?: string;
  topic?: string;
  outlet?: string;
}

export interface DocumentStats {
  sha256: string;
  bytes: number;
  lines: number;
}

export interface DocumentTitleParse {
  title: string;
  metadata: DocumentMetadata;
}

export interface DocumentRecord extends DocumentStats {
  id: string;
  sourcePath: string;
  path: string;
  slug: string;
  title: string;
  metadata: DocumentMetadata;
}

export interface PathConventions {
  articleRoot: string;
  configPath: string;
  stripSurroundingBraces: boolean;
  maxBaseLength: number;
  hashLength: number;
  delimiter: string;
  allowlistRootEntries: string[];
}

export interface DocumentManifest {
  schemaVersion: string;
  generator: string;
  baselineDate?: string;
  sourceRoot: string;
  articleRoot: string;
  migrationMap: string;
  pathConventions: string;
  documentSchema: string;
  count: number;
  documents: DocumentRecord[];
}

export interface MigrationEntry {
  id: string;
  sourcePath: string;
  targetPath: string;
  slug: string;
  sha256: string;
  bytes: number;
}

export interface MigrationMap {
  schemaVersion: string;
  generator: string;
  sourceRoot: string;
  articleRoot: string;
  count: number;
  entries: MigrationEntry[];
}
