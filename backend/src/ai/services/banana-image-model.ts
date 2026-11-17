/** Keep persisted requests using retired ToAPIs model IDs compatible. */
export function normalizeBananaImageModel(model: string): string {
  const normalized = model.trim();
  switch (normalized) {
    case 'nano_banana':
      return 'gemini-2.5-flash-image-preview';
    case 'nano_banana_2':
      return 'gemini-3.1-flash-image-preview';
    case 'nano_banana_pro':
      return 'gemini-3-pro-image-preview';
    default:
      return normalized;
  }
}
