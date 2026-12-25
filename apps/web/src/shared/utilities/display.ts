export function displayLabel(name?: string | null) {
  if (!name) return '';
  const label = name.replaceAll('_', ' ').toLowerCase();
  return label[0].toUpperCase() + label.slice(1);
}
