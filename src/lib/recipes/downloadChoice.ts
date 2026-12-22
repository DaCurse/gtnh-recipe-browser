export interface DownloadChoice {
  name: string;
  note?: string;
  count?: number;
  /** Uses the active filter. */
  filtered?: boolean;
}
