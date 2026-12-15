/** Read the same marked Markdown blocks served by the desktop bridge. */
export function contractSection(markdown: string, name?: string | null): string | undefined {
  if (!name) return markdown;
  const blocks: string[] = [];
  for (const block of markdown.split("<!-- section:").slice(1)) {
    const end = block.indexOf(" -->");
    if (end > 0 && block.slice(0, end) === name) blocks.push(block.slice(end + 4).trim());
  }
  return blocks.length ? blocks.join("\n\n") + "\n" : undefined;
}
