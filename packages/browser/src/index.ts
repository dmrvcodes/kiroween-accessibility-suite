import type { AccessibleDocument } from "@accessibility/core";

export interface DocumentStoragePort {
  get(documentId: string): Promise<AccessibleDocument | undefined>;
  put(document: AccessibleDocument): Promise<void>;
  remove(documentId: string): Promise<void>;
}

export interface SourceNavigator {
  canNavigate(sourceUrl: string): Promise<boolean>;
  navigate(sourceUrl: string, timeSeconds?: number): Promise<void>;
}
