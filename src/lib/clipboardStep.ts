export async function copyClipboardStep(
  clipboard: Pick<Clipboard, 'writeText'> | undefined,
  fields: ReadonlyArray<{ key: string; value: string }>,
  copied: ReadonlySet<string>,
  index: number,
) {
  const field = fields[index];
  if (!field) throw new Error('Unknown clipboard field.');
  if (!clipboard) throw new Error('Clipboard unavailable.');
  await clipboard.writeText(field.value);

  const copiedKeys = new Set(copied).add(field.key);
  for (let offset = 1; offset < fields.length; offset++) {
    const nextIndex = (index + offset) % fields.length;
    const next = fields[nextIndex];
    if (next && !copiedKeys.has(next.key)) return { copiedKeys, nextIndex };
  }
  return { copiedKeys, nextIndex: index };
}
