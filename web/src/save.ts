import { toast } from "./ui.ts";

type Claude = { use(n: string): Promise<{ save(r: { filename: string; data: Blob }): Promise<unknown> } | null> };

/** Hand a generated file to the viewer: the artifact download prompt, the share sheet, or a plain download. */
export async function saveFile(blob: Blob, filename: string, shareText?: string): Promise<void> {
  const claude = (window as unknown as { claude?: Claude }).claude;
  if (claude?.use) {
    const dl = await claude.use("downloads").catch(() => null);
    if (dl) {
      try {
        await dl.save({ filename, data: blob });
        toast("Saved.");
      } catch (e) {
        const code = (e as { code?: string }).code;
        if (code !== "declined") toast("Couldn't save that here.");
      }
      return;
    }
  }
  const file = new File([blob], filename, { type: blob.type });
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (shareText !== undefined && nav.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], text: shareText });
      return;
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
