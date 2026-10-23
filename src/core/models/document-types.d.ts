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

