
type StoredPanel = {
  image?: string;
  styledImage?: string;
  imageKey?: string;
  styledImageKey?: string;
  [key: string]: unknown;
};

export async function resolvePanelAssets<T extends { panels?: StoredPanel[] }>(snapshot: T, assetUrl: (key: string) => string): Promise<T> {
  if (!snapshot?.panels?.length) return snapshot;
  return {
    ...snapshot,
    panels: snapshot.panels.map(panel => ({
      ...panel,
      image: panel.imageKey ? assetUrl(panel.imageKey) : panel.image,
      styledImage: panel.styledImageKey ? assetUrl(panel.styledImageKey) : panel.styledImage,
    })),
  };
}
