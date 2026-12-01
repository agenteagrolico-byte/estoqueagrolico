import { supabase } from "./supabase";

export async function downloadDocument(file: { bucket: string; object_path: string; file_name: string }) {
  const { data, error } = await supabase!.storage.from(file.bucket).download(file.object_path);
  if (error || !data) throw new Error(error?.message || "Arquivo indisponível.");
  const url = URL.createObjectURL(data);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.file_name || file.object_path.split("/").pop() || "documento";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}
