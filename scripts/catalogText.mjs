const EQUIPMENT_TOKENS = new Set([
  'barbell', 'barra', 'dumbbell', 'halter', 'machine', 'maquina', 'cable', 'polia', 'cabo',
  'bodyweight', 'kettlebell', 'rope', 'corda',
]);

export function normalizeCatalogText(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function splitCatalogTokens(normalizedText) {
  return normalizedText.split(' ').filter(Boolean);
}

export function catalogMovementTokens(normalizedText) {
  return splitCatalogTokens(normalizedText).filter((token) => !EQUIPMENT_TOKENS.has(token) && token.length > 1);
}
