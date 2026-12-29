import { ApiError } from "./api/client";
import { getSupabase } from "./supabase";

interface UploadSignature {
  cloudName: string;
  apiKey: string;
  folder: string;
  timestamp: number;
  signature: string;
}

function isUploadSignature(value: unknown): value is UploadSignature {
  if (typeof value !== "object" || value === null) return false;
  const fields = value as Record<string, unknown>;
  return (
    typeof fields.cloudName === "string" &&
    /^[A-Za-z0-9_-]+$/.test(fields.cloudName) &&
    typeof fields.apiKey === "string" &&
    typeof fields.folder === "string" &&
    typeof fields.timestamp === "number" &&
    typeof fields.signature === "string"
  );
}

export async function uploadImageToCloudinary(dataUrl: string): Promise<string> {
  if (!/^data:image\/[a-zA-Z0-9.+-]+;base64,/.test(dataUrl)) {
    throw new Error("The image must be a base64-encoded data URL.");
  }

  const { data: signature, error: signatureError, response: signingResponse } = await getSupabase()
    .functions.invoke("cloudinary-sign", { body: {} });
  if (signatureError) {
    throw new ApiError(signingResponse?.status ?? 503, "Could not authorize image upload", signatureError);
  }
  if (!isUploadSignature(signature)) {
    throw new Error("The Cloudinary signing function returned an invalid response.");
  }

  const form = new FormData();
  form.append("file", dataUrl);
  form.append("api_key", signature.apiKey);
  form.append("folder", signature.folder);
  form.append("timestamp", String(signature.timestamp));
  form.append("signature", signature.signature);

  const response = await fetch(
    `https://api.cloudinary.com/v1_1/${signature.cloudName}/image/upload`,
    { method: "POST", body: form },
  );
  if (!response.ok) {
    const details = await response.text();
    throw new Error(`Cloudinary image upload failed (${response.status}): ${details}`);
  }

  const result: unknown = await response.json();
  if (
    typeof result !== "object" ||
    result === null ||
    !("secure_url" in result) ||
    typeof result.secure_url !== "string" ||
    !/^https:\/\/res\.cloudinary\.com\//.test(result.secure_url)
  ) {
    throw new Error("Cloudinary returned an invalid image URL.");
  }
  return result.secure_url;
}
