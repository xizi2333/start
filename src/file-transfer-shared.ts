export const TRANSFER_PART_SIZE = 16 * 1024 ** 2;
export const TRANSFER_FILE_LIMIT = 5 * 1024 ** 3;
export const TRANSFER_SHARE_HOURS = [1, 24, 168] as const;

export function transferPartCount(size: number) {
  return Math.max(1, Math.ceil(size / TRANSFER_PART_SIZE));
}

export function transferPartSize(size: number, partNumber: number) {
  return Math.min(TRANSFER_PART_SIZE, size - (partNumber - 1) * TRANSFER_PART_SIZE);
}

export interface TransferFile {
  id: string;
  name: string;
  folder: string;
  size: number;
  state: "uploading" | "ready" | "deleting";
  permanent: boolean;
  createdAt: number;
  expiresAt: number | null;
  shareExpiresAt: number | null;
  shareUrl: string | null;
}

export interface TransferPart {
  partNumber: number;
  size: number;
  sha256: string;
}

export interface TransferStatus {
  file: TransferFile;
  parts: TransferPart[];
}

export interface TransferList {
  files: TransferFile[];
  folders: string[];
  cursor: string | null;
  usedBytes: number;
  limitBytes: number;
}
