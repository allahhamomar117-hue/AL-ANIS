/** تصغير شعار الجامع مع الحفاظ على نسب أبعاده، إلى JPEG مناسب للرفع. */
export async function resizeMosqueLogo(file: File): Promise<string> {
  if (file.size > 10 * 1024 * 1024) throw new Error("حجم الصورة كبير جداً");

  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("تعذّرت معالجة الصورة");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    bitmap.close();
  }
}
