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

