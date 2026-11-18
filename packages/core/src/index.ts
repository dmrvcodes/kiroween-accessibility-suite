export type AppId = "reader" | "captions";

export interface SourceReference {
  readonly sourceUrl: string;
  readonly sourceType: "web-page" | "media" | "transcript";
  readonly startSeconds?: number;
  readonly endSeconds?: number;
}

export interface DocumentBlock {
  readonly id: string;
  readonly kind: "heading" | "paragraph" | "list-item" | "quote" | "caption";
  readonly text: string;
  readonly source: SourceReference;
}

export interface AccessibleDocument {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly blocks: readonly DocumentBlock[];
}

export interface Bookmark {
  readonly id: string;
  readonly documentId: string;
  readonly blockId: string;
  readonly createdAt: string;
  readonly label?: string;
}

export interface DocumentRepository {
  get(documentId: string): Promise<AccessibleDocument | undefined>;
  save(document: AccessibleDocument): Promise<void>;
  delete(documentId: string): Promise<void>;
}
